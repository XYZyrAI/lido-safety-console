import type { Address } from "viem";
import {
  CONSOLIDATION_BUS_ABI,
  CONSOLIDATION_GATEWAY_ABI,
  TOP_UP_GATEWAY_ABI,
  TRIGGERABLE_WITHDRAWALS_GATEWAY_ABI,
} from "../abis.js";
import { CONTRACTS, THRESHOLDS } from "../config.js";
import type { PinnedRpcSession } from "../rpc.js";
import type {
  ConsolidationBusReport,
  Finding,
  GatewaysReport,
  RateLimitedGatewayReport,
  Severity,
  TopUpGatewayReport,
} from "../types.js";
import {
  ceilDiv,
  decodePackedRateLimitSlot,
  formatUnitsDecimal,
  MAX_UINT256,
  toIsoFromUnixSec,
} from "../utils.js";

export function computeRateLimitTelemetry(params: {
  maxLimit: bigint;
  itemsPerFrame: bigint;
  frameDurationInSec: bigint;
  prevLimit: bigint;
  currentLimit: bigint;
  blockTimestamp: bigint;
  exactPrevTimestamp: bigint | null;
  isPaused: boolean;
}): {
  unlimited: boolean;
  remainingPct: number;
  dailyRefillRate: number;
  secondsToFullUpperBound: number;
  secondsToNextRefillTick: number | null;
  secondsToFullExact: number | null;
  severity: Severity;
} {
  const unlimited = params.maxLimit === 0n;
  const maxNum = Number(params.maxLimit);
  const currNum = unlimited ? maxNum : Number(params.currentLimit);
  const itemsNum = Number(params.itemsPerFrame);
  const frameNum = Number(params.frameDurationInSec);

  const remainingPct = unlimited ? 100 : maxNum > 0 ? Math.min(100, Math.max(0, (currNum / maxNum) * 100)) : 0;
  const dailyRefillRate = frameNum > 0 ? (itemsNum * 86400) / frameNum : 0;

  const deficit = unlimited ? 0 : Math.max(0, maxNum - currNum);
  const framesToFull = itemsNum > 0 && deficit > 0 ? ceilDiv(deficit, itemsNum) : 0;
  const secondsToFullUpperBound = framesToFull * frameNum;

  let secondsToNextRefillTick: number | null = null;
  let secondsToFullExact: number | null = null;

  if (!unlimited && frameNum > 0 && params.exactPrevTimestamp !== null && params.exactPrevTimestamp > 0n) {
    const elapsed = params.blockTimestamp > params.exactPrevTimestamp
      ? params.blockTimestamp - params.exactPrevTimestamp
      : 0n;
    const framesPassed = elapsed / params.frameDurationInSec;
    const nextTick = params.exactPrevTimestamp + (framesPassed + 1n) * params.frameDurationInSec;
    secondsToNextRefillTick = nextTick > params.blockTimestamp ? Number(nextTick - params.blockTimestamp) : 0;
    if (framesToFull === 0) {
      secondsToFullExact = 0;
    } else if (itemsNum > 0) {
      secondsToFullExact = secondsToNextRefillTick + (framesToFull - 1) * frameNum;
    }
  }

  let severity: Severity = "OK";
  if (params.isPaused) {
    severity = "CRITICAL";
  } else if (!unlimited) {
    if (remainingPct < THRESHOLDS.gatewayCriticalPct) {
      severity = "CRITICAL";
    } else if (remainingPct < THRESHOLDS.gatewayWarnPct) {
      severity = "WARN";
    }
  }

  return {
    unlimited,
    remainingPct,
    dailyRefillRate,
    secondsToFullUpperBound,
    secondsToNextRefillTick,
    secondsToFullExact,
    severity,
  };
}

