import * as assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  assertMainnetBeaconSpec,
  assertMainnetChainId,
  ChainIdMismatchError,
  computeAprAdjustedCrossoverActiveStakeEth,
  computeChurnScenario,
  computeExitedValidatorsDoubledLimitEthPerDay,
  computeNaiveCrossoverActiveStakeEth,
  computeRateLimitTelemetry,
  DEFAULT_FULU_SPEC,
  deserializeSnapshot,
  diffSnapshots,
  evaluatePauserHeartbeat,
  formatHtml,
  formatJson,
  formatPrometheus,
  formatTextDrift,
  formatTextSnapshot,
  HTML_HTTP_CSP,
  HTML_META_CSP,
  stripControlChars,
  type SafetySnapshot,
} from "../src/index.js";
import { decodePackedRateLimitSlot, sanitizeErrorMessage } from "../src/utils.js";

const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");

test("Beacon fulu consolidation churn reproduces t/12260 and Vote #208 math exactly", () => {
  const s44 = computeChurnScenario({
    label: "44M",
    activeStakeEth: 44_000_000,
    source: "spec_reference",
    limitEthPerDay: 93_375,
    lidoClBalanceProxyEth: 9_650_000,
    annualBalanceIncreaseBP: 1_000,
    estimatedClRewardsEthPerDay: 1_000,
    spec: DEFAULT_FULU_SPEC,
  });
  assert.equal(s44.totalBalanceChurnPerEpochEth, 671);
  assert.equal(s44.activationExitChurnPerDayEth, 57_600);
  assert.equal(s44.consolidationChurnPerDayEth, 93_375);
  assert.equal(s44.naiveBreach, false);
  assert.equal(s44.naiveHeadroomEthPerDay, 0);

  // Dec 4, 2026 baseline (44.38M ETH): naive breach, absorbed by Zealynx aprSafetyCap slack
  const s4438 = computeChurnScenario({
    label: "44.38M",
    activeStakeEth: 44_380_000,
    source: "spec_reference",
    limitEthPerDay: 93_375,
    lidoClBalanceProxyEth: 9_650_000,
    annualBalanceIncreaseBP: 1_000,
    estimatedClRewardsEthPerDay: 1_000,
    spec: DEFAULT_FULU_SPEC,
  });
  assert.equal(s4438.totalBalanceChurnPerEpochEth, 677);
  assert.equal(s4438.consolidationChurnPerDayEth, 94_725);
  assert.equal(s4438.naiveBreach, true);
  assert.equal(s4438.naiveHeadroomEthPerDay, -1_350);
  assert.ok(s4438.aprSafetyCapEthPerDay > 2_640 && s4438.aprSafetyCapEthPerDay < 2_650);
  assert.ok(s4438.netAprSlackEthPerDay > 1_640 && s4438.netAprSlackEthPerDay < 1_650);
  assert.equal(s4438.adjustedBreach, false);
  assert.ok(s4438.adjustedHeadroomEthPerDay > 290);
  assert.equal(s4438.revertedNextFrameLimitEthPerDay, 186_750);

  // Vote #208 (60.00M ETH target)
  const s60 = computeChurnScenario({
    label: "60M",
    activeStakeEth: 60_000_000,
    source: "spec_reference",
    limitEthPerDay: 148_275,
    lidoClBalanceProxyEth: 9_650_000,
    annualBalanceIncreaseBP: 1_000,
    estimatedClRewardsEthPerDay: 1_000,
    spec: DEFAULT_FULU_SPEC,
  });
  assert.equal(s60.totalBalanceChurnPerEpochEth, 915);
  assert.equal(s60.consolidationChurnPerDayEth, 148_275);
  assert.equal(s60.naiveBreach, false);

  // Exact crossovers
  assert.equal(computeNaiveCrossoverActiveStakeEth(93_375, DEFAULT_FULU_SPEC), 43_974_656);
  assert.equal(computeNaiveCrossoverActiveStakeEth(148_275, DEFAULT_FULU_SPEC), 59_965_440);
  const aprCross = computeAprAdjustedCrossoverActiveStakeEth({
    limitEthPerDay: 93_375,
    lidoClBalanceProxyEth: 9_650_000,
    annualBalanceIncreaseBP: 1_000,
    estimatedClRewardsEthPerDay: 1_000,
    spec: DEFAULT_FULU_SPEC,
  });
  // (ceil((93375 + 1643.8356) / 225) + 256) * 65536 = (423 + 256) * 65536 = 44,498,944
  assert.equal(aprCross, 44_498_944);

  // checkExitedValidatorsCount doubling
  assert.equal(computeExitedValidatorsDoubledLimitEthPerDay(57_600n, 93_375n), 301_950);
  assert.equal(computeExitedValidatorsDoubledLimitEthPerDay(57_600n, 148_275n), 411_750);
});

