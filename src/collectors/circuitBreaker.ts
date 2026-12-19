import { decodeEventLog, type Address } from "viem";
import { CIRCUIT_BREAKER_ABI, PAUSABLE_UNTIL_ABI } from "../abis.js";
import { CONTRACTS, EVENT_TOPICS, THRESHOLDS } from "../config.js";
import { fetchRoutescanLogsDetailed } from "../logs.js";
import type { PinnedRpcSession } from "../rpc.js";
import type {
  CircuitBreakerEventCounts,
  CircuitBreakerInstanceReport,
  CircuitBreakerPausableEntry,
  CircuitBreakerPauserSummary,
  DataSource,
  Finding,
  Severity,
} from "../types.js";
import {
  isZeroAddress,
  labelForAddress,
  MAX_UINT256,
  maxSeverity,
  sanitizeErrorMessage,
  toIsoFromUnixSec,
} from "../utils.js";

export function evaluatePauserHeartbeat(params: {
  blockTimestamp: bigint;
  heartbeatExpiry: bigint;
  pausableCount: number;
}): {
  isPauserLiveStrict: boolean;
  remainingHeartbeatSec: bigint;
  remainingHeartbeatDays: number;
  severity: Severity;
} {
  // Strict `<` per CircuitBreaker.sol: isPauserLive(pauser) = block.timestamp < heartbeatExpiry[pauser]
  const isPauserLiveStrict = params.blockTimestamp < params.heartbeatExpiry;
  const remainingHeartbeatSec = isPauserLiveStrict ? params.heartbeatExpiry - params.blockTimestamp : 0n;
  const remainingHeartbeatDays = Number(remainingHeartbeatSec) / 86400;

  let severity: Severity = "OK";
  if (params.pausableCount > 0) {
    if (!isPauserLiveStrict || remainingHeartbeatSec <= THRESHOLDS.heartbeatCriticalSec) {
      severity = "CRITICAL";
    } else if (remainingHeartbeatSec <= THRESHOLDS.heartbeatWarnSec) {
      severity = "WARN";
    }
  }
  return { isPauserLiveStrict, remainingHeartbeatSec, remainingHeartbeatDays, severity };
}

async function runInBatches<T, R>(items: readonly T[], batchSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    const slice = items.slice(i, i + batchSize);
    results.push(...(await Promise.all(slice.map(fn))));
  }
  return results;
}

