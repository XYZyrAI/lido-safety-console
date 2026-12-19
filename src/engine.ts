import { fetchBeaconSnapshot } from "./beacon.js";
import { collectCircuitBreakers } from "./collectors/circuitBreaker.js";
import { collectDelegations } from "./collectors/delegation.js";
import { collectGateways } from "./collectors/gateways.js";
import { collectProtocolContext } from "./collectors/protocolContext.js";
import { collectSanityChecker } from "./collectors/sanityChecker.js";
import { SCHEMA_VERSION, TOOL_VERSION } from "./config.js";
import { createPinnedRpcSession } from "./rpc.js";
import type {
  DriftItem,
  DriftReport,
  Finding,
  SafetySnapshot,
  SanityLimitsList,
  Severity,
} from "./types.js";
import { maxSeverity, severityToExitCode } from "./utils.js";

export interface ScanOptions {
  rpcUrl?: string;
  beaconUrl?: string;
  routescanUrl?: string;
  noLogs?: boolean;
  offlineSeedAddresses?: readonly string[];
  activeEthOverride?: number;
  timeoutMs?: number;
}

export async function runSafetyScan(options: ScanOptions = {}): Promise<SafetySnapshot> {
  const startedAt = Date.now();
  const timeoutMs = options.timeoutMs ?? 12_000;

  const [session, beacon] = await Promise.all([
    createPinnedRpcSession({
      ...(options.rpcUrl ? { rpcUrl: options.rpcUrl } : {}),
      timeoutMs,
    }),
    fetchBeaconSnapshot({
      ...(options.beaconUrl ? { beaconUrl: options.beaconUrl } : {}),
      timeoutMs,
    }),
  ]);

  const findings: Finding[] = [];

  if (!beacon.reachable) {
    findings.push({
      id: "beacon-unreachable",
      severity: "WARN",
      module: "beacon",
      title: "Beacon API unreachable — using embedded fulu spec reference",
      detail: beacon.error ?? "No details",
      target: beacon.url,
    });
  } else if (beacon.elOffline === true) {
    findings.push({
      id: "beacon-el-offline",
      severity: "WARN",
      module: "beacon",
      title: "Beacon node reports el_offline = true",
      detail: `Sync distance: ${beacon.syncDistance ?? "unknown"}, head slot: ${beacon.headSlot ?? "unknown"}.`,
      target: beacon.url,
    });
  }

  const [cbResult, edfResult, gwResult, ctxResult] = await Promise.all([
    collectCircuitBreakers(session, {
      ...(options.routescanUrl ? { routescanUrl: options.routescanUrl } : {}),
      ...(options.noLogs !== undefined ? { noLogs: options.noLogs } : {}),
      timeoutMs,
    }),
    collectDelegations(session, {
      ...(options.routescanUrl ? { routescanUrl: options.routescanUrl } : {}),
      ...(options.noLogs !== undefined ? { noLogs: options.noLogs } : {}),
      ...(options.offlineSeedAddresses ? { offlineSeedAddresses: options.offlineSeedAddresses } : {}),
      timeoutMs,
    }),
    collectGateways(session),
    collectProtocolContext(session),
  ]);

  const cgDailyRefillEthAt32 =
    gwResult.report.consolidationGateway.unlimited
      ? null
      : Math.round(gwResult.report.consolidationGateway.dailyRefillRate * 32);

  const sanityResult = await collectSanityChecker(session, {
    beaconSpec: beacon.spec,
    ...(options.activeEthOverride !== undefined ? { activeEthOverride: options.activeEthOverride } : {}),
    consolidationGatewayDailyRefillEthAt32: cgDailyRefillEthAt32,
  });

  await session.verifyBlockHash();

  if (session.context.reorgDetected) {
    findings.push({
      id: "rpc-reorg-detected",
      severity: "CRITICAL",
      module: "rpc",
      title: "Block hash changed during scan (reorg or RPC skew)",
      detail: `Block ${session.blockNumber.toString()} hash changed from ${session.context.blockHash} to ${session.context.checkedBlockHashAfter ?? "unknown"}. Re-run scan.`,
      target: session.context.rpcUrl,
    });
  } else {
    if (session.context.blockSkewed && session.context.pinWarning) {
      findings.push({
        id: "rpc-mixed-block-skew",
        severity: "WARN",
        module: "rpc",
        title: "Mixed-block skew: RPC lacked historical block pin mid-scan",
        detail: session.context.pinWarning,
        target: session.context.rpcUrl,
      });
    }
    if (!session.context.hashVerified) {
      findings.push({
        id: "rpc-hash-unverified",
        severity: "WARN",
        module: "rpc",
        title: "Post-scan block hash verification failed or returned empty hash",
        detail: session.context.pinWarning ?? `Could not re-verify hash for block #${session.blockNumber.toString()}.`,
        target: session.context.rpcUrl,
      });
    }
  }

  findings.push(
    ...cbResult.findings,
    ...edfResult.findings,
    ...sanityResult.findings,
    ...gwResult.findings,
    ...ctxResult.findings,
  );

  // Sort findings: CRITICAL -> WARN -> OK, then module/id for determinism
  const sevRank: Record<Severity, number> = { CRITICAL: 0, WARN: 1, OK: 2 };
  findings.sort((a, b) => sevRank[a.severity] - sevRank[b.severity] || a.module.localeCompare(b.module) || a.id.localeCompare(b.id));

  let overallSeverity: Severity = "OK";
  let okCount = 0;
  let warnCount = 0;
  let criticalCount = 0;
  for (const f of findings) {
    overallSeverity = maxSeverity(overallSeverity, f.severity);
    if (f.severity === "CRITICAL") criticalCount += 1;
    else if (f.severity === "WARN") warnCount += 1;
    else okCount += 1;
  }

  return {
    schemaVersion: SCHEMA_VERSION,
    toolVersion: TOOL_VERSION,
    generatedAtIso: new Date().toISOString(),
    durationMs: Date.now() - startedAt,
    block: session.context,
    beacon,
    circuitBreakers: cbResult.reports,
    delegation: edfResult.report,
    sanityChecker: sanityResult.report,
    gateways: gwResult.report,
    protocolContext: ctxResult.report,
    findings,
    summary: {
      overallSeverity,
      exitCode: severityToExitCode(overallSeverity),
      okCount,
      warnCount,
      criticalCount,
    },
  };
}