test("CircuitBreaker isPauserLive uses strict < expiry boundary", () => {
  const expiry = 1_800_000_000n;
  const atBoundary = evaluatePauserHeartbeat({
    blockTimestamp: expiry,
    heartbeatExpiry: expiry,
    pausableCount: 5,
  });
  assert.equal(atBoundary.isPauserLiveStrict, false);
  assert.equal(atBoundary.remainingHeartbeatSec, 0n);
  assert.equal(atBoundary.severity, "CRITICAL");

  const oneSecBefore = evaluatePauserHeartbeat({
    blockTimestamp: expiry - 1n,
    heartbeatExpiry: expiry,
    pausableCount: 5,
  });
  assert.equal(oneSecBefore.isPauserLiveStrict, true);
  assert.equal(oneSecBefore.remainingHeartbeatSec, 1n);
  assert.equal(oneSecBefore.severity, "CRITICAL");

  const fiveDaysLeft = evaluatePauserHeartbeat({
    blockTimestamp: expiry - 5n * 86400n,
    heartbeatExpiry: expiry,
    pausableCount: 5,
  });
  assert.equal(fiveDaysLeft.severity, "WARN");

  const thirtyDaysLeft = evaluatePauserHeartbeat({
    blockTimestamp: expiry - 30n * 86400n,
    heartbeatExpiry: expiry,
    pausableCount: 5,
  });
  assert.equal(thirtyDaysLeft.severity, "OK");

  const unregisteredExpired = evaluatePauserHeartbeat({
    blockTimestamp: expiry,
    heartbeatExpiry: expiry,
    pausableCount: 0,
  });
  assert.equal(unregisteredExpired.severity, "OK");
});

test("Gateway rate-limit math reproduces live ConsolidationGateway [2900, 1, 30, 13, 107]", () => {
  const res = computeRateLimitTelemetry({
    maxLimit: 2900n,
    itemsPerFrame: 1n,
    frameDurationInSec: 30n,
    prevLimit: 13n,
    currentLimit: 107n,
    blockTimestamp: 1_797_684_015n,
    exactPrevTimestamp: 1_797_684_000n,
    isPaused: false,
  });
  assert.equal(res.unlimited, false);
  assert.ok(Math.abs(res.remainingPct - 3.689655) < 0.001);
  assert.equal(res.dailyRefillRate, 2880);
  assert.equal(res.secondsToFullUpperBound, 2793 * 30);
  assert.equal(res.secondsToNextRefillTick, 15);
  assert.equal(res.secondsToFullExact, 15 + 2792 * 30);
  assert.equal(res.severity, "CRITICAL");

  const paused = computeRateLimitTelemetry({
    maxLimit: 250n,
    itemsPerFrame: 1n,
    frameDurationInSec: 240n,
    prevLimit: 250n,
    currentLimit: 250n,
    blockTimestamp: 1_797_684_000n,
    exactPrevTimestamp: null,
    isPaused: true,
  });
  assert.equal(paused.severity, "CRITICAL");
  assert.equal(paused.secondsToFullExact, null);
});

test("Packed rate-limit storage slot decodes all 5 uint32 fields correctly", () => {
  const packed =
    2900n |
    (13n << 32n) |
    (1_797_684_000n << 64n) |
    (30n << 96n) |
    (1n << 128n);
  const hex = `0x${packed.toString(16).padStart(64, "0")}` as `0x${string}`;
  const decoded = decodePackedRateLimitSlot(hex);
  assert.equal(decoded.maxLimit, 2900n);
  assert.equal(decoded.prevLimit, 13n);
  assert.equal(decoded.prevTimestamp, 1_797_684_000n);
  assert.equal(decoded.frameDurationInSec, 30n);
  assert.equal(decoded.itemsPerFrame, 1n);
});