function computePauseWindow(resumeSince: bigint, blockTimestamp: bigint): {
  remainingPauseSec: bigint;
  isInfinitePause: boolean;
} {
  if (resumeSince === MAX_UINT256) {
    return { remainingPauseSec: 0n, isInfinitePause: true };
  }
  return {
    remainingPauseSec: resumeSince > blockTimestamp ? resumeSince - blockTimestamp : 0n,
    isInfinitePause: false,
  };
}

async function tryReadPrevTimestampFromSlot(
  session: PinnedRpcSession,
  address: Address,
  slot: `0x${string}`,
  expected: { maxLimit: bigint; itemsPerFrame: bigint; frameDurationInSec: bigint; prevLimit: bigint },
): Promise<{ exactPrevTimestamp: bigint | null; storageSlotRead: boolean }> {
  try {
    const raw = await session.getStorageAt(address, slot);
    if (!raw || raw === "0x" || BigInt(raw) === 0n) {
      return { exactPrevTimestamp: null, storageSlotRead: false };
    }
    const decoded = decodePackedRateLimitSlot(raw);
    // Sanity guard: verify all 4 getter-exposed uint32 fields match before trusting prevTimestamp.
    if (
      decoded.maxLimit !== expected.maxLimit ||
      decoded.prevLimit !== expected.prevLimit ||
      decoded.frameDurationInSec !== expected.frameDurationInSec ||
      decoded.itemsPerFrame !== expected.itemsPerFrame ||
      decoded.prevTimestamp === 0n
    ) {
      return { exactPrevTimestamp: null, storageSlotRead: false };
    }
    return { exactPrevTimestamp: decoded.prevTimestamp, storageSlotRead: true };
  } catch {
    return { exactPrevTimestamp: null, storageSlotRead: false };
  }
}

