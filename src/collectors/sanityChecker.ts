import type { Address } from "viem";
import { ORACLE_REPORT_SANITY_CHECKER_ABI, STETH_ABI } from "../abis.js";
import { CONTRACTS, THRESHOLDS } from "../config.js";
import type { PinnedRpcSession } from "../rpc.js";
import type {
  BeaconSpecConstants,
  ChurnScenario,
  DataSource,
  Finding,
  SanityCheckerReport,
  SanityLimitsList,
} from "../types.js";
import { ceilDiv, isZeroAddress, toIsoFromUnixSec } from "../utils.js";

export function computeNaiveCrossoverActiveStakeEth(limitEthPerDay: number, spec: BeaconSpecConstants): number {
  const neededConsolidationPerEpoch = ceilDiv(limitEthPerDay, spec.epochsPerDay);
  return (neededConsolidationPerEpoch + spec.maxPerEpochActivationExitChurnLimitEth) * spec.churnLimitQuotient;
}

export function computeAprAdjustedCrossoverActiveStakeEth(params: {
  limitEthPerDay: number;
  lidoClBalanceProxyEth: number;
  annualBalanceIncreaseBP: number;
  estimatedClRewardsEthPerDay: number;
  spec: BeaconSpecConstants;
}): number {
  const aprSafetyCapEthPerDay = (params.lidoClBalanceProxyEth * params.annualBalanceIncreaseBP) / (365 * 10_000);
  const netSlack = Math.max(0, aprSafetyCapEthPerDay - params.estimatedClRewardsEthPerDay);
  return computeNaiveCrossoverActiveStakeEth(params.limitEthPerDay + netSlack, params.spec);
}

export function computeExitedValidatorsDoubledLimitEthPerDay(
  exitedEthAmountPerDayLimit: bigint,
  consolidationEthAmountPerDayLimit: bigint,
): number {
  // Exact OracleReportSanityChecker.checkExitedValidatorsCount formula (lines 780-799): * 2 factor
  return (Number(exitedEthAmountPerDayLimit) + Number(consolidationEthAmountPerDayLimit)) * 2;
}

export function computeChurnScenario(params: {
  label: string;
  activeStakeEth: number;
  source: DataSource;
  limitEthPerDay: number;
  lidoClBalanceProxyEth: number;
  annualBalanceIncreaseBP: number;
  estimatedClRewardsEthPerDay: number;
  spec: BeaconSpecConstants;
}): ChurnScenario {
  const totalBalanceChurnPerEpochEth = Math.max(
    params.spec.minPerEpochChurnLimitElectraEth,
    Math.floor(params.activeStakeEth / params.spec.churnLimitQuotient),
  );
  const activationExitChurnPerEpochEth = Math.min(
    params.spec.maxPerEpochActivationExitChurnLimitEth,
    totalBalanceChurnPerEpochEth,
  );
  const activationExitChurnPerDayEth = activationExitChurnPerEpochEth * params.spec.epochsPerDay;
  const consolidationChurnPerEpochEth = Math.max(0, totalBalanceChurnPerEpochEth - activationExitChurnPerEpochEth);
  const consolidationChurnPerDayEth = consolidationChurnPerEpochEth * params.spec.epochsPerDay;

  const naiveHeadroomEthPerDay = params.limitEthPerDay - consolidationChurnPerDayEth;
  const naiveBreach = consolidationChurnPerDayEth > params.limitEthPerDay;

  // Zealynx nuance (t/12260#2): 10% annualBalanceIncreaseBPLimit adds APR slack on Lido CL balance
  const aprSafetyCapEthPerDay = (params.lidoClBalanceProxyEth * params.annualBalanceIncreaseBP) / (365 * 10_000);
  const netAprSlackEthPerDay = Math.max(0, aprSafetyCapEthPerDay - params.estimatedClRewardsEthPerDay);
  const adjustedHeadroomEthPerDay = params.limitEthPerDay + netAprSlackEthPerDay - consolidationChurnPerDayEth;
  const adjustedBreach = consolidationChurnPerDayEth > params.limitEthPerDay + netAprSlackEthPerDay;

  return {
    label: params.label,
    activeStakeEth: params.activeStakeEth,
    source: params.source,
    totalBalanceChurnPerEpochEth,
    activationExitChurnPerDayEth,
    consolidationChurnPerDayEth,
    limitEthPerDay: params.limitEthPerDay,
    naiveBreach,
    naiveHeadroomEthPerDay,
    aprSafetyCapEthPerDay,
    estimatedClRewardsEthPerDay: params.estimatedClRewardsEthPerDay,
    netAprSlackEthPerDay,
    adjustedBreach,
    adjustedHeadroomEthPerDay,
    revertedNextFrameLimitEthPerDay: params.limitEthPerDay * 2,
  };
}

