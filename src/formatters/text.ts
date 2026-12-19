import type { DriftReport, SafetySnapshot } from "../types.js";
import { formatDuration, sanitizeDisplayText, shortAddress } from "../utils.js";

function pad(str: string, width: number): string {
  const clean = sanitizeDisplayText(str, 200);
  return clean.length >= width ? clean.slice(0, width) : clean + " ".repeat(width - clean.length);
}

function clean(str: string): string {
  return sanitizeDisplayText(str, 400);
}

export function formatTextSnapshot(s: SafetySnapshot): string {
  const lines: string[] = [];
  const hr = "=".repeat(88);
  const sub = "-".repeat(88);

  lines.push(hr);
  lines.push(`LIDO SAFETY CONSOLE v${s.toolVersion}  |  STATUS: ${s.summary.overallSeverity} (exit ${s.summary.exitCode})`);
  const hashLabel = s.block.reorgDetected ? "REORG" : s.block.hashVerified ? "VERIFIED" : "UNVERIFIED";
  lines.push(
    `Block: #${s.block.blockNumber.toString()} (${shortAddress(s.block.blockHash)})  |  Chain: ${s.block.chainId}  |  Pinned: ${s.block.pinnedAtBlock ? "YES" : s.block.blockSkewed ? "SKEWED" : "NO"}  |  Hash: ${hashLabel}`,
  );
  lines.push(`Generated: ${clean(s.generatedAtIso)}  |  Duration: ${s.durationMs}ms  |  RPC: ${clean(s.block.rpcUrl)}`);
  lines.push(hr);

  lines.push("");
  lines.push(`[FINDINGS]  CRITICAL=${s.summary.criticalCount}  WARN=${s.summary.warnCount}  OK=${s.summary.okCount}`);
  if (s.findings.length === 0) {
    lines.push("  (none)");
  } else {
    for (const f of s.findings) {
      lines.push(`  [${pad(f.severity, 8)}] (${clean(f.module)}) ${clean(f.title)}`);
      lines.push(`             ${clean(f.detail)}`);
    }
  }

  lines.push("");
  lines.push(sub);
  lines.push("[CIRCUIT BREAKERS]");
  for (const cb of s.circuitBreakers) {
    lines.push(
      `  ${cb.name} (${shortAddress(cb.address)})  |  Admin: ${cb.adminLabel}  |  Pausables: ${cb.pausableCount}  |  PauseDur: ${formatDuration(cb.pauseDurationSec)}  |  HBInt: ${formatDuration(cb.heartbeatIntervalSec)}`,
    );
    lines.push(
      `    Events (${cb.eventSource}): PauserSet=${cb.eventCounts.pauserSet}, Revoked=${cb.eventCounts.pauserRevoked}, Heartbeat=${cb.eventCounts.heartbeatUpdated}, PauseTriggered=${cb.eventCounts.pauseTriggered}`,
    );
    for (const p of cb.pausers) {
      lines.push(
        `    - [${pad(p.severity, 8)}] ${pad(p.label, 34)} pausables=${String(p.pausableCount).padStart(2)}  live=${String(p.isPauserLive).padEnd(5)}  hb_left=${p.remainingHeartbeatDays.toFixed(1)}d (${p.heartbeatExpiryIso?.slice(0, 10) ?? "n/a"})`,
      );
    }
    const paused = cb.pausables.filter((x) => x.targetIsPaused === true);
    if (paused.length > 0) {
      lines.push(`    PAUSED TARGETS: ${paused.map((x) => `${x.label} (${x.address})`).join(", ")}`);
    }
  }

  lines.push("");
  lines.push(sub);
  lines.push(
    `[LIP-37 EDF DELEGATION]  Total=${s.delegation.totalDiscovered}  Canonical=${s.delegation.canonicalCount}  Unlisted=${s.delegation.unlistedCount}  Terminated=${s.delegation.terminatedCount}  Pending=${s.delegation.pendingRotationCount}  LowGas=${s.delegation.lowGasCount}  Source=${s.delegation.source}`,
  );
  lines.push(`  ${pad("LABEL", 22)} ${pad("STATUS", 17)} ${pad("ADDRESS", 13)} ${pad("DELEGATE", 13)} ${pad("ETH", 9)} ${pad("COOLDOWN", 10)}`);
  for (const inst of s.delegation.instances) {
    const status = inst.isTerminated
      ? "terminated"
      : inst.pendingCooldownRemainingSec > 0n
        ? "pending_rot"
        : inst.registryStatus;
    lines.push(
      `  ${pad(inst.label, 22)} ${pad(status, 17)} ${pad(shortAddress(inst.address), 13)} ${pad(shortAddress(inst.currentDelegate), 13)} ${pad(inst.delegateBalanceEth, 9)} ${pad(formatDuration(inst.cooldownSec), 10)}${inst.lowGasWarning ? " [LOW GAS]" : ""}`,
    );
  }

  lines.push("");
  lines.push(sub);
  const sc = s.sanityChecker;
  lines.push(`[ORACLE REPORT SANITY CHECKER v4.0.0]  ${shortAddress(sc.address)}  |  Reports=${sc.reportDataCount.toString()}  |  SecondOpinion=${sc.secondOpinionEnabled ? shortAddress(sc.secondOpinionOracle) : "DISABLED (0x0)"}`);
  lines.push(
    `  Consolidation limit: ${sc.limits.consolidationEthAmountPerDayLimit.toString()} ETH/day  (Vote #208 proposed: ${sc.vote208ProposedConsolidationLimitEthPerDay.toLocaleString()} ETH/day)`,
  );
  lines.push(
    `  Exited/Appeared limit: ${sc.limits.exitedEthAmountPerDayLimit.toString()} / ${sc.limits.appearedEthAmountPerDayLimit.toString()} ETH/day  |  checkExitedValidatorsCount cap: ${sc.exitedValidatorsDoubledLimitEthPerDay.toLocaleString()} ETH/day (2x)`,
  );
  lines.push(
    `  Active scenario [${sc.activeScenario.source}]: ${sc.activeScenario.label} -> churn=${sc.activeScenario.consolidationChurnPerDayEth.toLocaleString()} ETH/day | naiveHeadroom=${sc.activeScenario.naiveHeadroomEthPerDay.toLocaleString()} | aprSlack=+${Math.round(sc.activeScenario.netAprSlackEthPerDay).toLocaleString()} | adjHeadroom=${Math.round(sc.activeScenario.adjustedHeadroomEthPerDay).toLocaleString()}`,
  );
  lines.push(
    `  Crossovers: naive=${(sc.naiveCrossoverActiveStakeEth / 1e6).toFixed(2)}M ETH | APR-adjusted=${(sc.aprAdjustedCrossoverActiveStakeEth / 1e6).toFixed(2)}M ETH (using stETH supply ${sc.lidoClBalanceProxyEth.toFixed(0)} ETH proxy)`,
  );
  lines.push(
    `  Beacon [${s.beacon.reachable ? "LIVE" : "OFFLINE"}]: head=${s.beacon.headSlot ?? "n/a"} finalized=${s.beacon.finalizedSlot ?? "n/a"} | queues(${clean(s.beacon.queueVersion ?? "n/a")}): dep=${s.beacon.pendingDepositsCount ?? "n/a"} pw=${s.beacon.pendingPartialWithdrawalsCount ?? "n/a"} cons=${s.beacon.pendingConsolidationsCount ?? "n/a"}`,
  );

  lines.push("");
  lines.push(sub);
  lines.push("[PECTRA GATEWAYS]");
  for (const gw of [s.gateways.twg, s.gateways.consolidationGateway]) {
    const refillTxt = gw.secondsToFullExact !== null
      ? `full in ${formatDuration(gw.secondsToFullExact)} (next tick ${formatDuration(gw.secondsToNextRefillTick ?? 0)})`
      : `full <= ${formatDuration(gw.secondsToFullUpperBound)} (upper bound)`;
    lines.push(
      `  [${pad(gw.severity, 8)}] ${pad(gw.name, 38)} paused=${String(gw.isPaused).padEnd(5)} ${gw.currentLimit.toString()}/${gw.maxLimit.toString()} (${gw.remainingPct.toFixed(1)}%) | ${gw.itemsPerFrame.toString()}/${gw.frameDurationInSec.toString()}s (${Math.round(gw.dailyRefillRate)}/d) | ${refillTxt}`,
    );
  }
  const tu = s.gateways.topUpGateway;
  lines.push(
    `  [${pad(tu.severity, 8)}] ${pad("TopUpGateway", 38)} paused=${String(tu.isPaused).padEnd(5)} maxVal=${tu.maxValidatorsPerTopUp.toString()} minDist=${tu.minBlockDistance.toString()}blk (${tu.isBlockDistancePassed ? "passed" : "cooling"}) target=${tu.targetBalanceEth} ETH last=${tu.lastTopUpTimestampIso?.slice(0, 10) ?? "n/a"}`,
  );
  if (s.gateways.consolidationBus) {
    const bus = s.gateways.consolidationBus;
    lines.push(
      `  [INFO    ] ${pad("ConsolidationBus", 38)} batch=${bus.batchSize.toString()} maxGroups=${bus.maxGroupsInBatch.toString()} delay=${formatDuration(bus.executionDelaySec)}`,
    );
  }

  lines.push("");
  lines.push(sub);
  const ctx = s.protocolContext;
  lines.push("[PROTOCOL CONTEXT]");
  lines.push(
    `  stETH Supply: ${ctx.stEthTotalSupplyEth} ETH  |  wstETH Rate: ${ctx.wstEthStEthPerToken}  |  DualGov: ${ctx.dualGovernanceStateName} (${ctx.dualGovernanceEffectiveState})`,
  );
  lines.push(
    `  WQ: paused=${ctx.wqIsPaused}, bunker=${ctx.wqIsBunkerModeActive}, unfinalized=${ctx.wqUnfinalizedCount.toString()} reqs (${ctx.wqUnfinalizedStEth} stETH)`,
  );
  lines.push(
    `  Oracles: AO_slot=${ctx.accountingOracleLastRefSlot.toString()}, VEBO_slot=${ctx.veboLastRefSlot.toString()} (${ctx.oracleRefSlotsAligned ? "aligned" : "SKEW"}), VEBO_paused=${ctx.veboIsPaused}`,
  );
  lines.push(
    `  Timelock: emergency=${ctx.timelockEmergencyMode}, enabled=${ctx.timelockEnabled}, proposals=${ctx.timelockProposalsCount.toString()}`,
  );
  lines.push(hr);

  return lines.join("\n");
}

export function formatTextDrift(d: DriftReport): string {
  const lines: string[] = [];
  lines.push(`LIDO SAFETY DRIFT CHECK  |  STATUS: ${clean(d.overallSeverity)} (exit ${d.exitCode})`);
  lines.push(`Baseline: block #${clean(d.baselineBlock)} (${clean(d.baselineGeneratedAt)})`);
  lines.push(`Current:  block #${clean(d.currentBlock)} (${clean(d.currentGeneratedAt)})`);
  if (!d.changed) {
    lines.push("No safety parameter or state drift detected.");
    return lines.join("\n");
  }
  lines.push(`Detected ${d.changes.length} change(s):`);
  for (const ch of d.changes) {
    lines.push(`  [${pad(ch.severity, 8)}] ${clean(ch.field)}: ${clean(ch.summary)}`);
    lines.push(`             baseline=${clean(ch.baseline)}  ->  current=${clean(ch.current)}`);
  }
  return lines.join("\n");
}
