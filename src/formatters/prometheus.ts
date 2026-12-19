import type { SafetySnapshot } from "../types.js";
import { isZeroAddress } from "../utils.js";

function escapePromLabel(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/"/g, '\\"')
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}

function fmtLabels(labels: Record<string, string>): string {
  const entries = Object.entries(labels);
  if (entries.length === 0) return "";
  return `{${entries.map(([k, v]) => `${k}="${escapePromLabel(v)}"`).join(",")}}`;
}

function num(v: number | bigint | boolean): string {
  if (typeof v === "boolean") return v ? "1" : "0";
  if (typeof v === "bigint") return v.toString(10);
  if (!Number.isFinite(v)) return "0";
  return String(v);
}

export function formatPrometheus(s: SafetySnapshot): string {
  const lines: string[] = [];

  const gauge = (name: string, help: string, samples: Array<{ labels?: Record<string, string>; value: number | bigint | boolean }>): void => {
    lines.push(`# HELP ${name} ${help}`);
    lines.push(`# TYPE ${name} gauge`);
    for (const sample of samples) {
      lines.push(`${name}${fmtLabels(sample.labels ?? {})} ${num(sample.value)}`);
    }
  };

  gauge("lido_safety_scan_block_number", "Ethereum mainnet block number pinned for this snapshot.", [
    { labels: { chain_id: String(s.block.chainId) }, value: s.block.blockNumber },
  ]);
  gauge("lido_safety_scan_timestamp_seconds", "Block timestamp (Unix seconds) of the snapshot.", [
    { value: s.block.blockTimestamp },
  ]);
  gauge("lido_safety_scan_duration_ms", "Wall-clock duration of the safety scan in milliseconds.", [
    { value: s.durationMs },
  ]);
  gauge("lido_safety_scan_pinned_at_block", "1 if all RPC reads were pinned to the snapshot block.", [
    { value: s.block.pinnedAtBlock },
  ]);
  gauge("lido_safety_scan_block_skewed", "1 if RPC fell back to latest mid-scan (mixed-block skew possible).", [
    { value: s.block.blockSkewed },
  ]);
  gauge("lido_safety_scan_hash_verified", "1 if post-scan block hash matched the pinned snapshot block hash.", [
    { value: s.block.hashVerified },
  ]);
  gauge("lido_safety_scan_reorg_detected", "1 if block hash changed between scan start and finish.", [
    { value: s.block.reorgDetected },
  ]);
  gauge("lido_safety_findings_count", "Number of safety findings grouped by severity.", [
    { labels: { severity: "CRITICAL" }, value: s.summary.criticalCount },
    { labels: { severity: "WARN" }, value: s.summary.warnCount },
    { labels: { severity: "OK" }, value: s.summary.okCount },
  ]);

  // CircuitBreaker metrics
  const cbLive: Array<{ labels: Record<string, string>; value: boolean }> = [];
  const cbHbSec: Array<{ labels: Record<string, string>; value: bigint }> = [];
  const cbCount: Array<{ labels: Record<string, string>; value: number }> = [];
  const cbPaused: Array<{ labels: Record<string, string>; value: number }> = [];
  const cbPauseDur: Array<{ labels: Record<string, string>; value: bigint }> = [];

  for (const cb of s.circuitBreakers) {
    cbPauseDur.push({ labels: { breaker: cb.id }, value: cb.pauseDurationSec });
    for (const p of cb.pausers) {
      const labels = { breaker: cb.id, pauser: p.address, label: p.label };
      cbLive.push({ labels, value: p.isPauserLive });
      cbHbSec.push({ labels, value: p.remainingHeartbeatSec });
      cbCount.push({ labels, value: p.pausableCount });
    }
    const pausedTargets = cb.pausables.filter((t) => t.targetIsPaused === true).length;
    cbPaused.push({ labels: { breaker: cb.id }, value: pausedTargets });
  }

  gauge("lido_safety_cb_pauser_live", "1 if CircuitBreaker pauser is live (blockTimestamp < heartbeatExpiry).", cbLive);
  gauge("lido_safety_cb_pauser_heartbeat_remaining_seconds", "Seconds remaining until pauser heartbeat expires.", cbHbSec);
  gauge("lido_safety_cb_pauser_pausable_count", "Number of pausable targets registered to this pauser.", cbCount);
  gauge("lido_safety_cb_paused_targets_count", "Number of pausable targets currently paused.", cbPaused);
  gauge("lido_safety_cb_pause_duration_seconds", "Configured pauseDuration on the CircuitBreaker.", cbPauseDur);

  // LIP-37 EDF Delegation metrics (Prometheus 0.0.4 gauge naming: _count, not _total)
  gauge("lido_safety_edf_instances_count", "Total DelegationFactory instances discovered.", [
    { labels: { registry_status: "canonical" }, value: s.delegation.canonicalCount },
    { labels: { registry_status: "unlisted_in_docs" }, value: s.delegation.unlistedCount },
  ]);
  gauge("lido_safety_edf_pending_rotations_count", "DelegationContracts with a pending delegate in cooldown.", [
    { value: s.delegation.pendingRotationCount },
  ]);
  gauge("lido_safety_edf_low_gas_delegates_count", "Active EDF delegates with ETH balance below 0.05 ETH.", [
    { value: s.delegation.lowGasCount },
  ]);
  // Emit delegate ETH balance only for active, non-zero-address delegates so 0x0/terminated rows do not alias low-gas alerts.
  gauge(
    "lido_safety_edf_delegate_balance_eth",
    "ETH balance of active non-terminated, non-zero EDF delegate address.",
    s.delegation.instances
      .filter((i) => !i.isTerminated && !isZeroAddress(i.currentDelegate))
      .map((i) => ({
        labels: { label: i.label, instance: i.address, registry_status: i.registryStatus },
        value: Number(i.delegateBalanceEth),
      })),
  );

  // OracleReportSanityChecker metrics
  const sc = s.sanityChecker;
  gauge("lido_safety_orsc_consolidation_limit_eth_per_day", "Onchain consolidationEthAmountPerDayLimit (ETH/day).", [
    { value: sc.limits.consolidationEthAmountPerDayLimit },
  ]);
  gauge("lido_safety_orsc_exited_limit_eth_per_day", "Onchain exitedEthAmountPerDayLimit (ETH/day).", [
    { value: sc.limits.exitedEthAmountPerDayLimit },
  ]);
  gauge("lido_safety_orsc_appeared_limit_eth_per_day", "Onchain appearedEthAmountPerDayLimit (ETH/day).", [
    { value: sc.limits.appearedEthAmountPerDayLimit },
  ]);
  gauge("lido_safety_orsc_second_opinion_enabled", "1 if secondOpinionOracle is non-zero.", [
    { value: sc.secondOpinionEnabled },
  ]);
  gauge("lido_safety_orsc_consolidation_churn_eth_per_day", "Computed Beacon fulu consolidation churn for active scenario (ETH/day).", [
    { labels: { source: sc.activeScenario.source }, value: sc.activeScenario.consolidationChurnPerDayEth },
  ]);
  gauge("lido_safety_orsc_consolidation_naive_headroom_eth_per_day", "Naive consolidation limit headroom before APR slack (ETH/day).", [
    { labels: { source: sc.activeScenario.source }, value: sc.activeScenario.naiveHeadroomEthPerDay },
  ]);
  gauge("lido_safety_orsc_consolidation_adjusted_headroom_eth_per_day", "APR-safety-cap adjusted consolidation headroom (ETH/day).", [
    { labels: { source: sc.activeScenario.source }, value: Math.round(sc.activeScenario.adjustedHeadroomEthPerDay) },
  ]);

  // Beacon queue metrics
  gauge("lido_safety_beacon_reachable", "1 if public Beacon API responded.", [{ value: s.beacon.reachable }]);
  if (s.beacon.pendingDepositsCount !== null) {
    gauge("lido_safety_beacon_pending_deposits_count", "Beacon fulu pending_deposits queue length.", [
      { value: s.beacon.pendingDepositsCount },
    ]);
  }
  if (s.beacon.pendingPartialWithdrawalsCount !== null) {
    gauge("lido_safety_beacon_pending_partial_withdrawals_count", "Beacon fulu pending_partial_withdrawals queue length.", [
      { value: s.beacon.pendingPartialWithdrawalsCount },
    ]);
  }
  if (s.beacon.pendingConsolidationsCount !== null) {
    gauge("lido_safety_beacon_pending_consolidations_count", "Beacon fulu pending_consolidations queue length.", [
      { value: s.beacon.pendingConsolidationsCount },
    ]);
  }

  // Gateways metrics
  const gws = [s.gateways.twg, s.gateways.consolidationGateway];
  gauge(
    "lido_safety_gateway_paused",
    "1 if Pectra gateway reports isPaused() = true.",
    [
      ...gws.map((g) => ({ labels: { gateway: g.id }, value: g.isPaused })),
      { labels: { gateway: "topup_gateway" }, value: s.gateways.topUpGateway.isPaused },
    ],
  );
  gauge(
    "lido_safety_gateway_unlimited",
    "1 if rate-limited gateway has maxLimit == 0 (unlimited).",
    gws.map((g) => ({ labels: { gateway: g.id }, value: g.unlimited })),
  );
  gauge(
    "lido_safety_gateway_limit_current",
    "Current remaining requests in bounded rate-limited gateway bucket (omitted when unlimited).",
    gws.filter((g) => !g.unlimited).map((g) => ({ labels: { gateway: g.id }, value: g.currentLimit })),
  );
  gauge(
    "lido_safety_gateway_limit_max",
    "Maximum capacity of rate-limited gateway bucket.",
    gws.map((g) => ({ labels: { gateway: g.id }, value: g.maxLimit })),
  );
  gauge(
    "lido_safety_gateway_limit_remaining_percent",
    "Percent of rate-limited gateway bucket currently remaining (0-100).",
    gws.map((g) => ({ labels: { gateway: g.id }, value: Number(g.remainingPct.toFixed(4)) })),
  );
  gauge(
    "lido_safety_gateway_daily_refill_rate",
    "Refill requests restored per 24 hours.",
    gws.map((g) => ({ labels: { gateway: g.id }, value: Math.round(g.dailyRefillRate) })),
  );

  // Protocol context metrics
  const ctx = s.protocolContext;
  gauge("lido_safety_wq_paused", "1 if WithdrawalQueueERC721 is paused.", [{ value: ctx.wqIsPaused }]);
  gauge("lido_safety_wq_bunker_mode", "1 if WithdrawalQueue is in Bunker mode.", [{ value: ctx.wqIsBunkerModeActive }]);
  gauge("lido_safety_wq_unfinalized_requests", "Count of unfinalized withdrawal queue requests.", [
    { value: ctx.wqUnfinalizedCount },
  ]);
  gauge("lido_safety_vebo_paused", "1 if ValidatorsExitBusOracle is paused.", [{ value: ctx.veboIsPaused }]);
  gauge("lido_safety_oracles_ref_slots_aligned", "1 if AccountingOracle and VEBO lastProcessingRefSlot match.", [
    { value: ctx.oracleRefSlotsAligned },
  ]);
  gauge("lido_safety_dual_governance_effective_state", "DualGovernance effective state enum (1=Normal, 5=RageQuit).", [
    { value: ctx.dualGovernanceEffectiveState },
  ]);
  gauge("lido_safety_timelock_emergency_mode", "1 if EmergencyProtectedTimelock emergency mode is active.", [
    { value: ctx.timelockEmergencyMode },
  ]);

  return lines.join("\n") + "\n";
}