test("assertMainnetChainId fails closed on wrong chain IDs", () => {
  assert.doesNotThrow(() => assertMainnetChainId(1, "https://ethereum-rpc.publicnode.com"));
  for (const wrong of [0, 5, 137, 560048, 11155111]) {
    assert.throws(
      () => assertMainnetChainId(wrong, "https://example.invalid/v2/supersecretkey1234567890?api=xyz"),
      (err: unknown) => {
        if (!(err instanceof ChainIdMismatchError)) {
          assert.fail(`Expected ChainIdMismatchError, got ${String(err)}`);
        }
        assert.equal(err.observed, wrong);
        assert.ok(!err.message.includes("supersecretkey1234567890"));
        assert.ok(!err.message.includes("api=xyz"));
        return true;
      },
    );
  }
});

test("sanitizeErrorMessage redacts tokens, query strings, and Bearer headers", () => {
  const msg = sanitizeErrorMessage(
    new Error("Failed https://user:pass@rpc.example.com/v2/abcdef1234567890xyz?apikey=secret99 with Bearer eyJhbGciOiJIUzI1NiJ9"),
  );
  assert.ok(!msg.includes("secret99"));
  assert.ok(!msg.includes("abcdef1234567890xyz"));
  assert.ok(!msg.includes("user:pass"));
  assert.ok(!msg.includes("eyJhbGciOiJIUzI1NiJ9"));
});

test("diffSnapshots flags limit, EDF, pause, and DG changes while ignoring volatile currentLimit", () => {
  const base = {
    generatedAtIso: "2026-12-19T12:00:00Z",
    block: { blockNumber: "100" },
    circuitBreakers: [
      { id: "lip34", address: "0x6019", admin: "0x3e40", pauseDurationSec: "1814400", heartbeatIntervalSec: "31536000", pausableCount: 24, pausables: [{ address: "0xabc", targetIsPaused: false }] },
    ],
    delegation: {
      instances: [{ address: "0x1111", label: "lido-dev-team", owner: "0x2222", currentDelegate: "0x3333", pendingDelegate: "0x0000", cooldownSec: "172800", isTerminated: false }],
    },
    sanityChecker: { limits: { consolidationEthAmountPerDayLimit: "93375" }, secondOpinionOracle: "0x0000" },
    gateways: {
      twg: { isPaused: false, maxLimit: "250", itemsPerFrame: "1", frameDurationInSec: "240", currentLimit: "250" },
      consolidationGateway: { isPaused: false, maxLimit: "2900", itemsPerFrame: "1", frameDurationInSec: "30", currentLimit: "107" },
      topUpGateway: { isPaused: false, maxValidatorsPerTopUp: "32", minBlockDistance: "75", maxRootAgeSec: "600", targetBalanceGwei: "2046750000000", minTopUpGwei: "2000000000" },
    },
    protocolContext: { wqIsPaused: false, wqIsBunkerModeActive: false, veboIsPaused: false, dualGovernanceEffectiveState: 1, timelockEmergencyMode: false, timelockEnabled: true },
  };

  // Volatile currentLimit change only -> no drift
  const sameConfig = structuredClone(base);
  sameConfig.gateways.consolidationGateway.currentLimit = "2200";
  assert.equal(diffSnapshots(base, sameConfig).changed, false);

  // Real changes
  const drifted = structuredClone(base);
  drifted.block.blockNumber = "200";
  drifted.sanityChecker.limits.consolidationEthAmountPerDayLimit = "148275";
  drifted.circuitBreakers[0]!.pausables[0]!.targetIsPaused = true;
  drifted.delegation.instances.push({
    address: "0x9999",
    label: "unlisted_in_docs",
    owner: "0xaaaa",
    currentDelegate: "0xbbbb",
    pendingDelegate: "0x0000",
    cooldownSec: "172800",
    isTerminated: false,
  });
  drifted.protocolContext.dualGovernanceEffectiveState = 2;

  const report = diffSnapshots(base, drifted);
  assert.equal(report.changed, true);
  assert.equal(report.overallSeverity, "CRITICAL");
  assert.equal(report.exitCode, 2);
  assert.equal(report.changes.length, 4);
});

