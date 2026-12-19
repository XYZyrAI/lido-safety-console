import { getAddress, isAddress, type Address } from "viem";
import { KNOWN_LABELS, ZERO_ADDRESS } from "./config.js";
import type { Severity } from "./types.js";

export const MAX_UINT256 = (1n << 256n) - 1n;

export function shortAddress(address: string): string {
  if (address.length < 12) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

export function safeChecksum(address: string): Address {
  if (!isAddress(address)) {
    throw new Error(`Invalid Ethereum address: ${address}`);
  }
  return getAddress(address);
}

export function labelForAddress(address: string, fallbackOverride?: string): string {
  const known = KNOWN_LABELS[address.toLowerCase()];
  if (known !== undefined) return known;
  if (fallbackOverride !== undefined) return fallbackOverride;
  return shortAddress(address);
}

export function formatUnitsDecimal(value: bigint, decimals: number, fractionDigits = 4): string {
  const negative = value < 0n;
  const abs = negative ? -value : value;
  const base = 10n ** BigInt(decimals);
  const whole = abs / base;
  const frac = abs % base;
  const fracStr = frac.toString().padStart(decimals, "0").slice(0, fractionDigits);
  const prefix = negative ? "-" : "";
  if (fractionDigits === 0) return `${prefix}${whole.toString()}`;
  return `${prefix}${whole.toString()}.${fracStr}`;
}

export function toIsoFromUnixSec(ts: bigint): string | null {
  if (ts <= 0n || ts > 253402300799n) return null;
  return new Date(Number(ts) * 1000).toISOString();
}

export function formatDuration(secondsInput: bigint | number): string {
  const totalSec = typeof secondsInput === "bigint"
    ? Number(secondsInput < 0n ? 0n : secondsInput > 10n ** 12n ? 10n ** 12n : secondsInput)
    : Math.max(0, Math.floor(secondsInput));
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  if (days > 0) return `${days}d ${hours}h`;
  if (hours > 0) return `${hours}h ${mins}m`;
  if (mins > 0) return `${mins}m ${secs}s`;
  return `${secs}s`;
}

export function maxSeverity(a: Severity, b: Severity): Severity {
  const rank: Record<Severity, number> = { OK: 0, WARN: 1, CRITICAL: 2 };
  return rank[a] >= rank[b] ? a : b;
}

export function severityToExitCode(severity: Severity): 0 | 1 | 2 {
  if (severity === "CRITICAL") return 2;
  if (severity === "WARN") return 1;
  return 0;
}

/**
 * Strips ANSI/OSC escape sequences and C0/C1 control characters so untrusted
 * RPC/explorer/JSON strings cannot spoof terminal logs or mask alerts.
 */
export function stripControlChars(input: string): string {
  return input
    // OSC sequences (ESC ] ... BEL or ST)
    .replace(/\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)/g, "")
    // CSI / ANSI escape sequences
    .replace(/\u001b\[[0-?]*[ -/]*[@-~]/g, "")
    // 8-bit CSI
    .replace(/\u009b[0-?]*[ -/]*[@-~]/g, "")
    // Remaining C0/C1 control chars (preserve \n and \t? strip all except space for single-line safety)
    .replace(/[\u0000-\u001f\u007f-\u009f]/g, "");
}

export function sanitizeDisplayText(input: unknown, maxLen = 400): string {
  return stripControlChars(String(input ?? "")).slice(0, maxLen);
}

/**
 * Strips query parameters, fragments, embedded credentials, tokens, and
 * ANSI/control characters from URLs/errors so logs never leak secrets or spoof lines.
 */
export function sanitizeErrorMessage(err: unknown): string {
  const raw = err instanceof Error ? err.message : String(err);
  return stripControlChars(raw)
    .replace(/(?:https?|wss?):\/\/[^\s"'<>]+/gi, (match) => {
      try {
        const u = new URL(match);
        u.username = "";
        u.password = "";
        u.search = u.search ? "?[redacted]" : "";
        u.hash = "";
        // Redact long hex/token-like path segments (e.g., provider API keys with digits)
        const parts = u.pathname.split("/").map((seg) =>
          seg.length >= 16 && /[0-9]/.test(seg) && /^[a-zA-Z0-9_-]+$/.test(seg) ? "[redacted]" : seg,
        );
        u.pathname = parts.join("/");
        return u.toString().replace(/%5Bredacted%5D/gi, "[redacted]");
      } catch {
        return "[url-redacted]";
      }
    })
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .slice(0, 400);
}

export function sanitizeUrlDisplay(rawUrl: string): string {
  return sanitizeErrorMessage(rawUrl);
}

export function isZeroAddress(addr: string): boolean {
  return addr.toLowerCase() === ZERO_ADDRESS.toLowerCase();
}

export function ceilDiv(a: number, b: number): number {
  if (b <= 0 || a <= 0) return 0;
  return Math.ceil(a / b);
}

/**
 * Bounded read-only HTTP GET returning parsed JSON, enforcing timeout & byte cap.
 */
export async function fetchJsonWithLimit(
  url: string,
  options: { timeoutMs?: number; maxBytes?: number } = {},
): Promise<unknown> {
  const timeoutMs = options.timeoutMs ?? 12_000;
  const maxBytes = options.maxBytes ?? 5 * 1024 * 1024;
  const parsed = new URL(url);
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Unsupported protocol: ${parsed.protocol}`);
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(parsed.toString(), {
      method: "GET",
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`HTTP ${res.status} from ${sanitizeUrlDisplay(url)}`);
    }
    const contentLengthHeader = res.headers.get("content-length");
    if (contentLengthHeader !== null) {
      const len = Number(contentLengthHeader);
      if (Number.isFinite(len) && len > maxBytes) {
        throw new Error(`Response exceeded maxBytes (${len} > ${maxBytes})`);
      }
    }
    const reader = res.body?.getReader();
    if (!reader) {
      const text = await res.text();
      if (Buffer.byteLength(text, "utf8") > maxBytes) {
        throw new Error(`Response exceeded maxBytes (${maxBytes})`);
      }
      return JSON.parse(text) as unknown;
    }
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (value) {
        total += value.byteLength;
        if (total > maxBytes) {
          await reader.cancel();
          throw new Error(`Response exceeded maxBytes (${total} > ${maxBytes})`);
        }
        chunks.push(value);
      }
    }
    const merged = Buffer.concat(chunks, total).toString("utf8");
    return JSON.parse(merged) as unknown;
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") {
      throw new Error(`Timeout after ${timeoutMs}ms calling ${sanitizeUrlDisplay(url)}`);
    }
    throw new Error(sanitizeErrorMessage(err));
  } finally {
    clearTimeout(timer);
  }
}

export function decodePackedRateLimitSlot(slotHex: `0x${string}`): {
  maxLimit: bigint;
  prevLimit: bigint;
  prevTimestamp: bigint;
  frameDurationInSec: bigint;
  itemsPerFrame: bigint;
} {
  const val = BigInt(slotHex);
  const mask32 = (1n << 32n) - 1n;
  return {
    maxLimit: val & mask32,
    prevLimit: (val >> 32n) & mask32,
    prevTimestamp: (val >> 64n) & mask32,
    frameDurationInSec: (val >> 96n) & mask32,
    itemsPerFrame: (val >> 128n) & mask32,
  };
}
