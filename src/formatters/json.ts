import type { SafetySnapshot } from "../types.js";

/**
 * Deterministic JSON serializer converting bigints to decimal strings
 * and sorting object keys alphabetically for reproducible diffs.
 */
function canonicalize(value: unknown): unknown {
  if (typeof value === "bigint") {
    return value.toString(10);
  }
  if (Array.isArray(value)) {
    return value.map(canonicalize);
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    const entries = Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b));
    for (const [k, v] of entries) {
      out[k] = canonicalize(v);
    }
    return out;
  }
  return value;
}

export function formatJson(value: unknown): string {
  return JSON.stringify(canonicalize(value), null, 2);
}

const BIGINT_KEYS = new Set<string>([
  "blockNumber",
  "blockTimestamp",
  "pauseDurationSec",
  "heartbeatIntervalSec",
  "minPauseDurationSec",
  "maxPauseDurationSec",
  "minHeartbeatIntervalSec",
  "maxHeartbeatIntervalSec",
  "heartbeatExpiry",
  "remainingHeartbeatSec",
  "targetResumeSince",
  "targetRemainingPauseSec",
  "pendingActiveFrom",
  "pendingCooldownRemainingSec",
  "cooldownSec",
  "delegateBalanceWei",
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
  "reportDataCount",
  "lastReportTimestamp",
  "lastVaultBalanceAfterTransferWei",
  "resumeSinceTimestamp",
  "remainingPauseSec",
  "maxLimit",
  "itemsPerFrame",
  "frameDurationInSec",
  "prevLimit",
  "currentLimit",
  "exactPrevTimestamp",
  "slotsPerEpoch",
  "lastTopUpTimestamp",
  "secondsSinceLastTopUp",
  "maxValidatorsPerTopUp",
  "minBlockDistance",
  "maxRootAgeSec",
  "targetBalanceGwei",
  "minTopUpGwei",
  "batchSize",
  "maxGroupsInBatch",
  "executionDelaySec",
  "stEthTotalSupplyWei",
  "stEthTotalShares",
  "wstEthPerTokenWei",
  "wqLastRequestId",
  "wqLastFinalizedRequestId",
  "wqUnfinalizedCount",
  "wqUnfinalizedStEthWei",
  "accountingOracleLastRefSlot",
  "veboLastRefSlot",
  "timelockProposalsCount",
]);

function reviveBigInts(value: unknown, key?: string): unknown {
  if (typeof value === "string" && key !== undefined && BIGINT_KEYS.has(key) && /^-?\d+$/.test(value)) {
    return BigInt(value);
  }
  if (Array.isArray(value)) {
    return value.map((item) => reviveBigInts(item));
  }
  if (typeof value === "object" && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = reviveBigInts(v, k);
    }
    return out;
  }
  return value;
}

/**
 * Parses and minimally validates a saved SafetySnapshot JSON file for `--from-snapshot`.
 */
export function deserializeSnapshot(raw: unknown): SafetySnapshot {
  if (typeof raw !== "object" || raw === null) {
    throw new Error("Invalid snapshot JSON: expected object");
  }
  const obj = raw as Record<string, unknown>;
  if (obj.schemaVersion !== "1.0.0") {
    throw new Error(`Unsupported snapshot schemaVersion: ${String(obj.schemaVersion)}`);
  }
  const block = obj.block as Record<string, unknown> | undefined;
  if (!block || block.chainId !== 1) {
    throw new Error(`Snapshot chainId mismatch: expected 1, got ${String(block?.chainId)}`);
  }
  const revived = reviveBigInts(raw) as SafetySnapshot;
  // Backfill newer optional context booleans cleanly if reading an older v1.0.0 snapshot
  if (typeof revived.block.blockSkewed !== "boolean") {
    revived.block.blockSkewed = !revived.block.pinnedAtBlock;
  }
  if (typeof revived.block.hashVerified !== "boolean") {
    revived.block.hashVerified =
      typeof revived.block.checkedBlockHashAfter === "string" &&
      revived.block.checkedBlockHashAfter.toLowerCase() === revived.block.blockHash.toLowerCase();
  }
  return revived;
}