test("JSON, Prometheus, and HTML formatters are deterministic, valid, and XSS-safe", () => {
  const sample: SafetySnapshot = {
    schemaVersion: "1.0.0",
    toolVersion: "0.1.0",
    generatedAtIso: "2026-12-19T12:00:00Z",
    durationMs: 420,
    block: {
      chainId: 1,
      rpcUrl: "https://ethereum-rpc.publicnode.com",
      blockNumber: 26_664_500n,
      blockHash: "0xabc123",
      blockTimestamp: 1_797_684_000n,
      pinnedAtBlock: true,
      blockSkewed: false,
      hashVerified: true,
      reorgDetected: false,
      pinWarning: null,
      checkedBlockHashAfter: "0xabc123",
    },
    beacon: {
      url: "https://ethereum-beacon-api.publicnode.com",
      reachable: true,
      headSlot: 15_905_000,
      finalizedSlot: 15_904_930,
      syncDistance: 0,
      isSyncing: false,
      elOffline: false,
      pendingDepositsCount: 10,
      pendingPartialWithdrawalsCount: 20,
      pendingConsolidationsCount: 30,
      queueVersion: "fulu",
      spec: DEFAULT_FULU_SPEC,
      error: null,
    },
    circuitBreakers: [
      {
        id: "lip34",
        name: "CircuitBreaker <script>alert(1)</script>",
        address: "0x6019CB557978296BA3C08a7B73225C0975DFB2F7",
        deployBlock: 24993190,
        admin: "0x3e40D73EB977Dc6a537aF587D48316feE66E9C8c",
        adminLabel: "Lido \"Agent\" \\ Test",
        pauseDurationSec: 1814400n,
        heartbeatIntervalSec: 31536000n,
        minPauseDurationSec: 432000n,
        maxPauseDurationSec: 5184000n,
        minHeartbeatIntervalSec: 2592000n,
        maxHeartbeatIntervalSec: 94608000n,
        pausableCount: 1,
        pausers: [
          {
            address: "0x8772e3a2d86b9347a2688f9bc1808a6d8917760c",
            label: "Line1\nLine2\"Quoted",
            pausableCount: 1,
            isPauserLive: true,
            heartbeatExpiry: 1_816_440_479n,
            heartbeatExpiryIso: "2027-07-24T14:47:59.000Z",
            remainingHeartbeatSec: 18_756_479n,
            remainingHeartbeatDays: 217.1,
            severity: "OK",
          },
        ],
        pausables: [],
        eventCounts: { pauserSet: 1, pauserRevoked: 0, heartbeatUpdated: 1, pauseTriggered: 0 },
        eventSource: "routescan_logs",
        eventWarning: null,
      },
    ],
    delegation: {
      factoryAddress: "0xD990770eB2B4b6062EDdB06892fF179C693b46e6",
      deployBlock: 25875135,
      totalDiscovered: 1,
      canonicalCount: 1,
      unlistedCount: 0,
      terminatedCount: 0,
      pendingRotationCount: 0,
      lowGasCount: 0,
      source: "routescan_logs",
      sourceWarning: null,
      instances: [],
    },
    sanityChecker: {
      address: "0x147f8d3cf3004FAf9Bf94E88B54b6C06De507be9",
      deployBlock: 25437712,
      limits: {
        exitedEthAmountPerDayLimit: 57600n,
        appearedEthAmountPerDayLimit: 57600n,
        annualBalanceIncreaseBPLimit: 1000n,
        simulatedShareRateDeviationBPLimit: 50n,
        maxBalanceExitRequestedPerReportInEth: 19200n,
        maxEffectiveBalanceWeightWCType01: 32n,
        maxEffectiveBalanceWeightWCType02: 2048n,
        maxItemsPerExtraDataTransaction: 8n,
        maxNodeOperatorsPerExtraDataItem: 24n,
        requestTimestampMargin: 7680n,
        maxPositiveTokenRebase: 750000n,
        maxCLBalanceDecreaseBP: 360n,
        clBalanceOraclesErrorUpperBPLimit: 50n,
        consolidationEthAmountPerDayLimit: 93375n,
        exitedValidatorEthAmountLimit: 32n,
        externalPendingBalanceCapEth: 300n,
      },
      reportDataCount: 150n,
      lastReportTimestamp: 1797681611n,
      lastReportTimestampIso: "2026-12-19T12:00:11.000Z",
      lastVaultBalanceAfterTransferWei: 0n,
      isPostMigrationFirstReportDone: true,
      secondOpinionOracle: "0x0000000000000000000000000000000000000000",
      secondOpinionEnabled: false,
      lidoClBalanceProxyEth: 9_624_813,
      naiveCrossoverActiveStakeEth: 43_974_656,
      aprAdjustedCrossoverActiveStakeEth: 44_498_944,
      exitedValidatorsDoubledLimitEthPerDay: 301_950,
      vote208ProposedConsolidationLimitEthPerDay: 148_275,
      vote208ExitedValidatorsDoubledLimitEthPerDay: 411_750,
      consolidationGatewayDailyRefillEthAt32: 92_160,
      activeScenario: computeChurnScenario({
        label: "44.38M",
        activeStakeEth: 44_380_000,
        source: "spec_reference",
        limitEthPerDay: 93_375,
        lidoClBalanceProxyEth: 9_624_813,
        annualBalanceIncreaseBP: 1000,
        estimatedClRewardsEthPerDay: 1000,
        spec: DEFAULT_FULU_SPEC,
      }),
      referenceScenarios: [],
      beaconSpecSource: "beacon_live",
    },
    gateways: {
      twg: {
        id: "twg",
        name: "TWG",
        address: "0xDC00116a0D3E064427dA2600449cfD2566B3037B",
        deployBlock: 23346245,
        isPaused: false,
        resumeSinceTimestamp: 0n,
        remainingPauseSec: 0n,
        isInfinitePause: false,
        unlimited: false,
        maxLimit: 250n,
        itemsPerFrame: 1n,
        frameDurationInSec: 240n,
        prevLimit: 241n,
        currentLimit: 250n,
        remainingPct: 100,
        dailyRefillRate: 360,
        secondsToFullUpperBound: 0,
        exactPrevTimestamp: null,
        secondsToNextRefillTick: null,
        secondsToFullExact: null,
        storageSlotRead: false,
        severity: "OK",
      },
      consolidationGateway: {
        id: "consolidation_gateway",
        name: "CG",
        address: "0x17be979344f2c2cC806229a532D92f8742C10462",
        deployBlock: 25437713,
        isPaused: false,
        resumeSinceTimestamp: 0n,
        remainingPauseSec: 0n,
        isInfinitePause: false,
        unlimited: false,
        maxLimit: 2900n,
        itemsPerFrame: 1n,
        frameDurationInSec: 30n,
        prevLimit: 13n,
        currentLimit: 107n,
        remainingPct: 3.6897,
        dailyRefillRate: 2880,
        secondsToFullUpperBound: 83790,
        exactPrevTimestamp: null,
        secondsToNextRefillTick: null,
        secondsToFullExact: null,
        storageSlotRead: false,
        severity: "CRITICAL",
      },
      topUpGateway: {
        address: "0x3FC2C71579D80790Aaa3fc7Be8B66ac39dC57374",
        deployBlock: 25437710,
        isPaused: false,
        resumeSinceTimestamp: 0n,
        remainingPauseSec: 0n,
        isInfinitePause: false,
        slotsPerEpoch: 32n,
        lastTopUpTimestamp: 1796827211n,
        lastTopUpTimestampIso: "2026-12-09T14:40:11.000Z",
        secondsSinceLastTopUp: 856789n,
        maxValidatorsPerTopUp: 32n,
        minBlockDistance: 75n,
        isBlockDistancePassed: true,
        maxRootAgeSec: 600n,
        targetBalanceGwei: 2046750000000n,
        targetBalanceEth: "2046.75",
        minTopUpGwei: 2000000000n,
        minTopUpEth: "2.00",
        severity: "OK",
      },
      consolidationBus: null,
    },
    protocolContext: {
      stEthTotalSupplyWei: 9624813000000000000000000n,
      stEthTotalSupplyEth: "9624813.00",
      stEthTotalShares: 7684428000000000000000000n,
      wstEthPerTokenWei: 1252508000000000000n,
      wstEthStEthPerToken: "1.252508",
      wqIsPaused: false,
      wqIsBunkerModeActive: false,
      wqLastRequestId: 145026n,
      wqLastFinalizedRequestId: 144006n,
      wqUnfinalizedCount: 1020n,
      wqUnfinalizedStEthWei: 305015000000000000000000n,
      wqUnfinalizedStEth: "305015.00",
      accountingOracleLastRefSlot: 15904799n,
      veboLastRefSlot: 15904799n,
      veboIsPaused: false,
      oracleRefSlotsAligned: true,
      dualGovernancePersistedState: 1,
      dualGovernanceEffectiveState: 1,
      dualGovernanceStateName: "Normal",
      timelockEmergencyMode: false,
      timelockEnabled: true,
      timelockProposalsCount: 16n,
    },
    findings: [],
    summary: { overallSeverity: "OK", exitCode: 0, okCount: 0, warnCount: 0, criticalCount: 0 },
  };

  const json = formatJson(sample);
  assert.ok(json.includes('"blockNumber": "26664500"'));
  assert.deepEqual(JSON.parse(formatJson({ b: 2n, a: 1n })), { a: "1", b: "2" });

  const prom = formatPrometheus(sample);
  assert.ok(prom.includes("# HELP lido_safety_scan_block_number"));
  assert.ok(prom.includes("# TYPE lido_safety_gateway_limit_remaining_percent gauge"));
  assert.ok(prom.includes('label="Line1\\nLine2\\"Quoted"'));
  assert.ok(!prom.includes("NaN") && !prom.includes("Infinity"));

  const html = formatHtml(sample);
  assert.ok(!html.includes("<script>alert(1)</script>"));
  assert.ok(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert.ok(html.includes("\\u003cscript>alert(1)"));
  assert.ok(!/<script[^>]+src=/i.test(html));
  assert.ok(!/<link[^>]+href=/i.test(html));
  assert.ok(!/<img[^>]+src=/i.test(html));
  // MED-5: strict SHA-256 CSP, zero unsafe-inline, frame-ancestors in HTTP header
  assert.ok(!HTML_META_CSP.includes("unsafe-inline"));
  assert.ok(!HTML_HTTP_CSP.includes("unsafe-inline"));
  assert.ok(HTML_META_CSP.includes("sha256-"));
  assert.ok(HTML_HTTP_CSP.includes("frame-ancestors 'none'"));
  assert.ok(!HTML_HTTP_CSP.includes("connect-src"));

  // Round-trip deserializeSnapshot preserves bigints cleanly
  const roundTripped = deserializeSnapshot(JSON.parse(json));
  assert.equal(roundTripped.block.blockNumber, 26_664_500n);
  assert.equal(roundTripped.sanityChecker.limits.consolidationEthAmountPerDayLimit, 93375n);
  assert.equal(roundTripped.block.hashVerified, true);
});

test("HIGH-1: unverified block hash and mixed-block skew never render Hash Verified / Pinned YES", () => {
  const unverified: SafetySnapshot = deserializeSnapshot({
    schemaVersion: "1.0.0",
    toolVersion: "0.1.0",
    generatedAtIso: "2026-12-19T12:00:00Z",
    durationMs: 100,
    block: {
      chainId: 1,
      rpcUrl: "https://ethereum-rpc.publicnode.com",
      blockNumber: "100",
      blockHash: "0xabc",
      blockTimestamp: "1797684000",
      pinnedAtBlock: false,
      blockSkewed: true,
      hashVerified: false,
      reorgDetected: false,
      pinWarning: "recheck failed",
      checkedBlockHashAfter: null,
    },
    beacon: { url: "x", reachable: false, headSlot: null, finalizedSlot: null, syncDistance: null, isSyncing: null, elOffline: null, pendingDepositsCount: null, pendingPartialWithdrawalsCount: null, pendingConsolidationsCount: null, queueVersion: null, spec: DEFAULT_FULU_SPEC, error: null },
    circuitBreakers: [],
    delegation: { factoryAddress: "0x0", deployBlock: 0, totalDiscovered: 0, canonicalCount: 0, unlistedCount: 0, terminatedCount: 0, pendingRotationCount: 0, lowGasCount: 0, source: "offline_seed", sourceWarning: null, instances: [] },
    sanityChecker: {
      address: "0x0", deployBlock: 0,
      limits: { exitedEthAmountPerDayLimit: "1", appearedEthAmountPerDayLimit: "1", annualBalanceIncreaseBPLimit: "1", simulatedShareRateDeviationBPLimit: "1", maxBalanceExitRequestedPerReportInEth: "1", maxEffectiveBalanceWeightWCType01: "1", maxEffectiveBalanceWeightWCType02: "1", maxItemsPerExtraDataTransaction: "1", maxNodeOperatorsPerExtraDataItem: "1", requestTimestampMargin: "1", maxPositiveTokenRebase: "1", maxCLBalanceDecreaseBP: "1", clBalanceOraclesErrorUpperBPLimit: "1", consolidationEthAmountPerDayLimit: "93375", exitedValidatorEthAmountLimit: "32", externalPendingBalanceCapEth: "300" },
      reportDataCount: "1", lastReportTimestamp: "1", lastReportTimestampIso: null, lastVaultBalanceAfterTransferWei: "0", isPostMigrationFirstReportDone: true, secondOpinionOracle: "0x0000000000000000000000000000000000000000", secondOpinionEnabled: false, lidoClBalanceProxyEth: 9600000, naiveCrossoverActiveStakeEth: 43974656, aprAdjustedCrossoverActiveStakeEth: 44498944, exitedValidatorsDoubledLimitEthPerDay: 301950, vote208ProposedConsolidationLimitEthPerDay: 148275, vote208ExitedValidatorsDoubledLimitEthPerDay: 411750, consolidationGatewayDailyRefillEthAt32: null,
      activeScenario: computeChurnScenario({ label: "x", activeStakeEth: 44000000, source: "spec_reference", limitEthPerDay: 93375, lidoClBalanceProxyEth: 9600000, annualBalanceIncreaseBP: 1000, estimatedClRewardsEthPerDay: 1000, spec: DEFAULT_FULU_SPEC }),
      referenceScenarios: [], beaconSpecSource: "spec_reference",
    },
    gateways: {
      twg: { id: "twg", name: "TWG", address: "0x0", deployBlock: 0, isPaused: false, resumeSinceTimestamp: "0", remainingPauseSec: "0", isInfinitePause: false, unlimited: true, maxLimit: "0", itemsPerFrame: "0", frameDurationInSec: "0", prevLimit: "0", currentLimit: "0", remainingPct: 100, dailyRefillRate: 0, secondsToFullUpperBound: 0, exactPrevTimestamp: null, secondsToNextRefillTick: null, secondsToFullExact: null, storageSlotRead: false, severity: "OK" },
      consolidationGateway: { id: "consolidation_gateway", name: "CG", address: "0x0", deployBlock: 0, isPaused: false, resumeSinceTimestamp: "0", remainingPauseSec: "0", isInfinitePause: false, unlimited: false, maxLimit: "2900", itemsPerFrame: "1", frameDurationInSec: "30", prevLimit: "13", currentLimit: "107", remainingPct: 3.7, dailyRefillRate: 2880, secondsToFullUpperBound: 83790, exactPrevTimestamp: null, secondsToNextRefillTick: null, secondsToFullExact: null, storageSlotRead: false, severity: "CRITICAL" },
      topUpGateway: { address: "0x0", deployBlock: 0, isPaused: false, resumeSinceTimestamp: "0", remainingPauseSec: "0", isInfinitePause: false, slotsPerEpoch: "32", lastTopUpTimestamp: "0", lastTopUpTimestampIso: null, secondsSinceLastTopUp: "0", maxValidatorsPerTopUp: "32", minBlockDistance: "75", isBlockDistancePassed: true, maxRootAgeSec: "600", targetBalanceGwei: "0", targetBalanceEth: "0", minTopUpGwei: "0", minTopUpEth: "0", severity: "OK" },
      consolidationBus: null,
    },
    protocolContext: { stEthTotalSupplyWei: "0", stEthTotalSupplyEth: "0", stEthTotalShares: "0", wstEthPerTokenWei: "0", wstEthStEthPerToken: "0", wqIsPaused: false, wqIsBunkerModeActive: false, wqLastRequestId: "0", wqLastFinalizedRequestId: "0", wqUnfinalizedCount: "0", wqUnfinalizedStEthWei: "0", wqUnfinalizedStEth: "0", accountingOracleLastRefSlot: "0", veboLastRefSlot: "0", veboIsPaused: false, oracleRefSlotsAligned: true, dualGovernancePersistedState: 1, dualGovernanceEffectiveState: 1, dualGovernanceStateName: "Normal", timelockEmergencyMode: false, timelockEnabled: true, timelockProposalsCount: "0" },
    findings: [],
    summary: { overallSeverity: "OK", exitCode: 0, okCount: 0, warnCount: 0, criticalCount: 0 },
  });

  const text = formatTextSnapshot(unverified);
  assert.ok(text.includes("Pinned: SKEWED"));
  assert.ok(text.includes("Hash: UNVERIFIED"));
  const html = formatHtml(unverified);
  assert.ok(html.includes("Mixed-Block Skew"));
  assert.ok(html.includes("Hash Unverified"));
  assert.ok(!html.includes("Hash Verified"));
  const prom = formatPrometheus(unverified);
  assert.ok(prom.includes("lido_safety_scan_hash_verified 0"));
  assert.ok(prom.includes("lido_safety_scan_block_skewed 1"));
  // MED-7: unlimited gateway emits unlimited=1 and omits -1 sentinel on limit_current
  assert.ok(prom.includes('lido_safety_gateway_unlimited{gateway="twg"} 1'));
  assert.ok(!prom.includes('lido_safety_gateway_limit_current{gateway="twg"}'));
  assert.ok(prom.includes("lido_safety_edf_instances_count{"));
  assert.ok(!prom.includes("lido_safety_edf_instances_total"));
});

test("HIGH-2: Prometheus alert rules put heartbeat seconds first in `and` and match exported metrics", () => {
  const yml = readFileSync(join(REPO_ROOT, "templates", "prometheus-alerts.yml"), "utf8");
  assert.ok(yml.includes("lido_safety_cb_pauser_heartbeat_remaining_seconds < 604800 and lido_safety_cb_pauser_pausable_count > 0"));
  assert.ok(yml.includes("lido_safety_cb_pauser_heartbeat_remaining_seconds < 172800 and lido_safety_cb_pauser_pausable_count > 0"));
  assert.ok(yml.includes("lido_safety_cb_pauser_live == 0 and lido_safety_cb_pauser_pausable_count > 0"));
  assert.ok(yml.includes("lido_safety_edf_instances_count"));
  assert.ok(!yml.includes("lido_safety_edf_instances_total"));
  assert.ok(yml.includes("lido_safety_gateway_unlimited == 0"));
  assert.ok(yml.includes("lido_safety_scan_hash_verified == 0"));
});

test("MED-2: Beacon spec rejects non-mainnet chainId and diffSnapshots flags removals/pauser swaps/chain mismatch", () => {
  assert.doesNotThrow(() => assertMainnetBeaconSpec({ DEPOSIT_CHAIN_ID: "1", CONFIG_NAME: "mainnet" }));
  assert.throws(() => assertMainnetBeaconSpec({ DEPOSIT_CHAIN_ID: "560048", CONFIG_NAME: "hoodi" }));
  assert.throws(() => assertMainnetBeaconSpec({ DEPOSIT_CHAIN_ID: "11155111", CONFIG_NAME: "sepolia" }));

  const base = {
    schemaVersion: "1.0.0",
    generatedAtIso: "2026-12-19T12:00:00Z",
    block: { chainId: 1, blockNumber: "100" },
    circuitBreakers: [
      { id: "lip34", address: "0x6019", admin: "0x3e40", pauseDurationSec: "1814400", heartbeatIntervalSec: "31536000", pausableCount: 1, pausables: [{ address: "0xaaa", pauser: "0x111", targetIsPaused: false }] },
    ],
    delegation: {
      instances: [{ address: "0x1111", label: "lido-dev-team", owner: "0x2222", currentDelegate: "0x3333", pendingDelegate: "0x0000", cooldownSec: "172800", isTerminated: false }],
    },
    sanityChecker: { limits: { consolidationEthAmountPerDayLimit: "93375" }, secondOpinionOracle: "0x0000" },
    gateways: { twg: {}, consolidationGateway: {}, topUpGateway: {} },
    protocolContext: {},
  };
  const mutated = structuredClone(base);
  mutated.block.chainId = 560048;
  mutated.circuitBreakers[0]!.pausables[0]!.pauser = "0x999";
  mutated.delegation.instances = [];

  const diff = diffSnapshots(base, mutated);
  assert.equal(diff.changed, true);
  assert.equal(diff.overallSeverity, "CRITICAL");
  assert.ok(diff.changes.some((c) => c.field === "snapshot.chainId"));
  assert.ok(diff.changes.some((c) => c.field === "circuitBreaker.lip34.pauser.0xaaa"));
  assert.ok(diff.changes.some((c) => c.field === "delegation.0x1111"));
});

test("MED-4: stripControlChars and text formatters neutralize ANSI/OSC escape sequences", () => {
  const hostile = "\u001b[31mFAKE\u001b[0m\u001b]8;;https://evil.invalid\u0007CLICK\u001b\\ \r\bOK";
  const cleaned = stripControlChars(hostile);
  assert.ok(!cleaned.includes("\u001b"));
  assert.ok(!cleaned.includes("\r"));
  assert.ok(!cleaned.includes("\b"));
  const driftText = formatTextDrift({
    baselineGeneratedAt: "t0",
    currentGeneratedAt: "t1",
    baselineBlock: "1",
    currentBlock: "2",
    changed: true,
    overallSeverity: "WARN",
    exitCode: 1,
    changes: [{ field: hostile, category: "gateways", severity: "WARN", baseline: hostile, current: "x", summary: hostile }],
  });
  assert.ok(!driftText.includes("\u001b"));
});
