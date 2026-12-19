import { isAddress, type Address, type Hex } from "viem";
import { DEFAULT_ROUTESCAN_URL } from "./config.js";
import { fetchJsonWithLimit, safeChecksum } from "./utils.js";

export interface RawExplorerLog {
  address: Address;
  topics: Hex[];
  data: Hex;
  blockNumber: number;
  transactionHash: Hex;
  logIndex: number;
  timeStamp: number | null;
}

export interface ExplorerLogsResult {
  logs: RawExplorerLog[];
  truncated: boolean;
  droppedRows: number;
}

interface ExplorerResponse {
  status?: unknown;
  message?: unknown;
  result?: unknown;
}

function isHexData(value: unknown): value is Hex {
  return typeof value === "string" && /^0x(?:[0-9a-fA-F]{2})*$/.test(value);
}

function isBytes32Hex(value: unknown): value is Hex {
  return typeof value === "string" && /^0x[0-9a-fA-F]{64}$/.test(value);
}

function parseExplorerNumber(value: unknown): number | null {
  if (typeof value === "number") {
    return Number.isSafeInteger(value) && value >= 0 ? value : null;
  }
  if (typeof value !== "string") return null;
  const s = value.trim();
  if (s === "" || s === "0x") return 0;
  if (/^0[xX][0-9a-fA-F]+$/.test(s)) {
    const n = Number.parseInt(s, 16);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  if (/^\d+$/.test(s)) {
    const n = Number.parseInt(s, 10);
    return Number.isSafeInteger(n) && n >= 0 ? n : null;
  }
  return null;
}

export async function fetchRoutescanLogs(params: {
  baseUrl?: string;
  address: Address;
  topic0: Hex;
  fromBlock: number;
  toBlock?: number | "latest";
  timeoutMs?: number;
  maxPages?: number;
}): Promise<RawExplorerLog[]> {
  const res = await fetchRoutescanLogsDetailed(params);
  if (res.truncated) {
    throw new Error(
      `Routescan log query truncated at ${res.logs.length} logs (maxPages=${params.maxPages ?? 5}) for ${params.address}.`,
    );
  }
  return res.logs;
}

export async function fetchRoutescanLogsDetailed(params: {
  baseUrl?: string;
  address: Address;
  topic0: Hex;
  fromBlock: number;
  toBlock?: number | "latest";
  timeoutMs?: number;
  maxPages?: number;
}): Promise<ExplorerLogsResult> {
  const baseUrl = params.baseUrl ?? DEFAULT_ROUTESCAN_URL;
  const expectedAddress = params.address.toLowerCase();
  const expectedTopic0 = params.topic0.toLowerCase();
  const maxPages = params.maxPages ?? 5;
  const pageSize = 1000;
  const toBlockStr = params.toBlock === undefined ? "latest" : String(params.toBlock);

  const seen = new Set<string>();
  const collected: RawExplorerLog[] = [];
  let truncated = false;
  let droppedRows = 0;

  for (let page = 1; page <= maxPages; page++) {
    const url = new URL(baseUrl);
    url.searchParams.set("module", "logs");
    url.searchParams.set("action", "getLogs");
    url.searchParams.set("fromBlock", String(params.fromBlock));
    url.searchParams.set("toBlock", toBlockStr);
    url.searchParams.set("address", params.address);
    url.searchParams.set("topic0", expectedTopic0);
    url.searchParams.set("page", String(page));
    url.searchParams.set("offset", String(pageSize));

    const payload = await fetchJsonWithLimit(url.toString(), {
      timeoutMs: params.timeoutMs ?? 12_000,
      maxBytes: 6 * 1024 * 1024,
    });

    if (typeof payload !== "object" || payload === null) {
      throw new Error("Routescan returned non-object response");
    }
    const resp = payload as ExplorerResponse;
    const status = String(resp.status ?? "");
    const message = String(resp.message ?? "");

    if (status === "0") {
      const resultText = typeof resp.result === "string" ? resp.result : "";
      if (
        message.toLowerCase().includes("no records") ||
        resultText.toLowerCase().includes("no records") ||
        (Array.isArray(resp.result) && resp.result.length === 0)
      ) {
        break;
      }
      const combined = [message, resultText].filter((s) => s.length > 0).join(" — ");
      throw new Error(`Routescan error: ${combined || "status 0"}`);
    }

    if (status !== "1" || !Array.isArray(resp.result)) {
      throw new Error(`Unexpected Routescan response shape (status=${status || "missing"})`);
    }

    for (const item of resp.result) {
      if (typeof item !== "object" || item === null) {
        droppedRows += 1;
        continue;
      }
      const rec = item as Record<string, unknown>;
      // Routescan omits "0x" and sends "" for events where all parameters are indexed (e.g. PauserSet).
      const normalizedData = rec.data === "" || rec.data === undefined ? "0x" : rec.data;
      if (
        typeof rec.address !== "string" ||
        !isAddress(rec.address) ||
        !isHexData(normalizedData) ||
        !isBytes32Hex(rec.transactionHash)
      ) {
        droppedRows += 1;
        continue;
      }
      // Enforce emitter address matches requested contract (defense against spoofed/buggy explorer rows).
      if (rec.address.toLowerCase() !== expectedAddress) {
        droppedRows += 1;
        continue;
      }
      if (!Array.isArray(rec.topics) || rec.topics.length === 0 || !rec.topics.every(isBytes32Hex)) {
        droppedRows += 1;
        continue;
      }
      const topics = rec.topics as Hex[];
      if (topics[0]?.toLowerCase() !== expectedTopic0) {
        droppedRows += 1;
        continue;
      }
      const blockNumber = parseExplorerNumber(rec.blockNumber);
      const logIndex = parseExplorerNumber(rec.logIndex);
      if (blockNumber === null || logIndex === null) {
        droppedRows += 1;
        continue;
      }
      const timeStamp = rec.timeStamp === undefined ? null : parseExplorerNumber(rec.timeStamp);
      const checksumAddress = safeChecksum(rec.address);
      const key = `${rec.transactionHash.toLowerCase()}:${logIndex}`;
      if (seen.has(key)) continue;
      seen.add(key);

      collected.push({
        address: checksumAddress,
        topics,
        data: normalizedData,
        blockNumber,
        transactionHash: rec.transactionHash,
        logIndex,
        timeStamp,
      });
    }

    if (resp.result.length < pageSize) break;
    if (page === maxPages) {
      truncated = true;
    }
  }

  collected.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  return { logs: collected, truncated, droppedRows };
}
