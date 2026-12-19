import { DEFAULT_BEACON_URL, DEFAULT_FULU_SPEC, MAINNET_CHAIN_ID } from "./config.js";
import type { BeaconQueueSnapshot, BeaconSpecConstants } from "./types.js";
import { fetchJsonWithLimit, sanitizeDisplayText, sanitizeErrorMessage, sanitizeUrlDisplay } from "./utils.js";

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === "object" && v !== null ? (v as Record<string, unknown>) : null;
}

function parsePositiveInt(v: unknown): number | null {
  if (typeof v === "number" && Number.isSafeInteger(v) && v >= 0) return v;
  if (typeof v === "string" && /^\d+$/.test(v.trim())) {
    const n = Number(v.trim());
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

function parseGweiToEth(v: unknown): number | null {
  if (typeof v !== "string" && typeof v !== "number") return null;
  const s = String(v).trim();
  if (!/^\d+$/.test(s)) return null;
  const n = Number(BigInt(s) / 1_000_000_000n);
  return Number.isFinite(n) && n > 0 ? n : null;
}

export function assertMainnetBeaconSpec(specData: Record<string, unknown>): void {
  const depositChainId = specData.DEPOSIT_CHAIN_ID;
  const depositNetworkId = specData.DEPOSIT_NETWORK_ID;
  const configName = typeof specData.CONFIG_NAME === "string" ? specData.CONFIG_NAME.trim().toLowerCase() : null;

  if (depositChainId !== undefined) {
    const parsedChain = parsePositiveInt(depositChainId);
    if (parsedChain !== MAINNET_CHAIN_ID) {
      throw new Error(`Beacon DEPOSIT_CHAIN_ID mismatch: expected ${MAINNET_CHAIN_ID}, got ${sanitizeDisplayText(depositChainId, 32)}. Failing closed.`);
    }
  }
  if (depositNetworkId !== undefined) {
    const parsedNet = parsePositiveInt(depositNetworkId);
    if (parsedNet !== MAINNET_CHAIN_ID) {
      throw new Error(`Beacon DEPOSIT_NETWORK_ID mismatch: expected ${MAINNET_CHAIN_ID}, got ${sanitizeDisplayText(depositNetworkId, 32)}. Failing closed.`);
    }
  }
  if (configName !== null && configName !== "mainnet") {
    throw new Error(`Beacon CONFIG_NAME mismatch: expected mainnet, got ${sanitizeDisplayText(configName, 32)}. Failing closed.`);
  }
}

export function parseBeaconSpec(payload: unknown): BeaconSpecConstants {
  const root = asRecord(payload);
  const data = asRecord(root?.data);
  if (!data) throw new Error("Beacon /config/spec missing data object");
  assertMainnetBeaconSpec(data);

  const secondsPerSlot = parsePositiveInt(data.SECONDS_PER_SLOT);
  const slotsPerEpoch = parsePositiveInt(data.SLOTS_PER_EPOCH);
  const churnLimitQuotient = parsePositiveInt(data.CHURN_LIMIT_QUOTIENT);
  const minChurnEth = parseGweiToEth(data.MIN_PER_EPOCH_CHURN_LIMIT_ELECTRA);
  const maxActExitEth = parseGweiToEth(data.MAX_PER_EPOCH_ACTIVATION_EXIT_CHURN_LIMIT);
  const maxEffBalEth = parseGweiToEth(data.MAX_EFFECTIVE_BALANCE_ELECTRA);
  const minActBalEth = parseGweiToEth(data.MIN_ACTIVATION_BALANCE);

  if (
    secondsPerSlot === null ||
    secondsPerSlot === 0 ||
    slotsPerEpoch === null ||
    slotsPerEpoch === 0 ||
    churnLimitQuotient === null ||
    churnLimitQuotient === 0 ||
    minChurnEth === null ||
    maxActExitEth === null ||
    maxEffBalEth === null ||
    minActBalEth === null
  ) {
    throw new Error("Beacon /config/spec missing required Electra/Fulu constants");
  }

  const epochsPerDay = Math.floor(86400 / (secondsPerSlot * slotsPerEpoch));
  if (epochsPerDay <= 0) {
    throw new Error("Beacon /config/spec produced invalid epochsPerDay <= 0");
  }

  return {
    configName: typeof data.CONFIG_NAME === "string" ? sanitizeDisplayText(data.CONFIG_NAME, 64) : "mainnet",
    secondsPerSlot,
    slotsPerEpoch,
    epochsPerDay,
    churnLimitQuotient,
    minPerEpochChurnLimitElectraEth: minChurnEth,
    maxPerEpochActivationExitChurnLimitEth: maxActExitEth,
    maxEffectiveBalanceElectraEth: maxEffBalEth,
    minActivationBalanceEth: minActBalEth,
    source: "beacon_live",
  };
}

function extractQueueCount(payload: unknown): { count: number; version: string | null } {
  const root = asRecord(payload);
  const data = root?.data;
  if (!Array.isArray(data)) throw new Error("Beacon queue payload missing data array");
  const version = typeof root?.version === "string" ? sanitizeDisplayText(root.version, 32) : null;
  return { count: data.length, version };
}

function joinBeaconUrl(baseUrl: string, path: string): string {
  return `${baseUrl.replace(/\/+$/, "")}${path}`;
}

export async function fetchBeaconSnapshot(options: {
  beaconUrl?: string;
  timeoutMs?: number;
}): Promise<BeaconQueueSnapshot> {
  const baseUrl = options.beaconUrl ?? DEFAULT_BEACON_URL;
  const safeUrl = sanitizeUrlDisplay(baseUrl);
  const timeoutMs = options.timeoutMs ?? 12_000;

  try {
    const [headRes, finRes, syncRes, specRes] = await Promise.all([
      fetchJsonWithLimit(joinBeaconUrl(baseUrl, "/eth/v1/beacon/headers/head"), { timeoutMs, maxBytes: 512 * 1024 }),
      fetchJsonWithLimit(joinBeaconUrl(baseUrl, "/eth/v1/beacon/headers/finalized"), { timeoutMs, maxBytes: 512 * 1024 }),
      fetchJsonWithLimit(joinBeaconUrl(baseUrl, "/eth/v1/node/syncing"), { timeoutMs, maxBytes: 256 * 1024 }),
      fetchJsonWithLimit(joinBeaconUrl(baseUrl, "/eth/v1/config/spec"), { timeoutMs, maxBytes: 512 * 1024 }),
    ]);

    const headSlot = parsePositiveInt(asRecord(asRecord(asRecord(headRes)?.data)?.header)?.message
      ? asRecord(asRecord(asRecord(asRecord(headRes)?.data)?.header)?.message)?.slot
      : null);
    const finalizedSlot = parsePositiveInt(asRecord(asRecord(asRecord(finRes)?.data)?.header)?.message
      ? asRecord(asRecord(asRecord(asRecord(finRes)?.data)?.header)?.message)?.slot
      : null);
    const syncData = asRecord(asRecord(syncRes)?.data);
    const syncDistance = parsePositiveInt(syncData?.sync_distance);
    const isSyncing = typeof syncData?.is_syncing === "boolean" ? syncData.is_syncing : null;
    const elOffline = typeof syncData?.el_offline === "boolean" ? syncData.el_offline : null;
    const spec = parseBeaconSpec(specRes);

    // Pending Pectra/Fulu queues are fetched sequentially with a bounded cap so peak memory stays modest.
    const queueErrors: string[] = [];
    let pendingDepositsCount: number | null = null;
    let pendingPartialWithdrawalsCount: number | null = null;
    let pendingConsolidationsCount: number | null = null;
    let queueVersion: string | null = null;

    if (headSlot === null || finalizedSlot === null) {
      queueErrors.push("head/finalized slot missing or malformed");
    }

    const fetchOneQueue = async (
      name: string,
      path: string,
    ): Promise<number | null> => {
      try {
        const raw = await fetchJsonWithLimit(joinBeaconUrl(baseUrl, path), {
          timeoutMs,
          maxBytes: 12 * 1024 * 1024,
        });
        const q = extractQueueCount(raw);
        queueVersion = queueVersion ?? q.version;
        return q.count;
      } catch (err) {
        queueErrors.push(`${name}: ${sanitizeErrorMessage(err)}`);
        return null;
      }
    };

    pendingDepositsCount = await fetchOneQueue("pending_deposits", "/eth/v1/beacon/states/head/pending_deposits");
    pendingPartialWithdrawalsCount = await fetchOneQueue(
      "pending_partial_withdrawals",
      "/eth/v1/beacon/states/head/pending_partial_withdrawals",
    );
    pendingConsolidationsCount = await fetchOneQueue(
      "pending_consolidations",
      "/eth/v1/beacon/states/head/pending_consolidations",
    );

    return {
      url: safeUrl,
      reachable: true,
      headSlot,
      finalizedSlot,
      syncDistance,
      isSyncing,
      elOffline,
      pendingDepositsCount,
      pendingPartialWithdrawalsCount,
      pendingConsolidationsCount,
      queueVersion,
      spec,
      error: queueErrors.length > 0 ? queueErrors.join("; ") : null,
    };
  } catch (err) {
    return {
      url: safeUrl,
      reachable: false,
      headSlot: null,
      finalizedSlot: null,
      syncDistance: null,
      isSyncing: null,
      elOffline: null,
      pendingDepositsCount: null,
      pendingPartialWithdrawalsCount: null,
      pendingConsolidationsCount: null,
      queueVersion: null,
      spec: { ...DEFAULT_FULU_SPEC },
      error: sanitizeErrorMessage(err),
    };
  }
}
