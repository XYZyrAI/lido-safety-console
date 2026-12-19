#!/usr/bin/env node
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { dirname, resolve } from "node:path";
import { TOOL_VERSION } from "./config.js";
import { diffSnapshots, runSafetyScan, type ScanOptions } from "./engine.js";
import { formatHtml, HTML_HTTP_CSP } from "./formatters/html.js";
import { deserializeSnapshot, formatJson } from "./formatters/json.js";
import { formatPrometheus } from "./formatters/prometheus.js";
import { formatTextDrift, formatTextSnapshot } from "./formatters/text.js";
import type { SafetySnapshot } from "./types.js";
import { sanitizeErrorMessage } from "./utils.js";

type OutputFormat = "text" | "json" | "prometheus" | "html";

interface ParsedArgs {
  command: string;
  flags: Map<string, string | true>;
}

function parseArgs(argv: readonly string[]): ParsedArgs {
  const command = argv[0] && !argv[0].startsWith("-") ? argv[0] : "help";
  const startIdx = command === "help" && argv[0]?.startsWith("-") ? 0 : 1;
  const flags = new Map<string, string | true>();

  for (let i = startIdx; i < argv.length; i++) {
    const token = argv[i];
    if (!token || !token.startsWith("--")) continue;
    const eqIdx = token.indexOf("=");
    if (eqIdx !== -1) {
      flags.set(token.slice(2, eqIdx), token.slice(eqIdx + 1));
    } else {
      const key = token.slice(2);
      const next = argv[i + 1];
      if (next !== undefined && !next.startsWith("--")) {
        flags.set(key, next);
        i += 1;
      } else {
        flags.set(key, true);
      }
    }
  }
  return { command, flags };
}

function getStringFlag(flags: Map<string, string | true>, name: string): string | undefined {
  const val = flags.get(name);
  if (val === undefined || val === true) return undefined;
  if (val.trim().length === 0) {
    throw new Error(`Flag --${name} must not be empty.`);
  }
  return val;
}

function getNumberFlag(flags: Map<string, string | true>, name: string): number | undefined {
  const raw = getStringFlag(flags, name);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) {
    throw new Error(`Invalid numeric value for --${name}: ${raw}`);
  }
  return n;
}

function buildScanOptions(flags: Map<string, string | true>): ScanOptions {
  const rpcUrl = getStringFlag(flags, "rpc");
  const beaconUrl = getStringFlag(flags, "beacon");
  const routescanUrl = getStringFlag(flags, "routescan");
  const noLogs = flags.get("no-logs") === true;
  const activeEthOverride = getNumberFlag(flags, "active-eth-override");
  const timeoutMs = getNumberFlag(flags, "timeout-ms");
  const offlineSeedPath = getStringFlag(flags, "offline-seed");

  let offlineSeedAddresses: string[] | undefined;
  if (offlineSeedPath) {
    const raw = JSON.parse(readFileSync(resolve(offlineSeedPath), "utf8")) as unknown;
    if (!Array.isArray(raw) || !raw.every((x) => typeof x === "string")) {
      throw new Error("--offline-seed file must be a JSON array of Ethereum addresses.");
    }
    offlineSeedAddresses = raw;
  }

  return {
    ...(rpcUrl ? { rpcUrl } : {}),
    ...(beaconUrl ? { beaconUrl } : {}),
    ...(routescanUrl ? { routescanUrl } : {}),
    ...(noLogs ? { noLogs: true } : {}),
    ...(offlineSeedAddresses ? { offlineSeedAddresses } : {}),
    ...(activeEthOverride !== undefined ? { activeEthOverride } : {}),
    ...(timeoutMs !== undefined ? { timeoutMs } : {}),
  };
}

function writeOutput(content: string, outPath: string | undefined): void {
  if (outPath) {
    const full = resolve(outPath);
    mkdirSync(dirname(full), { recursive: true });
    writeFileSync(full, content, "utf8");
  } else {
    process.stdout.write(content.endsWith("\n") ? content : `${content}\n`);
  }
}