export async function collectGateways(
  session: PinnedRpcSession,
): Promise<{ report: GatewaysReport; findings: Finding[] }> {
  const findings: Finding[] = [];

  const twgAddr = CONTRACTS.twg.address;
  const cgAddr = CONTRACTS.consolidationGateway.address;
  const topUpAddr = CONTRACTS.topUpGateway.address;
  const busAddr = CONTRACTS.consolidationBus.address;

  const [
    twgInfo,
    twgPaused,
    twgResume,
    twgSlot,
    cgInfo,
    cgPaused,
    cgResume,
    cgSlot,
    topUpPaused,
    topUpResume,
    slotsPerEpoch,
    lastTopUpTimestamp,
    maxValidatorsPerTopUp,
    minBlockDistance,
    isBlockDistancePassed,
    maxRootAgeSec,
    targetBalanceGwei,
    minTopUpGwei,
  ] = await Promise.all([
    session.readContract<readonly [bigint, bigint, bigint, bigint, bigint]>({
      address: twgAddr,
      abi: TRIGGERABLE_WITHDRAWALS_GATEWAY_ABI,
      functionName: "getExitRequestLimitFullInfo",
    }),
    session.readContract<boolean>({ address: twgAddr, abi: TRIGGERABLE_WITHDRAWALS_GATEWAY_ABI, functionName: "isPaused" }),
    session.readContract<bigint>({ address: twgAddr, abi: TRIGGERABLE_WITHDRAWALS_GATEWAY_ABI, functionName: "getResumeSinceTimestamp" }),
    session.readContract<`0x${string}`>({ address: twgAddr, abi: TRIGGERABLE_WITHDRAWALS_GATEWAY_ABI, functionName: "TWR_LIMIT_POSITION" }),
    session.readContract<readonly [bigint, bigint, bigint, bigint, bigint]>({
      address: cgAddr,
      abi: CONSOLIDATION_GATEWAY_ABI,
      functionName: "getConsolidationRequestLimitFullInfo",
    }),
    session.readContract<boolean>({ address: cgAddr, abi: CONSOLIDATION_GATEWAY_ABI, functionName: "isPaused" }),
    session.readContract<bigint>({ address: cgAddr, abi: CONSOLIDATION_GATEWAY_ABI, functionName: "getResumeSinceTimestamp" }),
    session.readContract<`0x${string}`>({ address: cgAddr, abi: CONSOLIDATION_GATEWAY_ABI, functionName: "CONSOLIDATION_LIMIT_POSITION" }),
    session.readContract<boolean>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "isPaused" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getResumeSinceTimestamp" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "SLOTS_PER_EPOCH" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getLastTopUpTimestamp" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getMaxValidatorsPerTopUp" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getMinBlockDistance" }),
    session.readContract<boolean>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "isBlockDistancePassed" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getMaxRootAge" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getTargetBalanceGwei" }),
    session.readContract<bigint>({ address: topUpAddr, abi: TOP_UP_GATEWAY_ABI, functionName: "getMinTopUpGwei" }),
  ]);

  const [twgSlotRes, cgSlotRes] = await Promise.all([
    tryReadPrevTimestampFromSlot(session, twgAddr, twgSlot, {
      maxLimit: twgInfo[0],
      itemsPerFrame: twgInfo[1],
      frameDurationInSec: twgInfo[2],
      prevLimit: twgInfo[3],
    }),
    tryReadPrevTimestampFromSlot(session, cgAddr, cgSlot, {
      maxLimit: cgInfo[0],
      itemsPerFrame: cgInfo[1],
      frameDurationInSec: cgInfo[2],
      prevLimit: cgInfo[3],
    }),
  ]);

  const twgPauseWin = computePauseWindow(twgResume, session.blockTimestamp);
  const twgCalc = computeRateLimitTelemetry({
    maxLimit: twgInfo[0],
    itemsPerFrame: twgInfo[1],
    frameDurationInSec: twgInfo[2],
    prevLimit: twgInfo[3],
    currentLimit: twgInfo[4],
    blockTimestamp: session.blockTimestamp,
    exactPrevTimestamp: twgSlotRes.exactPrevTimestamp,
    isPaused: twgPaused,
  });

  const twg: RateLimitedGatewayReport = {
    id: "twg",
    name: "TriggerableWithdrawalsGateway (TWG)",
    address: twgAddr,
    deployBlock: CONTRACTS.twg.deployBlock,
    isPaused: twgPaused,
    resumeSinceTimestamp: twgResume,
    remainingPauseSec: twgPauseWin.remainingPauseSec,
    isInfinitePause: twgPauseWin.isInfinitePause,
    maxLimit: twgInfo[0],
    itemsPerFrame: twgInfo[1],
    frameDurationInSec: twgInfo[2],
    prevLimit: twgInfo[3],
    currentLimit: twgInfo[4],
    exactPrevTimestamp: twgSlotRes.exactPrevTimestamp,
    storageSlotRead: twgSlotRes.storageSlotRead,
    ...twgCalc,
  };

  const cgPauseWin = computePauseWindow(cgResume, session.blockTimestamp);
  const cgCalc = computeRateLimitTelemetry({
    maxLimit: cgInfo[0],
    itemsPerFrame: cgInfo[1],
    frameDurationInSec: cgInfo[2],
    prevLimit: cgInfo[3],
    currentLimit: cgInfo[4],
    blockTimestamp: session.blockTimestamp,
    exactPrevTimestamp: cgSlotRes.exactPrevTimestamp,
    isPaused: cgPaused,
  });

  const consolidationGateway: RateLimitedGatewayReport = {
    id: "consolidation_gateway",
    name: "ConsolidationGateway",
    address: cgAddr,
    deployBlock: CONTRACTS.consolidationGateway.deployBlock,
    isPaused: cgPaused,
    resumeSinceTimestamp: cgResume,
    remainingPauseSec: cgPauseWin.remainingPauseSec,
    isInfinitePause: cgPauseWin.isInfinitePause,
    maxLimit: cgInfo[0],
    itemsPerFrame: cgInfo[1],
    frameDurationInSec: cgInfo[2],
    prevLimit: cgInfo[3],
    currentLimit: cgInfo[4],
    exactPrevTimestamp: cgSlotRes.exactPrevTimestamp,
    storageSlotRead: cgSlotRes.storageSlotRead,
    ...cgCalc,
  };

  const topUpPauseWin = computePauseWindow(topUpResume, session.blockTimestamp);
  const topUpGateway: TopUpGatewayReport = {
    address: topUpAddr,
    deployBlock: CONTRACTS.topUpGateway.deployBlock,
    isPaused: topUpPaused,
    resumeSinceTimestamp: topUpResume,
    remainingPauseSec: topUpPauseWin.remainingPauseSec,
    isInfinitePause: topUpPauseWin.isInfinitePause,
    slotsPerEpoch,
    lastTopUpTimestamp,
    lastTopUpTimestampIso: toIsoFromUnixSec(lastTopUpTimestamp),
    secondsSinceLastTopUp:
      session.blockTimestamp > lastTopUpTimestamp ? session.blockTimestamp - lastTopUpTimestamp : 0n,
    maxValidatorsPerTopUp,
    minBlockDistance,
    isBlockDistancePassed,
    maxRootAgeSec,
    targetBalanceGwei,
    targetBalanceEth: formatUnitsDecimal(targetBalanceGwei, 9, 2),
    minTopUpGwei,
    minTopUpEth: formatUnitsDecimal(minTopUpGwei, 9, 2),
    severity: topUpPaused ? "CRITICAL" : "OK",
  };

  let consolidationBus: ConsolidationBusReport | null = null;
  try {
    const [batchSize, maxGroupsInBatch, executionDelaySec, gatewayAddr] = await Promise.all([
      session.readContract<bigint>({ address: busAddr, abi: CONSOLIDATION_BUS_ABI, functionName: "batchSize" }),
      session.readContract<bigint>({ address: busAddr, abi: CONSOLIDATION_BUS_ABI, functionName: "maxGroupsInBatch" }),
      session.readContract<bigint>({ address: busAddr, abi: CONSOLIDATION_BUS_ABI, functionName: "executionDelay" }),
      session.readContract<Address>({ address: busAddr, abi: CONSOLIDATION_BUS_ABI, functionName: "getConsolidationGateway" }),
    ]);
    consolidationBus = {
      address: busAddr,
      deployBlock: CONTRACTS.consolidationBus.deployBlock,
      batchSize,
      maxGroupsInBatch,
      executionDelaySec,
      consolidationGateway: gatewayAddr,
      reachable: true,
    };
  } catch {
    consolidationBus = null;
  }

  for (const gw of [twg, consolidationGateway]) {
    if (gw.isPaused) {
      findings.push({
        id: `gw-${gw.id}-paused`,
        severity: "CRITICAL",
        module: "gateways",
        title: `${gw.name} is PAUSED`,
        detail: `${gw.address} reports isPaused() = true.`,
        target: gw.address,
      });
    } else if (!gw.unlimited && gw.severity !== "OK") {
      findings.push({
        id: `gw-${gw.id}-depleted`,
        severity: gw.severity,
        module: "gateways",
        title: `${gw.name} quota depleted (${gw.remainingPct.toFixed(1)}% left)`,
        detail: `${gw.currentLimit.toString()} / ${gw.maxLimit.toString()} requests remaining; refills ${gw.itemsPerFrame.toString()} / ${gw.frameDurationInSec.toString()}s (${Math.round(gw.dailyRefillRate).toLocaleString()}/day).`,
        target: gw.address,
      });
    }
  }

  if (topUpGateway.isPaused) {
    findings.push({
      id: "gw-topup-paused",
      severity: "CRITICAL",
      module: "gateways",
      title: "TopUpGateway is PAUSED",
      detail: `${topUpAddr} reports isPaused() = true.`,
      target: topUpAddr,
    });
  }

  return {
    report: { twg, consolidationGateway, topUpGateway, consolidationBus },
    findings,
  };
}