// Generic JSON-parsed snapshot comparison for `check-drift` (works on serialized SafetySnapshot JSON)
function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : {};
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

function str(v: unknown): string {
  if (v === null || v === undefined) return "";
  return String(v);
}

const LIMIT_KEYS: readonly (keyof SanityLimitsList)[] = [
  "exitedEthAmountPerDayLimit",
  "appearedEthAmountPerDayLimit",
  "annualBalanceIncreaseBPLimit",
  "simulatedShareRateDeviationBPLimit",
  "maxBalanceExitRequestedPerReportInEth",
  "maxEffectiveBalanceWeightWCType01",
  "maxEffectiveBalanceWeightWCType02",
  "maxItemsPerExtraDataTransaction",
  "maxNodeOperatorsPerExtraDataItem",
  "requestTimestampMargin",
  "maxPositiveTokenRebase",
  "maxCLBalanceDecreaseBP",
  "clBalanceOraclesErrorUpperBPLimit",
  "consolidationEthAmountPerDayLimit",
  "exitedValidatorEthAmountLimit",
  "externalPendingBalanceCapEth",
];

export function diffSnapshots(baselineRaw: unknown, currentRaw: unknown): DriftReport {
  const b = asRecord(baselineRaw);
  const c = asRecord(currentRaw);
  const changes: DriftItem[] = [];

  const pushChange = (item: DriftItem): void => {
    changes.push(item);
  };

  // 0. Validate schemaVersion & chainId fail-closed on drift inputs
  const bSchema = str(b.schemaVersion);
  const cSchema = str(c.schemaVersion);
  if (bSchema !== "" && bSchema !== SCHEMA_VERSION) {
    pushChange({
      field: "snapshot.baseline.schemaVersion",
      category: "protocol_context",
      severity: "WARN",
      baseline: bSchema,
      current: SCHEMA_VERSION,
      summary: "Baseline schemaVersion differs from expected 1.0.0",
    });
  }
  if (cSchema !== "" && cSchema !== SCHEMA_VERSION) {
    pushChange({
      field: "snapshot.current.schemaVersion",
      category: "protocol_context",
      severity: "WARN",
      baseline: SCHEMA_VERSION,
      current: cSchema,
      summary: "Current schemaVersion differs from expected 1.0.0",
    });
  }
  const bChain = str(asRecord(b.block).chainId);
  const cChain = str(asRecord(c.block).chainId);
  if ((bChain !== "" && bChain !== "1") || (cChain !== "" && cChain !== "1") || (bChain !== cChain)) {
    pushChange({
      field: "snapshot.chainId",
      category: "protocol_context",
      severity: "CRITICAL",
      baseline: bChain || "missing",
      current: cChain || "missing",
      summary: "Snapshot chainId mismatch or non-mainnet baseline/current",
    });
  }

  // 1. CircuitBreakers (including removals & per-pausable pauser swaps)
  const bCbs = new Map<string, Record<string, unknown>>();
  for (const item of asArray(b.circuitBreakers)) {
    const r = asRecord(item);
    bCbs.set(str(r.id), r);
  }
  const cCbs = new Map<string, Record<string, unknown>>();
  for (const item of asArray(c.circuitBreakers)) {
    const r = asRecord(item);
    cCbs.set(str(r.id), r);
  }
  for (const [id, br] of bCbs) {
    if (!cCbs.has(id)) {
      pushChange({
        field: `circuitBreaker.${id}`,
        category: "circuit_breaker",
        severity: "CRITICAL",
        baseline: str(br.address),
        current: "removed",
        summary: `CircuitBreaker instance disappeared from current snapshot: ${id}`,
      });
    }
  }
  for (const [id, cr] of cCbs) {
    const br = bCbs.get(id);
    if (!br) {
      pushChange({
        field: `circuitBreaker.${id}`,
        category: "circuit_breaker",
        severity: "WARN",
        baseline: "missing",
        current: str(cr.address),
        summary: `New CircuitBreaker instance tracked: ${id}`,
      });
      continue;
    }
    for (const key of ["admin", "pauseDurationSec", "heartbeatIntervalSec", "pausableCount"]) {
      if (str(br[key]) !== str(cr[key])) {
        pushChange({
          field: `circuitBreaker.${id}.${key}`,
          category: "circuit_breaker",
          severity: key === "admin" ? "CRITICAL" : "WARN",
          baseline: str(br[key]),
          current: str(cr[key]),
          summary: `CircuitBreaker ${id} ${key} changed`,
        });
      }
    }
    const bPausables = new Map<string, Record<string, unknown>>();
    for (const p of asArray(br.pausables)) {
      const pr = asRecord(p);
      bPausables.set(str(pr.address).toLowerCase(), pr);
    }
    const cPausables = new Map<string, Record<string, unknown>>();
    for (const p of asArray(cr.pausables)) {
      const pr = asRecord(p);
      cPausables.set(str(pr.address).toLowerCase(), pr);
    }
    for (const [addr, bp] of bPausables) {
      if (!cPausables.has(addr)) {
        pushChange({
          field: `circuitBreaker.${id}.pausable.${addr}`,
          category: "circuit_breaker",
          severity: "WARN",
          baseline: str(bp.pauser),
          current: "removed",
          summary: `CircuitBreaker ${id} pausable ${addr} removed`,
        });
      }
    }
    for (const [addr, cp] of cPausables) {
      const bp = bPausables.get(addr);
      if (!bp) {
        pushChange({
          field: `circuitBreaker.${id}.pausable.${addr}`,
          category: "circuit_breaker",
          severity: "WARN",
          baseline: "absent",
          current: str(cp.pauser),
          summary: `CircuitBreaker ${id} pausable ${addr} added`,
        });
      } else if (str(bp.pauser).toLowerCase() !== str(cp.pauser).toLowerCase()) {
        pushChange({
          field: `circuitBreaker.${id}.pauser.${addr}`,
          category: "circuit_breaker",
          severity: "WARN",
          baseline: str(bp.pauser),
          current: str(cp.pauser),
          summary: `CircuitBreaker ${id} pauser reassigned on ${addr}`,
        });
      }
    }
    const bPaused = new Set(
      [...bPausables.entries()].filter(([, p]) => p.targetIsPaused === true).map(([addr]) => addr),
    );
    const cPaused = new Set(
      [...cPausables.entries()].filter(([, p]) => p.targetIsPaused === true).map(([addr]) => addr),
    );
    for (const addr of cPaused) {
      if (!bPaused.has(addr)) {
        pushChange({
          field: `circuitBreaker.${id}.paused.${addr}`,
          category: "circuit_breaker",
          severity: "CRITICAL",
          baseline: "active",
          current: "PAUSED",
          summary: `CircuitBreaker ${id} target ${addr} became PAUSED`,
        });
      }
    }
    for (const addr of bPaused) {
      if (!cPaused.has(addr)) {
        pushChange({
          field: `circuitBreaker.${id}.paused.${addr}`,
          category: "circuit_breaker",
          severity: "OK",
          baseline: "PAUSED",
          current: "active",
          summary: `CircuitBreaker ${id} target ${addr} resumed`,
        });
      }
    }
  }

  // 2. DelegationFactory (detect both additions and removals)
  const bDel = asRecord(b.delegation);
  const cDel = asRecord(c.delegation);
  const bInst = new Map<string, Record<string, unknown>>();
  for (const item of asArray(bDel.instances)) {
    const r = asRecord(item);
    bInst.set(str(r.address).toLowerCase(), r);
  }
  const cInst = new Map<string, Record<string, unknown>>();
  for (const item of asArray(cDel.instances)) {
    const r = asRecord(item);
    cInst.set(str(r.address).toLowerCase(), r);
  }
  for (const [addr, br] of bInst) {
    if (!cInst.has(addr)) {
      pushChange({
        field: `delegation.${addr}`,
        category: "delegation",
        severity: "WARN",
        baseline: `${str(br.label)} (owner=${str(br.owner)})`,
        current: "absent",
        summary: `DelegationContract missing in current snapshot (possible fallback seed): ${str(br.address)}`,
      });
    }
  }
  for (const [addr, cr] of cInst) {
    const br = bInst.get(addr);
    if (!br) {
      pushChange({
        field: `delegation.${addr}`,
        category: "delegation",
        severity: "WARN",
        baseline: "absent",
        current: `${str(cr.label)} (owner=${str(cr.owner)})`,
        summary: `New DelegationContract deployed: ${str(cr.address)}`,
      });
      continue;
    }
    for (const key of ["owner", "currentDelegate", "pendingDelegate", "cooldownSec", "isTerminated"]) {
      if (str(br[key]).toLowerCase() !== str(cr[key]).toLowerCase()) {
        pushChange({
          field: `delegation.${str(cr.label)}.${key}`,
          category: "delegation",
          severity: key === "owner" || key === "currentDelegate" || key === "isTerminated" ? "CRITICAL" : "WARN",
          baseline: str(br[key]),
          current: str(cr[key]),
          summary: `EDF ${str(cr.label)} ${key} changed`,
        });
      }
    }
  }

  // 3. OracleReportSanityChecker
  const bOrsc = asRecord(b.sanityChecker);
  const cOrsc = asRecord(c.sanityChecker);
  const bLimits = asRecord(bOrsc.limits);
  const cLimits = asRecord(cOrsc.limits);
  for (const k of LIMIT_KEYS) {
    if (str(bLimits[k]) !== str(cLimits[k])) {
      pushChange({
        field: `sanityChecker.limits.${k}`,
        category: "sanity_checker",
        severity: "WARN",
        baseline: str(bLimits[k]),
        current: str(cLimits[k]),
        summary: `OracleReportSanityChecker limit ${k} changed`,
      });
    }
  }
  if (str(bOrsc.secondOpinionOracle).toLowerCase() !== str(cOrsc.secondOpinionOracle).toLowerCase()) {
    pushChange({
      field: "sanityChecker.secondOpinionOracle",
      category: "sanity_checker",
      severity: "WARN",
      baseline: str(bOrsc.secondOpinionOracle),
      current: str(cOrsc.secondOpinionOracle),
      summary: "secondOpinionOracle address changed",
    });
  }

  // 4. Gateways config & pause drift (ignore volatile currentLimit jitter)
  const bGw = asRecord(b.gateways);
  const cGw = asRecord(c.gateways);
  for (const gwKey of ["twg", "consolidationGateway"] as const) {
    const bg = asRecord(bGw[gwKey]);
    const cg = asRecord(cGw[gwKey]);
    for (const f of ["isPaused", "maxLimit", "itemsPerFrame", "frameDurationInSec"]) {
      if (str(bg[f]) !== str(cg[f])) {
        pushChange({
          field: `gateways.${gwKey}.${f}`,
          category: "gateways",
          severity: f === "isPaused" && cg[f] === true ? "CRITICAL" : "WARN",
          baseline: str(bg[f]),
          current: str(cg[f]),
          summary: `Gateway ${gwKey} ${f} changed`,
        });
      }
    }
  }
  const bTop = asRecord(bGw.topUpGateway);
  const cTop = asRecord(cGw.topUpGateway);
  for (const f of ["isPaused", "maxValidatorsPerTopUp", "minBlockDistance", "maxRootAgeSec", "targetBalanceGwei", "minTopUpGwei"]) {
    if (str(bTop[f]) !== str(cTop[f])) {
      pushChange({
        field: `gateways.topUpGateway.${f}`,
        category: "gateways",
        severity: f === "isPaused" && cTop[f] === true ? "CRITICAL" : "WARN",
        baseline: str(bTop[f]),
        current: str(cTop[f]),
        summary: `TopUpGateway ${f} changed`,
      });
    }
  }

  // 5. Protocol context
  const bCtx = asRecord(b.protocolContext);
  const cCtx = asRecord(c.protocolContext);
  for (const [f, sev] of [
    ["wqIsPaused", "CRITICAL"],
    ["wqIsBunkerModeActive", "CRITICAL"],
    ["veboIsPaused", "CRITICAL"],
    ["dualGovernanceEffectiveState", "CRITICAL"],
    ["timelockEmergencyMode", "CRITICAL"],
    ["timelockEnabled", "WARN"],
  ] as const) {
    if (str(bCtx[f]) !== str(cCtx[f])) {
      pushChange({
        field: `protocolContext.${f}`,
        category: "protocol_context",
        severity: sev,
        baseline: str(bCtx[f]),
        current: str(cCtx[f]),
        summary: `Protocol state ${f} changed`,
      });
    }
  }

  let overallSeverity: Severity = "OK";
  for (const ch of changes) overallSeverity = maxSeverity(overallSeverity, ch.severity);

  return {
    baselineGeneratedAt: str(b.generatedAtIso),
    currentGeneratedAt: str(c.generatedAtIso),
    baselineBlock: str(asRecord(b.block).blockNumber),
    currentBlock: str(asRecord(c.block).blockNumber),
    changed: changes.length > 0,
    overallSeverity,
    exitCode: severityToExitCode(overallSeverity),
    changes,
  };
}