function printHelp(): void {
  process.stdout.write(`lido-safety-console v${TOOL_VERSION} — Read-only, zero-key Lido v4.1.0 safety console

Usage:
  lido-safety-console scan [options]
  lido-safety-console serve [--port 8080] [--host 127.0.0.1] [--ttl 60] [scan options]
  lido-safety-console check-drift --baseline <file> [--current <file>] [--format text|json] [--out <path>] [--strict]

Scan Options:
  --format <text|json|prometheus|html>   Output format (default: text)
  --out <path>                           Write output to file instead of stdout
  --from-snapshot <path>                 Render format from a saved JSON snapshot (0 RPC calls)
  --strict                               Exit 0 (OK), 1 (WARN), or 2 (CRITICAL)
  --rpc <url>                            Override Ethereum Mainnet JSON-RPC URL (fails closed if chainId != 1)
  --beacon <url>                         Override Beacon API base URL
  --routescan <url>                      Override Etherscan-compatible getLogs API URL
  --no-logs                              Skip Routescan log discovery (uses canonical EDF seed)
  --offline-seed <path>                  JSON array of EDF instance addresses
  --active-eth-override <eth>            Override active Beacon stake (ETH) for churn simulation
  --timeout-ms <ms>                      Per-request HTTP timeout (default: 12000)

Serve Routes:
  GET /                  Self-contained HTML dashboard (strict SHA-256 CSP)
  GET /metrics           Prometheus 0.0.4 text gauges
  GET /api/snapshot.json Canonical JSON snapshot
  GET /healthz           Liveness JSON
`);
}

function renderSnapshot(snapshot: SafetySnapshot, format: OutputFormat): string {
  switch (format) {
    case "json":
      return formatJson(snapshot);
    case "prometheus":
      return formatPrometheus(snapshot);
    case "html":
      return formatHtml(snapshot);
    case "text":
    default:
      return formatTextSnapshot(snapshot);
  }
}

