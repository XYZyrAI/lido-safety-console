import { parseAbi } from "viem";

// Exact human-readable ABIs sourced from CONTRACT_SPECS.md (verified against live bytecode/source).
export const CIRCUIT_BREAKER_ABI = parseAbi([
  "function ADMIN() view returns (address)",
  "function MIN_PAUSE_DURATION() view returns (uint256)",
  "function MAX_PAUSE_DURATION() view returns (uint256)",
  "function MIN_HEARTBEAT_INTERVAL() view returns (uint256)",
  "function MAX_HEARTBEAT_INTERVAL() view returns (uint256)",
  "function pauseDuration() view returns (uint256)",
  "function heartbeatInterval() view returns (uint256)",
  "function heartbeatExpiry(address pauser) view returns (uint256)",
  "function getPauser(address _pausable) view returns (address)",
  "function getPausables() view returns (address[])",
  "function getPausableCount(address _pauser) view returns (uint256)",
  "function isPauserLive(address _pauser) view returns (bool)",
  "event CircuitBreakerInitialized(address indexed admin, uint256 minPauseDuration, uint256 maxPauseDuration, uint256 minHeartbeatInterval, uint256 maxHeartbeatInterval)",
  "event PauseDurationUpdated(uint256 previousPauseDuration, uint256 newPauseDuration)",
  "event HeartbeatIntervalUpdated(uint256 previousHeartbeatInterval, uint256 newHeartbeatInterval)",
  "event HeartbeatUpdated(address indexed pauser, uint256 newHeartbeatExpiry)",
  "event PauseTriggered(address indexed pausable, address indexed pauser, uint256 pauseDuration)",
  "event PauserSet(address indexed pausable, address indexed previousPauser, address indexed newPauser)",
]);

export const PAUSABLE_UNTIL_ABI = parseAbi([
  "function isPaused() view returns (bool)",
  "function getResumeSinceTimestamp() view returns (uint256)",
  "function PAUSE_INFINITELY() view returns (uint256)",
  "event Paused(uint256 duration)",
  "event Resumed()",
]);

export const DELEGATION_FACTORY_ABI = parseAbi([
  "event DelegationContractDeployed(address indexed instance, address indexed owner, address indexed delegate, uint256 cooldown)",
]);

export const DELEGATION_CONTRACT_ABI = parseAbi([
  "function owner() view returns (address)",
  "function getDelegate() view returns (address)",
  "function getPendingDelegate() view returns (address delegate, uint256 activeFrom)",
  "function getCooldown() view returns (uint256)",
  "function isTerminated() view returns (bool)",
  "event InitialDelegateSet(address indexed newDelegate)",
  "event DelegateNominated(address indexed newDelegate, uint256 activeFrom)",
  "event DelegateRevoked(address indexed revokedDelegate)",
  "event Terminated()",
]);

export const ORACLE_REPORT_SANITY_CHECKER_ABI = parseAbi([
  "function getOracleReportLimits() view returns ((uint256 exitedEthAmountPerDayLimit, uint256 appearedEthAmountPerDayLimit, uint256 annualBalanceIncreaseBPLimit, uint256 simulatedShareRateDeviationBPLimit, uint256 maxBalanceExitRequestedPerReportInEth, uint256 maxEffectiveBalanceWeightWCType01, uint256 maxEffectiveBalanceWeightWCType02, uint256 maxItemsPerExtraDataTransaction, uint256 maxNodeOperatorsPerExtraDataItem, uint256 requestTimestampMargin, uint256 maxPositiveTokenRebase, uint256 maxCLBalanceDecreaseBP, uint256 clBalanceOraclesErrorUpperBPLimit, uint256 consolidationEthAmountPerDayLimit, uint256 exitedValidatorEthAmountLimit, uint256 externalPendingBalanceCapEth))",
  "function getLidoLocator() view returns (address)",
  "function getReportDataCount() view returns (uint256)",
  "function reportData(uint256 index) view returns (uint64 timestamp, uint128 clBalance, uint128 deposits, uint128 clWithdrawals)",
  "function secondOpinionOracle() view returns (address)",
  "function lastVaultBalanceAfterTransfer() view returns (uint256)",
  "function lastReportTimestamp() view returns (uint256)",
  "function isPostMigrationFirstReportDone() view returns (bool)",
]);