export async function collectSanityChecker(
  session: PinnedRpcSession,
  options: {
    beaconSpec: BeaconSpecConstants;
    activeEthOverride?: number;
    consolidationGatewayDailyRefillEthAt32: number | null;
  },
): Promise<{ report: SanityCheckerReport; findings: Finding[] }> {
  const addr = CONTRACTS.oracleReportSanityChecker.address;
  const findings: Finding[] = [];

  const [
    rawLimits,
    reportDataCount,
    lastReportTimestamp,
    lastVaultBalanceAfterTransferWei,
    isPostMigrationFirstReportDone,
    secondOpinionOracle,
    stEthTotalSupplyWei,
  ] = await Promise.all([
    session.readContract<SanityLimitsList>({
      address: addr,
      abi: ORACLE_REPORT_SANITY_CHECKER_ABI,
      functionName: "getOracleReportLimits",
    }),
    session.readContract<bigint>({
      address: addr,
      abi: ORACLE_REPORT_SANITY_CHECKER_ABI,
      functionName: "getReportDataCount",
    }),
    session.readContract<bigint>({
      address: addr,
      abi: ORACLE_REPORT_SANITY_CHECKER_ABI,
      functionName: "lastReportTimestamp",
    }),
    session.readContract<bigint>({
      address: addr,
      abi: ORACLE_REPORT_SANITY_CHECKER_ABI,
      functionName: "lastVaultBalanceAfterTransfer",
    }),
    session.readContract<boolean>({
      address: addr,
      abi: ORACLE_REPORT_SANITY_CHECKER_ABI,
      functionName: "isPostMigrationFirstReportDone",
    }),
    session.readContract<Address>({
      address: addr,
      abi: ORACLE_REPORT_SANITY_CHECKER_ABI,
      functionName: "secondOpinionOracle",
    }),
    session.readContract<bigint>({
      address: CONTRACTS.stETH,
      abi: STETH_ABI,
      functionName: "totalSupply",
    }),
  ]);

  // Normalize exact 16-field LimitsList
  const limits: SanityLimitsList = {
    exitedEthAmountPerDayLimit: rawLimits.exitedEthAmountPerDayLimit,
    appearedEthAmountPerDayLimit: rawLimits.appearedEthAmountPerDayLimit,
    annualBalanceIncreaseBPLimit: rawLimits.annualBalanceIncreaseBPLimit,
    simulatedShareRateDeviationBPLimit: rawLimits.simulatedShareRateDeviationBPLimit,
    maxBalanceExitRequestedPerReportInEth: rawLimits.maxBalanceExitRequestedPerReportInEth,
    maxEffectiveBalanceWeightWCType01: rawLimits.maxEffectiveBalanceWeightWCType01,
    maxEffectiveBalanceWeightWCType02: rawLimits.maxEffectiveBalanceWeightWCType02,
    maxItemsPerExtraDataTransaction: rawLimits.maxItemsPerExtraDataTransaction,
    maxNodeOperatorsPerExtraDataItem: rawLimits.maxNodeOperatorsPerExtraDataItem,
    requestTimestampMargin: rawLimits.requestTimestampMargin,
    maxPositiveTokenRebase: rawLimits.maxPositiveTokenRebase,
    maxCLBalanceDecreaseBP: rawLimits.maxCLBalanceDecreaseBP,
    clBalanceOraclesErrorUpperBPLimit: rawLimits.clBalanceOraclesErrorUpperBPLimit,
    consolidationEthAmountPerDayLimit: rawLimits.consolidationEthAmountPerDayLimit,
    exitedValidatorEthAmountLimit: rawLimits.exitedValidatorEthAmountLimit,
    externalPendingBalanceCapEth: rawLimits.externalPendingBalanceCapEth,
  };

  const limitEthPerDay = Number(limits.consolidationEthAmountPerDayLimit);
  const annualBP = Number(limits.annualBalanceIncreaseBPLimit);
  const lidoClBalanceProxyEth = Number(stEthTotalSupplyWei / 1_000_000_000_000_000n) / 1000;
  const spec = options.beaconSpec;

  const activeStakeEth = options.activeEthOverride ?? THRESHOLDS.defaultReferenceActiveStakeEth;
  const activeSource: DataSource = options.activeEthOverride !== undefined ? "override" : "spec_reference";
  const activeLabel =
    options.activeEthOverride !== undefined
      ? `Override (${(activeStakeEth / 1e6).toFixed(2)}M ETH)`
      : `t/12260 Dec 4 ref (${(activeStakeEth / 1e6).toFixed(2)}M ETH)`;

  const activeScenario = computeChurnScenario({
    label: activeLabel,
    activeStakeEth,
    source: activeSource,
    limitEthPerDay,
    lidoClBalanceProxyEth,
    annualBalanceIncreaseBP: annualBP,
    estimatedClRewardsEthPerDay: THRESHOLDS.estimatedClRewardsEthPerDay,
    spec,
  });

  const referenceScenarios = THRESHOLDS.referenceActiveStakesEth.map((stake) =>
    computeChurnScenario({
      label: `${(stake / 1e6).toFixed(2)}M ETH`,
      activeStakeEth: stake,
      source: "spec_reference",
      limitEthPerDay,
      lidoClBalanceProxyEth,
      annualBalanceIncreaseBP: annualBP,
      estimatedClRewardsEthPerDay: THRESHOLDS.estimatedClRewardsEthPerDay,
      spec,
    }),
  );

  const naiveCrossoverActiveStakeEth = computeNaiveCrossoverActiveStakeEth(limitEthPerDay, spec);
  const aprAdjustedCrossoverActiveStakeEth = computeAprAdjustedCrossoverActiveStakeEth({
    limitEthPerDay,
    lidoClBalanceProxyEth,
    annualBalanceIncreaseBP: annualBP,
    estimatedClRewardsEthPerDay: THRESHOLDS.estimatedClRewardsEthPerDay,
    spec,
  });

  const exitedValidatorsDoubledLimitEthPerDay = computeExitedValidatorsDoubledLimitEthPerDay(
    limits.exitedEthAmountPerDayLimit,
    limits.consolidationEthAmountPerDayLimit,
  );
  const vote208ExitedValidatorsDoubledLimitEthPerDay = computeExitedValidatorsDoubledLimitEthPerDay(
    limits.exitedEthAmountPerDayLimit,
    BigInt(THRESHOLDS.vote208ProposedConsolidationLimitEthPerDay),
  );

  const secondOpinionEnabled = !isZeroAddress(secondOpinionOracle);

  if (!secondOpinionEnabled) {
    findings.push({
      id: "orsc-second-opinion-disabled",
      severity: "WARN",
      module: "sanity_checker",
      title: "secondOpinionOracle is disabled (0x0)",
      detail: `Negative CL balance decreases exceeding ${(Number(limits.maxCLBalanceDecreaseBP) / 100).toFixed(2)}% over the 36d window will revert IncorrectCLBalanceDecrease with no second-opinion override.`,
      target: addr,
    });
  }

  if (activeScenario.adjustedBreach) {
    findings.push({
      id: "orsc-consolidation-churn-adjusted-breach",
      severity: "CRITICAL",
      module: "sanity_checker",
      title: `Consolidation churn breaches limit even after APR slack (${activeScenario.label})`,
      detail: `Network churn ${activeScenario.consolidationChurnPerDayEth.toLocaleString()} ETH/day exceeds limit ${limitEthPerDay.toLocaleString()} + ~${Math.round(activeScenario.netAprSlackEthPerDay).toLocaleString()} ETH/day net APR slack.`,
      target: addr,
    });
  } else if (activeScenario.naiveBreach) {
    findings.push({
      id: "orsc-consolidation-churn-naive-breach",
      severity: "WARN",
      module: "sanity_checker",
      title: `Consolidation churn exceeds naive limit, absorbed by APR slack (${activeScenario.label})`,
      detail: `At ${activeScenario.label}, network churn is ${activeScenario.consolidationChurnPerDayEth.toLocaleString()} ETH/day vs live limit ${limitEthPerDay.toLocaleString()} ETH/day (naive ${activeScenario.naiveHeadroomEthPerDay.toLocaleString()} ETH/day), while ~${Math.round(activeScenario.netAprSlackEthPerDay).toLocaleString()} ETH/day net APR safety-cap slack leaves ${Math.round(activeScenario.adjustedHeadroomEthPerDay).toLocaleString()} ETH/day effective headroom (Vote #208 target: ${THRESHOLDS.vote208ProposedConsolidationLimitEthPerDay.toLocaleString()} ETH/day).`,
      target: addr,
    });
  }

  return {
    report: {
      address: addr,
      deployBlock: CONTRACTS.oracleReportSanityChecker.deployBlock,
      limits,
      reportDataCount,
      lastReportTimestamp,
      lastReportTimestampIso: toIsoFromUnixSec(lastReportTimestamp),
      lastVaultBalanceAfterTransferWei,
      isPostMigrationFirstReportDone,
      secondOpinionOracle,
      secondOpinionEnabled,
      lidoClBalanceProxyEth,
      naiveCrossoverActiveStakeEth,
      aprAdjustedCrossoverActiveStakeEth,
      exitedValidatorsDoubledLimitEthPerDay,
      vote208ProposedConsolidationLimitEthPerDay: THRESHOLDS.vote208ProposedConsolidationLimitEthPerDay,
      vote208ExitedValidatorsDoubledLimitEthPerDay,
      consolidationGatewayDailyRefillEthAt32: options.consolidationGatewayDailyRefillEthAt32,
      activeScenario,
      referenceScenarios,
      beaconSpecSource: spec.source,
    },
    findings,
  };
}