async function runServe(flags: Map<string, string | true>): Promise<void> {
  const port = getNumberFlag(flags, "port") ?? 8080;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`Invalid --port "${port}". Must be an integer between 1 and 65535.`);
  }
  const host = getStringFlag(flags, "host") ?? "127.0.0.1";
  if (host === "0.0.0.0" || host === "::") {
    process.stderr.write("Warning: binding unauthenticated read-only server to all interfaces. Place behind a reverse proxy or bind 127.0.0.1.\n");
  }
  const ttlSec = getNumberFlag(flags, "ttl") ?? 60;
  const failureBackoffMs = 30_000;
  const scanOpts = buildScanOptions(flags);

  let cachedSnapshot: SafetySnapshot | null = null;
  let cachedAtMs = 0;
  let lastFailureAtMs = 0;
  let lastFailureMessage = "";
  let inflight: Promise<SafetySnapshot> | null = null;

  const getSnapshot = async (): Promise<SafetySnapshot> => {
    const now = Date.now();
    if (cachedSnapshot && now - cachedAtMs < ttlSec * 1000) {
      return cachedSnapshot;
    }
    if (lastFailureAtMs > 0 && now - lastFailureAtMs < failureBackoffMs) {
      const waitSec = Math.ceil((failureBackoffMs - (now - lastFailureAtMs)) / 1000);
      throw new Error(`Upstream scan backoff active (${waitSec}s remaining): ${lastFailureMessage}`);
    }
    if (!inflight) {
      inflight = runSafetyScan(scanOpts)
        .then((snap) => {
          cachedSnapshot = snap;
          cachedAtMs = Date.now();
          lastFailureAtMs = 0;
          lastFailureMessage = "";
          return snap;
        })
        .catch((err) => {
          lastFailureAtMs = Date.now();
          lastFailureMessage = sanitizeErrorMessage(err);
          throw err;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  };

  const server = createServer((req, res) => {
    void (async () => {
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("X-Frame-Options", "DENY");
      res.setHeader("Referrer-Policy", "no-referrer");
      res.setHeader("Cache-Control", "no-store");

      if (req.method !== "GET" && req.method !== "HEAD") {
        res.statusCode = 405;
        res.end("Method Not Allowed\n");
        return;
      }

      const rawPath = (req.url ?? "/").split("?")[0] ?? "/";
      if (rawPath === "/healthz") {
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.statusCode = 200;
        if (req.method === "HEAD") {
          res.end();
          return;
        }
        res.end(
          JSON.stringify({
            ok: true,
            version: TOOL_VERSION,
            cachedBlock: cachedSnapshot ? cachedSnapshot.block.blockNumber.toString() : null,
            cacheAgeSec: cachedSnapshot ? Math.round((Date.now() - cachedAtMs) / 1000) : null,
            backoffActive: lastFailureAtMs > 0 && Date.now() - lastFailureAtMs < failureBackoffMs,
          }),
        );
        return;
      }

      if (rawPath !== "/" && rawPath !== "/metrics" && rawPath !== "/api/snapshot.json") {
        res.statusCode = 404;
        res.end("Not Found\n");
        return;
      }

      try {
        const snap = await getSnapshot();
        if (rawPath === "/") {
          res.setHeader("Content-Type", "text/html; charset=utf-8");
          res.setHeader("Content-Security-Policy", HTML_HTTP_CSP);
          res.statusCode = 200;
          res.end(req.method === "HEAD" ? undefined : formatHtml(snap));
        } else if (rawPath === "/metrics") {
          res.setHeader("Content-Type", "text/plain; version=0.0.4; charset=utf-8");
          res.statusCode = 200;
          res.end(req.method === "HEAD" ? undefined : formatPrometheus(snap));
        } else {
          res.setHeader("Content-Type", "application/json; charset=utf-8");
          res.statusCode = 200;
          res.end(req.method === "HEAD" ? undefined : formatJson(snap));
        }
      } catch (err) {
        res.statusCode = 502;
        res.setHeader("Content-Type", "application/json; charset=utf-8");
        res.end(req.method === "HEAD" ? undefined : JSON.stringify({ error: sanitizeErrorMessage(err) }));
      }
    })();
  });
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;

  const shutdown = (): void => {
    server.close(() => process.exit(0));
  };
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);

  await new Promise<void>((resolveListen, rejectListen) => {
    server.once("error", rejectListen);
    server.listen(port, host, () => resolveListen());
  });
  process.stdout.write(`lido-safety-console serving on http://${host}:${port} (ttl=${ttlSec}s, failureBackoff=30s, read-only)\n`);
}

async function main(): Promise<void> {
  const { command, flags } = parseArgs(process.argv.slice(2));

  if (command === "help" || flags.get("help") === true || command === "-h") {
    printHelp();
    return;
  }

  if (command === "scan") {
    const fmtRaw = (getStringFlag(flags, "format") ?? "text").toLowerCase();
    if (fmtRaw !== "text" && fmtRaw !== "json" && fmtRaw !== "prometheus" && fmtRaw !== "html") {
      throw new Error(`Unsupported --format "${fmtRaw}". Use text|json|prometheus|html.`);
    }
    const strict = flags.get("strict") === true;
    const outPath = getStringFlag(flags, "out");
    const fromSnapshotPath = getStringFlag(flags, "from-snapshot");
    const snapshot = fromSnapshotPath
      ? deserializeSnapshot(JSON.parse(readFileSync(resolve(fromSnapshotPath), "utf8")) as unknown)
      : await runSafetyScan(buildScanOptions(flags));
    writeOutput(renderSnapshot(snapshot, fmtRaw), outPath);
    if (strict) {
      process.exitCode = snapshot.summary.exitCode;
    }
    return;
  }

  if (command === "check-drift") {
    const baselinePath = getStringFlag(flags, "baseline");
    if (!baselinePath) {
      throw new Error("check-drift requires --baseline <path-to-snapshot.json>");
    }
    const baseline = JSON.parse(readFileSync(resolve(baselinePath), "utf8")) as unknown;
    const currentPath = getStringFlag(flags, "current");
    const current = currentPath
      ? (JSON.parse(readFileSync(resolve(currentPath), "utf8")) as unknown)
      : JSON.parse(formatJson(await runSafetyScan(buildScanOptions(flags)))) as unknown;

    const drift = diffSnapshots(baseline, current);
    const fmtRaw = (getStringFlag(flags, "format") ?? "text").toLowerCase();
    if (fmtRaw !== "text" && fmtRaw !== "json") {
      throw new Error(`Unsupported --format "${fmtRaw}" for check-drift. Use text|json.`);
    }
    writeOutput(fmtRaw === "json" ? formatJson(drift) : formatTextDrift(drift), getStringFlag(flags, "out"));
    if (flags.get("strict") === true) {
      process.exitCode = drift.exitCode;
    }
    return;
  }

  if (command === "serve") {
    await runServe(flags);
    return;
  }

  throw new Error(`Unknown command "${command}". Run with --help for usage.`);
}

main().catch((err) => {
  process.stderr.write(`Error: ${sanitizeErrorMessage(err)}\n`);
  process.exitCode = 1;
});
