export type Severity = "OK" | "WARN" | "CRITICAL";

export type DataSource =
  | "onchain_live"
  | "routescan_logs"
  | "canonical_seed_fallback"
  | "offline_seed"
  | "beacon_live"
  | "spec_reference"
  | "override";

export interface Finding {
  id: string;
  severity: Severity;
  module: "rpc" | "circuit_breaker" | "delegation" | "sanity_checker" | "gateways" | "protocol_context" | "beacon";
  title: string;
  detail: string;
  target: string | null;
}

export interface BlockContext {
  chainId: number;
  rpcUrl: string;
  blockNumber: bigint;
  blockHash: string;
  blockTimestamp: bigint;
  pinnedAtBlock: boolean;
  blockSkewed: boolean;
  hashVerified: boolean;
  reorgDetected: boolean;
  pinWarning: string | null;
  checkedBlockHashAfter: string | null;
}

export interface CircuitBreakerPauserSummary {
  address: string;
  label: string;
  pausableCount: number;
  isPauserLive: boolean;
  heartbeatExpiry: bigint;
  heartbeatExpiryIso: string | null;
  remainingHeartbeatSec: bigint;
  remainingHeartbeatDays: number;
  severity: Severity;
}

export interface CircuitBreakerPausableEntry {
  address: string;
  label: string;
  pauser: string;
  pauserLabel: string;
  pauserLive: boolean;
  pauserCount: number;
  heartbeatExpiry: bigint;
  remainingHeartbeatSec: bigint;
  targetIsPaused: boolean | null;
  targetResumeSince: bigint | null;
  targetRemainingPauseSec: bigint | null;
  targetIsInfinitePause: boolean;
  canPauseNow: boolean | null;
  probeError: string | null;
  severity: Severity;
}

export interface CircuitBreakerEventCounts {
  pauserSet: number;
  pauserRevoked: number;
  heartbeatUpdated: number;
  pauseTriggered: number;
}

export interface CircuitBreakerInstanceReport {
  id: "lip34" | "lido_lend";
  name: string;
  address: string;
  deployBlock: number;
  admin: string;
  adminLabel: string;
  pauseDurationSec: bigint;
  heartbeatIntervalSec: bigint;
  minPauseDurationSec: bigint;
  maxPauseDurationSec: bigint;
  minHeartbeatIntervalSec: bigint;
  maxHeartbeatIntervalSec: bigint;
  pausableCount: number;
  pausers: CircuitBreakerPauserSummary[];
  pausables: CircuitBreakerPausableEntry[];
  eventCounts: CircuitBreakerEventCounts;
  eventSource: DataSource;
  eventWarning: string | null;
}

export interface DelegationInstanceReport {
  address: string;
  label: string;
  registryStatus: "canonical" | "unlisted_in_docs";
  deployBlock: number | null;
  owner: string;
  ownerLabel: string;
  currentDelegate: string;
  pendingDelegate: string;
  pendingActiveFrom: bigint;
  pendingCooldownRemainingSec: bigint;
  cooldownSec: bigint;
  isTerminated: boolean;
  delegateBalanceWei: bigint;
  delegateBalanceEth: string;
  lowGasWarning: boolean;
  severity: Severity;
}

export interface DelegationReport {
  factoryAddress: string;
  deployBlock: number;
  totalDiscovered: number;
  canonicalCount: number;
  unlistedCount: number;
  terminatedCount: number;
  pendingRotationCount: number;
  lowGasCount: number;
  source: DataSource;
  sourceWarning: string | null;
  instances: DelegationInstanceReport[];
}

export interface SanityLimitsList {
  exitedEthAmountPerDayLimit: bigint;
  appearedEthAmountPerDayLimit: bigint;
  annualBalanceIncreaseBPLimit: bigint;
  simulatedShareRateDeviationBPLimit: bigint;
  maxBalanceExitRequestedPerReportInEth: bigint;
  maxEffectiveBalanceWeightWCType01: bigint;
  maxEffectiveBalanceWeightWCType02: bigint;
  maxItemsPerExtraDataTransaction: bigint;
  maxNodeOperatorsPerExtraDataItem: bigint;
  requestTimestampMargin: bigint;
  maxPositiveTokenRebase: bigint;
  maxCLBalanceDecreaseBP: bigint;
  clBalanceOraclesErrorUpperBPLimit: bigint;
  consolidationEthAmountPerDayLimit: bigint;
  exitedValidatorEthAmountLimit: bigint;
  externalPendingBalanceCapEth: bigint;
}

export interface BeaconSpecConstants {
  configName: string;
  secondsPerSlot: number;
  slotsPerEpoch: number;
  epochsPerDay: number;
  churnLimitQuotient: number;
  minPerEpochChurnLimitElectraEth: number;
  maxPerEpochActivationExitChurnLimitEth: number;
  maxEffectiveBalanceElectraEth: number;
  minActivationBalanceEth: number;
  source: DataSource;
}

export interface BeaconQueueSnapshot {
  url: string;
  reachable: boolean;
  headSlot: number | null;
  finalizedSlot: number | null;
  syncDistance: number | null;
  isSyncing: boolean | null;
  elOffline: boolean | null;
  pendingDepositsCount: number | null;
  pendingPartialWithdrawalsCount: number | null;
  pendingConsolidationsCount: number | null;
  queueVersion: string | null;
  spec: BeaconSpecConstants;
  error: string | null;
}