async function scanOneCircuitBreaker(
  session: PinnedRpcSession,
  spec: { id: "lip34" | "lido_lend"; name: string; address: Address; deployBlock: number },
  options: { routescanUrl?: string; noLogs?: boolean; timeoutMs?: number },
): Promise<{ report: CircuitBreakerInstanceReport; findings: Finding[] }> {
  const findings: Finding[] = [];
  const cbAddr = spec.address;

  const [
    admin,
    pauseDurationSec,
    heartbeatIntervalSec,
    minPauseDurationSec,
    maxPauseDurationSec,
    minHeartbeatIntervalSec,
    maxHeartbeatIntervalSec,
    pausableAddrs,
  ] = await Promise.all([
    session.readContract<Address>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "ADMIN" }),
    session.readContract<bigint>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "pauseDuration" }),
    session.readContract<bigint>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "heartbeatInterval" }),
    session.readContract<bigint>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "MIN_PAUSE_DURATION" }),
    session.readContract<bigint>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "MAX_PAUSE_DURATION" }),
    session.readContract<bigint>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "MIN_HEARTBEAT_INTERVAL" }),
    session.readContract<bigint>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "MAX_HEARTBEAT_INTERVAL" }),
    session.readContract<readonly Address[]>({ address: cbAddr, abi: CIRCUIT_BREAKER_ABI, functionName: "getPausables" }),
  ]);

  // Event history via Routescan (zero-key) with explicit fallback flagging
  const eventCounts: CircuitBreakerEventCounts = {
    pauserSet: 0,
    pauserRevoked: 0,
    heartbeatUpdated: 0,
    pauseTriggered: 0,
  };
  let eventSource: DataSource = "routescan_logs";
  let eventWarning: string | null = null;

  if (options.noLogs) {
    eventSource = "offline_seed";
    eventWarning = "Event log scanning skipped via --no-logs; active registry read directly onchain.";
  } else {
    try {
      const logsBase = options.routescanUrl ? { baseUrl: options.routescanUrl } : {};
      const timeoutOpt = options.timeoutMs ? { timeoutMs: options.timeoutMs } : {};
      const toBlockPin = Number(session.blockNumber);
      const [pauserSetRes, heartbeatRes, pauseRes] = await Promise.all([
        fetchRoutescanLogsDetailed({
          ...logsBase,
          ...timeoutOpt,
          address: cbAddr,
          topic0: EVENT_TOPICS.pauserSet,
          fromBlock: spec.deployBlock,
          toBlock: toBlockPin,
        }),
        fetchRoutescanLogsDetailed({
          ...logsBase,
          ...timeoutOpt,
          address: cbAddr,
          topic0: EVENT_TOPICS.heartbeatUpdated,
          fromBlock: spec.deployBlock,
          toBlock: toBlockPin,
        }),
        fetchRoutescanLogsDetailed({
          ...logsBase,
          ...timeoutOpt,
          address: cbAddr,
          topic0: EVENT_TOPICS.pauseTriggered,
          fromBlock: spec.deployBlock,
          toBlock: toBlockPin,
        }),
      ]);

      const pauserSetLogs = pauserSetRes.logs;
      eventCounts.pauserSet = pauserSetLogs.length;
      eventCounts.heartbeatUpdated = heartbeatRes.logs.length;
      eventCounts.pauseTriggered = pauseRes.logs.length;

      let decodeErrors = 0;
      for (const raw of pauserSetLogs) {
        try {
          const decoded = decodeEventLog({
            abi: CIRCUIT_BREAKER_ABI,
            eventName: "PauserSet",
            data: raw.data,
            topics: raw.topics as [signature: `0x${string}`, ...args: `0x${string}`[]],
          });
          if (isZeroAddress(decoded.args.newPauser)) {
            eventCounts.pauserRevoked += 1;
          }
        } catch {
          decodeErrors += 1;
        }
      }

      const logWarnings: string[] = [];
      if (pauserSetRes.truncated || heartbeatRes.truncated || pauseRes.truncated) {
        logWarnings.push("event log pagination hit 5,000-row cap (results truncated)");
      }
      const droppedTotal = pauserSetRes.droppedRows + heartbeatRes.droppedRows + pauseRes.droppedRows;
      if (droppedTotal > 0 || decodeErrors > 0) {
        logWarnings.push(`dropped ${droppedTotal} malformed row(s), ${decodeErrors} undecodable PauserSet log(s)`);
      }
      if (logWarnings.length > 0) {
        eventWarning = `Routescan event telemetry partial: ${logWarnings.join("; ")}.`;
      }
    } catch (err) {
      eventSource = "canonical_seed_fallback";
      eventWarning = `Routescan event logs unavailable (${sanitizeErrorMessage(err)}); active pausables/pausers still read live onchain.`;
    }
  }

  // Read assigned pauser per target first, then query each unique pauser once (eliminates ~2.5x redundant RPC calls).
  const targetPauserPairs = await runInBatches(pausableAddrs, 6, async (pausableAddr) => ({
    pausableAddr,
    pauser: await session.readContract<Address>({
      address: cbAddr,
      abi: CIRCUIT_BREAKER_ABI,
      functionName: "getPauser",
      args: [pausableAddr],
    }),
  }));

  const uniquePauserAddrs = [...new Set(targetPauserPairs.map((pair) => pair.pauser))];
  const pauserStateCache = new Map<
    string,
    { pausableCount: number; expiry: bigint; onchainLive: boolean; hb: ReturnType<typeof evaluatePauserHeartbeat> }
  >();
  await runInBatches(uniquePauserAddrs, 5, async (pauserAddr) => {
    const [countBi, expiry, onchainLive] = await Promise.all([
      session.readContract<bigint>({
        address: cbAddr,
        abi: CIRCUIT_BREAKER_ABI,
        functionName: "getPausableCount",
        args: [pauserAddr],
      }),
      session.readContract<bigint>({
        address: cbAddr,
        abi: CIRCUIT_BREAKER_ABI,
        functionName: "heartbeatExpiry",
        args: [pauserAddr],
      }),
      session.readContract<boolean>({
        address: cbAddr,
        abi: CIRCUIT_BREAKER_ABI,
        functionName: "isPauserLive",
        args: [pauserAddr],
      }),
    ]);
    const pausableCount = Number(countBi);
    pauserStateCache.set(pauserAddr.toLowerCase(), {
      pausableCount,
      expiry,
      onchainLive,
      hb: evaluatePauserHeartbeat({
        blockTimestamp: session.blockTimestamp,
        heartbeatExpiry: expiry,
        pausableCount,
      }),
    });
  });

  const pausableRows = await runInBatches(targetPauserPairs, 5, async ({ pausableAddr, pauser }): Promise<CircuitBreakerPausableEntry> => {
    const cached = pauserStateCache.get(pauser.toLowerCase())!;
    const { pausableCount: pauserCount, expiry, onchainLive, hb } = cached;

    let targetIsPaused: boolean | null = null;
    let targetResumeSince: bigint | null = null;
    let targetRemainingPauseSec: bigint | null = null;
    let targetIsInfinitePause = false;
    let probeError: string | null = null;

    try {
      targetIsPaused = await session.readContract<boolean>({
        address: pausableAddr,
        abi: PAUSABLE_UNTIL_ABI,
        functionName: "isPaused",
      });
      try {
        const resumeSince = await session.readContract<bigint>({
          address: pausableAddr,
          abi: PAUSABLE_UNTIL_ABI,
          functionName: "getResumeSinceTimestamp",
        });
        targetResumeSince = resumeSince;
        if (resumeSince === MAX_UINT256) {
          targetIsInfinitePause = true;
          targetRemainingPauseSec = null;
        } else if (resumeSince > session.blockTimestamp) {
          targetRemainingPauseSec = resumeSince - session.blockTimestamp;
        } else {
          targetRemainingPauseSec = 0n;
        }
      } catch {
        // Optional PausableUntil getter; IPausable only guarantees isPaused()
      }
    } catch (err) {
      probeError = sanitizeErrorMessage(err);
    }

    const effectiveLive = onchainLive && hb.isPauserLiveStrict;
    // Note: off-chain approximation; does not additionally check target.hasRole(PAUSE_ROLE, circuitBreaker).
    const canPauseNow = targetIsPaused === null
      ? null
      : !isZeroAddress(pauser) && pauserCount > 0 && effectiveLive && !targetIsPaused;

    let severity: Severity = hb.severity;
    if (targetIsPaused === true) severity = maxSeverity(severity, "CRITICAL");
    if (probeError !== null) severity = maxSeverity(severity, "WARN");

    return {
      address: pausableAddr,
      label: labelForAddress(pausableAddr),
      pauser,
      pauserLabel: labelForAddress(pauser),
      pauserLive: effectiveLive,
      pauserCount,
      heartbeatExpiry: expiry,
      remainingHeartbeatSec: hb.remainingHeartbeatSec,
      targetIsPaused,
      targetResumeSince,
      targetRemainingPauseSec,
      targetIsInfinitePause,
      canPauseNow,
      probeError,
      severity,
    };
  });

  const pausers: CircuitBreakerPauserSummary[] = uniquePauserAddrs
    .filter((addr) => !isZeroAddress(addr))
    .map((pauserAddr) => {
      const cached = pauserStateCache.get(pauserAddr.toLowerCase())!;
      return {
        address: pauserAddr,
        label: labelForAddress(pauserAddr),
        pausableCount: cached.pausableCount,
        isPauserLive: cached.onchainLive && cached.hb.isPauserLiveStrict,
        heartbeatExpiry: cached.expiry,
        heartbeatExpiryIso: toIsoFromUnixSec(cached.expiry),
        remainingHeartbeatSec: cached.hb.remainingHeartbeatSec,
        remainingHeartbeatDays: cached.hb.remainingHeartbeatDays,
        severity: cached.hb.severity,
      };
    });

  pausers.sort((a, b) => (a.heartbeatExpiry < b.heartbeatExpiry ? -1 : a.heartbeatExpiry > b.heartbeatExpiry ? 1 : 0));

  // Findings
  if (eventWarning) {
    findings.push({
      id: `cb-${spec.id}-events-fallback`,
      severity: "WARN",
      module: "circuit_breaker",
      title: `${spec.name}: event history degraded`,
      detail: eventWarning,
      target: cbAddr,
    });
  }

  for (const p of pausers) {
    if (p.severity === "CRITICAL") {
      findings.push({
        id: `cb-${spec.id}-hb-crit-${p.address.slice(0, 10).toLowerCase()}`,
        severity: "CRITICAL",
        module: "circuit_breaker",
        title: `${spec.name}: pauser heartbeat expired or <48h`,
        detail: `${p.label} (${p.pausableCount} pausables) has ${p.remainingHeartbeatDays.toFixed(1)}d remaining (expiry ${p.heartbeatExpiryIso ?? p.heartbeatExpiry.toString()}).`,
        target: p.address,
      });
    } else if (p.severity === "WARN") {
      findings.push({
        id: `cb-${spec.id}-hb-warn-${p.address.slice(0, 10).toLowerCase()}`,
        severity: "WARN",
        module: "circuit_breaker",
        title: `${spec.name}: pauser heartbeat <7d`,
        detail: `${p.label} (${p.pausableCount} pausables) expires in ${p.remainingHeartbeatDays.toFixed(1)}d (${p.heartbeatExpiryIso ?? p.heartbeatExpiry.toString()}).`,
        target: p.address,
      });
    }
  }

  for (const row of pausableRows) {
    if (row.targetIsPaused === true) {
      findings.push({
        id: `cb-${spec.id}-paused-${row.address.slice(0, 10).toLowerCase()}`,
        severity: "CRITICAL",
        module: "circuit_breaker",
        title: `${spec.name}: target contract is PAUSED`,
        detail: `${row.label} (${row.address}) reports isPaused() = true.`,
        target: row.address,
      });
    }
    if (row.probeError !== null) {
      findings.push({
        id: `cb-${spec.id}-probe-error-${row.address.slice(0, 10).toLowerCase()}`,
        severity: "WARN",
        module: "circuit_breaker",
        title: `${spec.name}: failed to probe isPaused() on target`,
        detail: `${row.label} (${row.address}): ${row.probeError}`,
        target: row.address,
      });
    }
  }

  if (eventCounts.pauseTriggered > 0) {
    findings.push({
      id: `cb-${spec.id}-pause-events`,
      severity: "WARN",
      module: "circuit_breaker",
      title: `${spec.name}: historical PauseTriggered events detected`,
      detail: `Observed ${eventCounts.pauseTriggered} PauseTriggered event(s) since block ${spec.deployBlock}.`,
      target: cbAddr,
    });
  }

  return {
    report: {
      id: spec.id,
      name: spec.name,
      address: cbAddr,
      deployBlock: spec.deployBlock,
      admin,
      adminLabel: labelForAddress(admin),
      pauseDurationSec,
      heartbeatIntervalSec,
      minPauseDurationSec,
      maxPauseDurationSec,
      minHeartbeatIntervalSec,
      maxHeartbeatIntervalSec,
      pausableCount: pausableAddrs.length,
      pausers,
      pausables: pausableRows,
      eventCounts,
      eventSource,
      eventWarning,
    },
    findings,
  };
}

export async function collectCircuitBreakers(
  session: PinnedRpcSession,
  options: { routescanUrl?: string; noLogs?: boolean; timeoutMs?: number },
): Promise<{ reports: CircuitBreakerInstanceReport[]; findings: Finding[] }> {
  const [lip34, lend] = await Promise.all([
    scanOneCircuitBreaker(
      session,
      {
        id: "lip34",
        name: "CircuitBreaker (LIP-34 Core/Modules)",
        address: CONTRACTS.circuitBreakerLip34.address,
        deployBlock: CONTRACTS.circuitBreakerLip34.deployBlock,
      },
      options,
    ),
    scanOneCircuitBreaker(
      session,
      {
        id: "lido_lend",
        name: "CircuitBreaker (Lido Lend)",
        address: CONTRACTS.circuitBreakerLidoLend.address,
        deployBlock: CONTRACTS.circuitBreakerLidoLend.deployBlock,
      },
      options,
    ),
  ]);

  return {
    reports: [lip34.report, lend.report],
    findings: [...lip34.findings, ...lend.findings],
  };
}
