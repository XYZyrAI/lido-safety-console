import {
  DUAL_GOVERNANCE_ABI,
  EMERGENCY_PROTECTED_TIMELOCK_ABI,
  ORACLE_REF_SLOT_ABI,
  PAUSABLE_UNTIL_ABI,
  STETH_ABI,
  WITHDRAWAL_QUEUE_ABI,
  WSTETH_ABI,
} from "../abis.js";
import { CONTRACTS, DUAL_GOVERNANCE_STATES } from "../config.js";
import type { PinnedRpcSession } from "../rpc.js";
import type { Finding, ProtocolContextReport } from "../types.js";
import { formatUnitsDecimal } from "../utils.js";

export async function collectProtocolContext(
  session: PinnedRpcSession,
): Promise<{ report: ProtocolContextReport; findings: Finding[] }> {
  const findings: Finding[] = [];

  const [
    stEthTotalSupplyWei,
    stEthTotalShares,
    wstEthPerTokenWei,
    wqIsPaused,
    wqIsBunkerModeActive,
    wqLastRequestId,
    wqLastFinalizedRequestId,
    wqUnfinalizedStEthWei,
    accountingOracleLastRefSlot,
    veboLastRefSlot,
    veboIsPaused,
    dgPersisted,
    dgEffective,
    timelockEmergencyMode,
    timelockEnabled,
    timelockProposalsCount,
  ] = await Promise.all([
    session.readContract<bigint>({ address: CONTRACTS.stETH, abi: STETH_ABI, functionName: "totalSupply" }),
    session.readContract<bigint>({ address: CONTRACTS.stETH, abi: STETH_ABI, functionName: "getTotalShares" }),
    session.readContract<bigint>({ address: CONTRACTS.wstETH, abi: WSTETH_ABI, functionName: "stEthPerToken" }),
    session.readContract<boolean>({ address: CONTRACTS.withdrawalQueue, abi: WITHDRAWAL_QUEUE_ABI, functionName: "isPaused" }),
    session.readContract<boolean>({ address: CONTRACTS.withdrawalQueue, abi: WITHDRAWAL_QUEUE_ABI, functionName: "isBunkerModeActive" }),
    session.readContract<bigint>({ address: CONTRACTS.withdrawalQueue, abi: WITHDRAWAL_QUEUE_ABI, functionName: "getLastRequestId" }),
    session.readContract<bigint>({ address: CONTRACTS.withdrawalQueue, abi: WITHDRAWAL_QUEUE_ABI, functionName: "getLastFinalizedRequestId" }),
    session.readContract<bigint>({ address: CONTRACTS.withdrawalQueue, abi: WITHDRAWAL_QUEUE_ABI, functionName: "unfinalizedStETH" }),
    session.readContract<bigint>({ address: CONTRACTS.accountingOracle, abi: ORACLE_REF_SLOT_ABI, functionName: "getLastProcessingRefSlot" }),
    session.readContract<bigint>({ address: CONTRACTS.vebo, abi: ORACLE_REF_SLOT_ABI, functionName: "getLastProcessingRefSlot" }),
    session.readContract<boolean>({ address: CONTRACTS.vebo, abi: PAUSABLE_UNTIL_ABI, functionName: "isPaused" }),
    session.readContract<number>({ address: CONTRACTS.dualGovernance, abi: DUAL_GOVERNANCE_ABI, functionName: "getPersistedState" }),
    session.readContract<number>({ address: CONTRACTS.dualGovernance, abi: DUAL_GOVERNANCE_ABI, functionName: "getEffectiveState" }),
    session.readContract<boolean>({
      address: CONTRACTS.emergencyProtectedTimelock,
      abi: EMERGENCY_PROTECTED_TIMELOCK_ABI,
      functionName: "isEmergencyModeActive",
    }),
    session.readContract<boolean>({
      address: CONTRACTS.emergencyProtectedTimelock,
      abi: EMERGENCY_PROTECTED_TIMELOCK_ABI,
      functionName: "isEmergencyProtectionEnabled",
    }),
    session.readContract<bigint>({
      address: CONTRACTS.emergencyProtectedTimelock,
      abi: EMERGENCY_PROTECTED_TIMELOCK_ABI,
      functionName: "getProposalsCount",
    }),
  ]);

  const dualGovernancePersistedState = Number(dgPersisted);
  const dualGovernanceEffectiveState = Number(dgEffective);
  const dualGovernanceStateName =
    DUAL_GOVERNANCE_STATES[dualGovernanceEffectiveState] ?? `Unknown(${dualGovernanceEffectiveState})`;
  const oracleRefSlotsAligned = accountingOracleLastRefSlot === veboLastRefSlot;
  const wqUnfinalizedCount = wqLastRequestId >= wqLastFinalizedRequestId ? wqLastRequestId - wqLastFinalizedRequestId : 0n;

  if (wqIsPaused) {
    findings.push({
      id: "ctx-wq-paused",
      severity: "CRITICAL",
      module: "protocol_context",
      title: "WithdrawalQueueERC721 is PAUSED",
      detail: `${CONTRACTS.withdrawalQueue} reports isPaused() = true.`,
      target: CONTRACTS.withdrawalQueue,
    });
  }
  if (wqIsBunkerModeActive) {
    findings.push({
      id: "ctx-wq-bunker",
      severity: "CRITICAL",
      module: "protocol_context",
      title: "WithdrawalQueue is in BUNKER MODE",
      detail: "isBunkerModeActive() returned true; withdrawal finalization and consolidations may be gated.",
      target: CONTRACTS.withdrawalQueue,
    });
  }
  if (veboIsPaused) {
    findings.push({
      id: "ctx-vebo-paused",
      severity: "CRITICAL",
      module: "protocol_context",
      title: "ValidatorsExitBusOracle (VEBO) is PAUSED",
      detail: `${CONTRACTS.vebo} reports isPaused() = true.`,
      target: CONTRACTS.vebo,
    });
  }
  if (!oracleRefSlotsAligned) {
    findings.push({
      id: "ctx-oracle-slot-skew",
      severity: "WARN",
      module: "protocol_context",
      title: "AccountingOracle and VEBO ref slots differ",
      detail: `AccountingOracle slot=${accountingOracleLastRefSlot.toString()}, VEBO slot=${veboLastRefSlot.toString()}.`,
      target: CONTRACTS.accountingOracle,
    });
  }
  if (dualGovernanceEffectiveState !== 1) {
    findings.push({
      id: "ctx-dg-non-normal",
      severity: dualGovernanceEffectiveState === 5 ? "CRITICAL" : "WARN",
      module: "protocol_context",
      title: `DualGovernance is in ${dualGovernanceStateName}`,
      detail: `persisted=${dualGovernancePersistedState}, effective=${dualGovernanceEffectiveState}.`,
      target: CONTRACTS.dualGovernance,
    });
  }
  if (timelockEmergencyMode) {
    findings.push({
      id: "ctx-timelock-emergency",
      severity: "CRITICAL",
      module: "protocol_context",
      title: "EmergencyProtectedTimelock emergency mode ACTIVE",
      detail: `${CONTRACTS.emergencyProtectedTimelock} reports isEmergencyModeActive() = true.`,
      target: CONTRACTS.emergencyProtectedTimelock,
    });
  }

  return {
    report: {
      stEthTotalSupplyWei,
      stEthTotalSupplyEth: formatUnitsDecimal(stEthTotalSupplyWei, 18, 2),
      stEthTotalShares,
      wstEthPerTokenWei,
      wstEthStEthPerToken: formatUnitsDecimal(wstEthPerTokenWei, 18, 6),
      wqIsPaused,
      wqIsBunkerModeActive,
      wqLastRequestId,
      wqLastFinalizedRequestId,
      wqUnfinalizedCount,
      wqUnfinalizedStEthWei,
      wqUnfinalizedStEth: formatUnitsDecimal(wqUnfinalizedStEthWei, 18, 2),
      accountingOracleLastRefSlot,
      veboLastRefSlot,
      veboIsPaused,
      oracleRefSlotsAligned,
      dualGovernancePersistedState,
      dualGovernanceEffectiveState,
      dualGovernanceStateName,
      timelockEmergencyMode,
      timelockEnabled,
      timelockProposalsCount,
    },
    findings,
  };
}