export interface ChurnScenario {
  label: string;
  activeStakeEth: number;
  source: DataSource;
  totalBalanceChurnPerEpochEth: number;
  activationExitChurnPerDayEth: number;
  consolidationChurnPerDayEth: number;
  limitEthPerDay: number;
  naiveBreach: boolean;
  naiveHeadroomEthPerDay: number;
  aprSafetyCapEthPerDay: number;
  estimatedClRewardsEthPerDay: number;
  netAprSlackEthPerDay: number;
  adjustedBreach: boolean;
  adjustedHeadroomEthPerDay: number;
  revertedNextFrameLimitEthPerDay: number;
}

export interface SanityCheckerReport {
  address: string;
  deployBlock: number;
  limits: SanityLimitsList;
  reportDataCount: bigint;
  lastReportTimestamp: bigint;
  lastReportTimestampIso: string | null;
  lastVaultBalanceAfterTransferWei: bigint;
  isPostMigrationFirstReportDone: boolean;
  secondOpinionOracle: string;
  secondOpinionEnabled: boolean;
  lidoClBalanceProxyEth: number;
  naiveCrossoverActiveStakeEth: number;
  aprAdjustedCrossoverActiveStakeEth: number;
  exitedValidatorsDoubledLimitEthPerDay: number;
  vote208ProposedConsolidationLimitEthPerDay: number;
  vote208ExitedValidatorsDoubledLimitEthPerDay: number;
  consolidationGatewayDailyRefillEthAt32: number | null;
  activeScenario: ChurnScenario;
  referenceScenarios: ChurnScenario[];
  beaconSpecSource: DataSource;
}

export interface RateLimitedGatewayReport {
  id: "twg" | "consolidation_gateway";
  name: string;
  address: string;
  deployBlock: number;
  isPaused: boolean;
  resumeSinceTimestamp: bigint;
  remainingPauseSec: bigint;
  isInfinitePause: boolean;
  unlimited: boolean;
  maxLimit: bigint;
  itemsPerFrame: bigint;
  frameDurationInSec: bigint;
  prevLimit: bigint;
  currentLimit: bigint;
  remainingPct: number;
  dailyRefillRate: number;
  secondsToFullUpperBound: number;
  exactPrevTimestamp: bigint | null;
  secondsToNextRefillTick: number | null;
  secondsToFullExact: number | null;
  storageSlotRead: boolean;
  severity: Severity;
}

export interface TopUpGatewayReport {
  address: string;
  deployBlock: number;
  isPaused: boolean;
  resumeSinceTimestamp: bigint;
  remainingPauseSec: bigint;
  isInfinitePause: boolean;
  slotsPerEpoch: bigint;
  lastTopUpTimestamp: bigint;
  lastTopUpTimestampIso: string | null;
  secondsSinceLastTopUp: bigint;
  maxValidatorsPerTopUp: bigint;
  minBlockDistance: bigint;
  isBlockDistancePassed: boolean;
  maxRootAgeSec: bigint;
  targetBalanceGwei: bigint;
  targetBalanceEth: string;
  minTopUpGwei: bigint;
  minTopUpEth: string;
  severity: Severity;
}

export interface ConsolidationBusReport {
  address: string;
  deployBlock: number;
  batchSize: bigint;
  maxGroupsInBatch: bigint;
  executionDelaySec: bigint;
  consolidationGateway: string;
  reachable: boolean;
}

export interface GatewaysReport {
  twg: RateLimitedGatewayReport;
  consolidationGateway: RateLimitedGatewayReport;
  topUpGateway: TopUpGatewayReport;
  consolidationBus: ConsolidationBusReport | null;
}

export interface ProtocolContextReport {
  stEthTotalSupplyWei: bigint;
  stEthTotalSupplyEth: string;
  stEthTotalShares: bigint;
  wstEthPerTokenWei: bigint;
  wstEthStEthPerToken: string;
  wqIsPaused: boolean;
  wqIsBunkerModeActive: boolean;
  wqLastRequestId: bigint;
  wqLastFinalizedRequestId: bigint;
  wqUnfinalizedCount: bigint;
  wqUnfinalizedStEthWei: bigint;
  wqUnfinalizedStEth: string;
  accountingOracleLastRefSlot: bigint;
  veboLastRefSlot: bigint;
  veboIsPaused: boolean;
  oracleRefSlotsAligned: boolean;
  dualGovernancePersistedState: number;
  dualGovernanceEffectiveState: number;
  dualGovernanceStateName: string;
  timelockEmergencyMode: boolean;
  timelockEnabled: boolean;
  timelockProposalsCount: bigint;
}

export interface SafetySnapshot {
  schemaVersion: "1.0.0";
  toolVersion: string;
  generatedAtIso: string;
  durationMs: number;
  block: BlockContext;
  beacon: BeaconQueueSnapshot;
  circuitBreakers: CircuitBreakerInstanceReport[];
  delegation: DelegationReport;
  sanityChecker: SanityCheckerReport;
  gateways: GatewaysReport;
  protocolContext: ProtocolContextReport;
  findings: Finding[];
  summary: {
    overallSeverity: Severity;
    exitCode: 0 | 1 | 2;
    okCount: number;
    warnCount: number;
    criticalCount: number;
  };
}

export interface DriftItem {
  field: string;
  category: "circuit_breaker" | "delegation" | "sanity_checker" | "gateways" | "protocol_context";
  severity: Severity;
  baseline: string;
  current: string;
  summary: string;
}

export interface DriftReport {
  baselineGeneratedAt: string;
  currentGeneratedAt: string;
  baselineBlock: string;
  currentBlock: string;
  changed: boolean;
  overallSeverity: Severity;
  exitCode: 0 | 1 | 2;
  changes: DriftItem[];
}