export const TRIGGERABLE_WITHDRAWALS_GATEWAY_ABI = parseAbi([
  "function VERSION() view returns (uint256)",
  "function TWR_LIMIT_POSITION() view returns (bytes32)",
  "function getExitRequestLimitFullInfo() view returns (uint256 maxExitRequestsLimit, uint256 exitsPerFrame, uint256 frameDurationInSec, uint256 prevExitRequestsLimit, uint256 currentExitRequestsLimit)",
  "function isPaused() view returns (bool)",
  "function getResumeSinceTimestamp() view returns (uint256)",
  "function PAUSE_INFINITELY() view returns (uint256)",
]);

export const CONSOLIDATION_GATEWAY_ABI = parseAbi([
  "function CONSOLIDATION_LIMIT_POSITION() view returns (bytes32)",
  "function getConsolidationRequestLimitFullInfo() view returns (uint256 maxConsolidationRequestsLimit, uint256 consolidationsPerFrame, uint256 frameDurationInSec, uint256 prevConsolidationRequestsLimit, uint256 currentConsolidationRequestsLimit)",
  "function isPaused() view returns (bool)",
  "function getResumeSinceTimestamp() view returns (uint256)",
  "function PAUSE_INFINITELY() view returns (uint256)",
]);

export const TOP_UP_GATEWAY_ABI = parseAbi([
  "function SLOTS_PER_EPOCH() view returns (uint256)",
  "function getLastTopUpTimestamp() view returns (uint256)",
  "function getMaxValidatorsPerTopUp() view returns (uint256)",
  "function getMinBlockDistance() view returns (uint256)",
  "function isBlockDistancePassed() view returns (bool)",
  "function getMaxRootAge() view returns (uint256)",
  "function getTargetBalanceGwei() view returns (uint256)",
  "function getMinTopUpGwei() view returns (uint256)",
  "function isPaused() view returns (bool)",
  "function getResumeSinceTimestamp() view returns (uint256)",
  "function PAUSE_INFINITELY() view returns (uint256)",
]);

export const CONSOLIDATION_BUS_ABI = parseAbi([
  "function batchSize() view returns (uint256)",
  "function maxGroupsInBatch() view returns (uint256)",
  "function executionDelay() view returns (uint256)",
  "function getConsolidationGateway() view returns (address)",
]);

export const STETH_ABI = parseAbi([
  "function totalSupply() view returns (uint256)",
  "function getTotalShares() view returns (uint256)",
]);

export const WSTETH_ABI = parseAbi([
  "function stEthPerToken() view returns (uint256)",
]);

export const WITHDRAWAL_QUEUE_ABI = parseAbi([
  "function isPaused() view returns (bool)",
  "function isBunkerModeActive() view returns (bool)",
  "function getLastRequestId() view returns (uint256)",
  "function getLastFinalizedRequestId() view returns (uint256)",
  "function unfinalizedStETH() view returns (uint256)",
]);

export const ORACLE_REF_SLOT_ABI = parseAbi([
  "function getLastProcessingRefSlot() view returns (uint256)",
]);

export const DUAL_GOVERNANCE_ABI = parseAbi([
  "function getPersistedState() view returns (uint8)",
  "function getEffectiveState() view returns (uint8)",
]);

export const EMERGENCY_PROTECTED_TIMELOCK_ABI = parseAbi([
  "function isEmergencyModeActive() view returns (bool)",
  "function isEmergencyProtectionEnabled() view returns (bool)",
  "function getProposalsCount() view returns (uint256)",
]);
