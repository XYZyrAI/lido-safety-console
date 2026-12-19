import { decodeEventLog, type Address } from "viem";
import { DELEGATION_CONTRACT_ABI, DELEGATION_FACTORY_ABI } from "../abis.js";
import {
  CANONICAL_EDF_BY_ADDRESS,
  CANONICAL_EDF_DEPLOYMENTS,
  CONTRACTS,
  EVENT_TOPICS,
  THRESHOLDS,
} from "../config.js";
import { fetchRoutescanLogsDetailed } from "../logs.js";
import type { PinnedRpcSession } from "../rpc.js";
import type {
  DataSource,
  DelegationInstanceReport,
  DelegationReport,
  Finding,
  Severity,
} from "../types.js";
import {
  formatUnitsDecimal,
  isZeroAddress,
  labelForAddress,
  maxSeverity,
  safeChecksum,
  sanitizeErrorMessage,
} from "../utils.js";

interface DiscoveredInstance {
  address: Address;
  deployBlock: number | null;
}

async function runInBatches<T, R>(items: readonly T[], batchSize: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  for (let i = 0; i < items.length; i += batchSize) {
    out.push(...(await Promise.all(items.slice(i, i + batchSize).map(fn))));
  }
  return out;
}

export async function collectDelegations(
  session: PinnedRpcSession,
  options: {
    routescanUrl?: string;
    noLogs?: boolean;
    offlineSeedAddresses?: readonly string[];
    timeoutMs?: number;
  },
): Promise<{ report: DelegationReport; findings: Finding[] }> {
  const findings: Finding[] = [];
  const discoveredMap = new Map<string, DiscoveredInstance>();
  let source: DataSource = "routescan_logs";
  let sourceWarning: string | null = null;

  if (options.offlineSeedAddresses && options.offlineSeedAddresses.length > 0) {
    source = "offline_seed";
    sourceWarning = "Using caller-supplied offline EDF seed list; unlisted live deployments may not be included.";
    for (const raw of options.offlineSeedAddresses) {
      const addr = safeChecksum(raw);
      discoveredMap.set(addr.toLowerCase(), { address: addr, deployBlock: null });
    }
  } else if (options.noLogs) {
    source = "canonical_seed_fallback";
    sourceWarning = "Event discovery skipped (--no-logs); using pinned canonical 16 EDF instances from deployed-mainnet.json.";
    for (const entry of CANONICAL_EDF_DEPLOYMENTS) {
      discoveredMap.set(entry.address.toLowerCase(), { address: entry.address, deployBlock: null });
    }
  } else {
    try {
      const res = await fetchRoutescanLogsDetailed({
        ...(options.routescanUrl ? { baseUrl: options.routescanUrl } : {}),
        ...(options.timeoutMs ? { timeoutMs: options.timeoutMs } : {}),
        address: CONTRACTS.delegationFactory.address,
        topic0: EVENT_TOPICS.delegationContractDeployed,
        fromBlock: CONTRACTS.delegationFactory.deployBlock,
        toBlock: Number(session.blockNumber),
      });

      for (const raw of res.logs) {
        try {
          const decoded = decodeEventLog({
            abi: DELEGATION_FACTORY_ABI,
            eventName: "DelegationContractDeployed",
            data: raw.data,
            topics: raw.topics as [signature: `0x${string}`, ...args: `0x${string}`[]],
          });
          const instAddr = safeChecksum(decoded.args.instance);
          if (!discoveredMap.has(instAddr.toLowerCase())) {
            discoveredMap.set(instAddr.toLowerCase(), {
              address: instAddr,
              deployBlock: raw.blockNumber,
            });
          }
        } catch {
          // Skip undecodable log safely
        }
      }

      if (res.truncated) {
        sourceWarning = `Routescan EDF discovery hit 5,000-row cap; results may be truncated.`;
      } else if (res.droppedRows > 0) {
        sourceWarning = `Routescan EDF discovery dropped ${res.droppedRows} malformed log row(s).`;
      }

      if (discoveredMap.size === 0) {
        throw new Error("Routescan returned 0 DelegationContractDeployed logs");
      }
    } catch (err) {
      source = "canonical_seed_fallback";
      sourceWarning = `Routescan EDF log discovery failed (${sanitizeErrorMessage(err)}); fell back to pinned canonical 16 EDF instances.`;
      for (const entry of CANONICAL_EDF_DEPLOYMENTS) {
        discoveredMap.set(entry.address.toLowerCase(), { address: entry.address, deployBlock: null });
      }
    }
  }

  const discovered = [...discoveredMap.values()];
  const instanceProbeErrors: string[] = [];
  const instancesRaw = await runInBatches(discovered, 5, async (item): Promise<DelegationInstanceReport | null> => {
    const canonical = CANONICAL_EDF_BY_ADDRESS.get(item.address.toLowerCase());
    try {
      const [owner, currentDelegate, pendingTuple, cooldownSec, isTerminated] = await Promise.all([
        session.readContract<Address>({
          address: item.address,
          abi: DELEGATION_CONTRACT_ABI,
          functionName: "owner",
        }),
        session.readContract<Address>({
          address: item.address,
          abi: DELEGATION_CONTRACT_ABI,
          functionName: "getDelegate",
        }),
        session.readContract<readonly [Address, bigint]>({
          address: item.address,
          abi: DELEGATION_CONTRACT_ABI,
          functionName: "getPendingDelegate",
        }),
        session.readContract<bigint>({
          address: item.address,
          abi: DELEGATION_CONTRACT_ABI,
          functionName: "getCooldown",
        }),
        session.readContract<boolean>({
          address: item.address,
          abi: DELEGATION_CONTRACT_ABI,
          functionName: "isTerminated",
        }),
      ]);

      const pendingDelegate = pendingTuple[0];
      const pendingActiveFrom = pendingTuple[1];
      const pendingCooldownRemainingSec =
        pendingActiveFrom > 0n && session.blockTimestamp < pendingActiveFrom
          ? pendingActiveFrom - session.blockTimestamp
          : 0n;

      const delegateBalanceWei =
        !isTerminated && !isZeroAddress(currentDelegate)
          ? await session.getBalance(currentDelegate)
          : 0n;

      const lowGasWarning =
        !isTerminated && !isZeroAddress(currentDelegate) && delegateBalanceWei < THRESHOLDS.delegateLowGasWei;

      const registryStatus = canonical ? "canonical" : "unlisted_in_docs";
      let severity: Severity = "OK";
      if (lowGasWarning) severity = maxSeverity(severity, "WARN");
      if (pendingCooldownRemainingSec > 0n) severity = maxSeverity(severity, "WARN");
      if (registryStatus === "unlisted_in_docs") severity = maxSeverity(severity, "WARN");

      return {
        address: item.address,
        label: canonical ? canonical.label : "unlisted_in_docs",
        registryStatus,
        deployBlock: item.deployBlock,
        owner,
        ownerLabel: labelForAddress(owner),
        currentDelegate,
        pendingDelegate,
        pendingActiveFrom,
        pendingCooldownRemainingSec,
        cooldownSec,
        isTerminated,
        delegateBalanceWei,
        delegateBalanceEth: formatUnitsDecimal(delegateBalanceWei, 18, 4),
        lowGasWarning,
        severity,
      };
    } catch (err) {
      instanceProbeErrors.push(`${item.address}: ${sanitizeErrorMessage(err)}`);
      return null;
    }
  });
  const instances = instancesRaw.filter((x): x is DelegationInstanceReport => x !== null);

  if (instanceProbeErrors.length > 0) {
    findings.push({
      id: "edf-instance-probe-errors",
      severity: "WARN",
      module: "delegation",
      title: `Failed to read ${instanceProbeErrors.length} DelegationContract instance(s)`,
      detail: instanceProbeErrors.slice(0, 5).join("; "),
      target: CONTRACTS.delegationFactory.address,
    });
  }

  instances.sort((a, b) => {
    if (a.registryStatus !== b.registryStatus) return a.registryStatus === "canonical" ? -1 : 1;
    return a.label.localeCompare(b.label) || (a.deployBlock ?? 0) - (b.deployBlock ?? 0);
  });

  const canonicalCount = instances.filter((i) => i.registryStatus === "canonical").length;
  const unlistedCount = instances.filter((i) => i.registryStatus === "unlisted_in_docs").length;
  const terminatedCount = instances.filter((i) => i.isTerminated).length;
  const pendingRotationCount = instances.filter((i) => i.pendingCooldownRemainingSec > 0n).length;
  const lowGasCount = instances.filter((i) => i.lowGasWarning).length;

  if (sourceWarning) {
    findings.push({
      id: "edf-source-fallback",
      severity: "WARN",
      module: "delegation",
      title: "DelegationFactory discovery using fallback seed",
      detail: sourceWarning,
      target: CONTRACTS.delegationFactory.address,
    });
  }

  if (unlistedCount > 0) {
    const sample = instances
      .filter((i) => i.registryStatus === "unlisted_in_docs")
      .map((i) => `${i.address.slice(0, 10)}…`)
      .join(", ");
    findings.push({
      id: "edf-unlisted-instances",
      severity: "WARN",
      module: "delegation",
      title: `${unlistedCount} DelegationFactory instance(s) unlisted in deployed-mainnet.json`,
      detail: `Observed ${unlistedCount} deployment(s) not listed in core/deployed-mainnet.json (${sample}). This is neutral telemetry (often smoke tests or reserves) — verify ownership before acting.`,
      target: CONTRACTS.delegationFactory.address,
    });
  }

  if (pendingRotationCount > 0) {
    findings.push({
      id: "edf-pending-rotations",
      severity: "WARN",
      module: "delegation",
      title: `${pendingRotationCount} EDF delegate rotation(s) in cooldown`,
      detail: `${pendingRotationCount} DelegationContract(s) have a pending delegate maturing lazily once cooldown expires.`,
      target: CONTRACTS.delegationFactory.address,
    });
  }

  if (lowGasCount > 0) {
    const names = instances
      .filter((i) => i.lowGasWarning)
      .map((i) => `${i.label} (${i.delegateBalanceEth} ETH)`)
      .join(", ");
    findings.push({
      id: "edf-low-gas-delegates",
      severity: "WARN",
      module: "delegation",
      title: `${lowGasCount} active EDF delegate(s) below 0.05 ETH`,
      detail: `Delegates needing gas review: ${names}.`,
      target: CONTRACTS.delegationFactory.address,
    });
  }

  return {
    report: {
      factoryAddress: CONTRACTS.delegationFactory.address,
      deployBlock: CONTRACTS.delegationFactory.deployBlock,
      totalDiscovered: instances.length,
      canonicalCount,
      unlistedCount,
      terminatedCount,
      pendingRotationCount,
      lowGasCount,
      source,
      sourceWarning,
      instances,
    },
    findings,
  };
}
