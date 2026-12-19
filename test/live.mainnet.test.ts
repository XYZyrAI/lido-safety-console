import * as assert from "node:assert/strict";
import { test } from "node:test";
import { formatHtml, formatJson, formatPrometheus, runSafetyScan } from "../src/index.js";

test("ZERO-MOCK live Ethereum Mainnet integration scan", { timeout: 60_000 }, async () => {
  const snap = await runSafetyScan({ timeoutMs: 15_000 });

  // Single-block pinned mainnet consistency
  assert.equal(snap.block.chainId, 1);
  assert.ok(snap.block.blockNumber > 26_600_000n, `Unexpected block: ${snap.block.blockNumber}`);
  assert.equal(snap.block.reorgDetected, false, "Unexpected reorg detected during scan");
  assert.ok(snap.block.blockHash.startsWith("0x") && snap.block.blockHash.length === 66);

  // Both CircuitBreakers (LIP-34 + Lido Lend)
  assert.equal(snap.circuitBreakers.length, 2);
  const lip34 = snap.circuitBreakers.find((c) => c.id === "lip34");
  const lend = snap.circuitBreakers.find((c) => c.id === "lido_lend");
  assert.ok(lip34 !== undefined && lip34.pausableCount >= 24, `Expected >=24 LIP-34 pausables, got ${lip34?.pausableCount}`);
  assert.ok(lend !== undefined && lend.pausableCount >= 1, `Expected >=1 Lido Lend pausable, got ${lend?.pausableCount}`);
  if (!lip34 || !lend) throw new Error("Missing CircuitBreaker reports");
  assert.ok(lip34.pausers.length >= 3);
  assert.ok(lend.pausers.length >= 1);
  if (lip34.eventSource === "routescan_logs") {
    assert.ok(lip34.eventCounts.pauserSet >= 30, `Expected >=30 LIP-34 PauserSet events, got ${lip34.eventCounts.pauserSet}`);
  }
  if (lend.eventSource === "routescan_logs") {
    assert.ok(lend.eventCounts.pauserSet >= 1, `Expected >=1 Lido Lend PauserSet event, got ${lend.eventCounts.pauserSet}`);
  }

  // DelegationFactory (live Routescan expects >=19; canonical fallback >=16)
  assert.ok(
    snap.delegation.source === "routescan_logs"
      ? snap.delegation.totalDiscovered >= 19
      : snap.delegation.totalDiscovered >= 16,
    `Unexpected EDF count=${snap.delegation.totalDiscovered} (source=${snap.delegation.source})`,
  );

  // OracleReportSanityChecker v4.0.0 — all 16 LimitsList fields present and positive
  const limitVals = Object.values(snap.sanityChecker.limits);
  assert.equal(limitVals.length, 16);
  for (const v of limitVals) {
    assert.ok(v > 0n, "Expected all 16 LimitsList fields to be > 0");
  }
  assert.ok(snap.sanityChecker.reportDataCount > 0n);

  // Pectra Gateways
  assert.ok(snap.gateways.twg.maxLimit > 0n);
  assert.ok(snap.gateways.consolidationGateway.maxLimit > 0n);
  assert.ok(snap.gateways.topUpGateway.maxValidatorsPerTopUp > 0n);
  assert.ok(snap.gateways.topUpGateway.targetBalanceGwei > 0n);

  // Protocol Context
  assert.ok(snap.protocolContext.stEthTotalSupplyWei > 1_000_000n * 10n ** 18n);
  assert.ok(snap.protocolContext.wstEthPerTokenWei > 10n ** 18n);
  assert.ok(snap.protocolContext.accountingOracleLastRefSlot > 0n);
  assert.ok(snap.protocolContext.veboLastRefSlot > 0n);

  // Beacon API reached live
  assert.equal(snap.beacon.reachable, true, `Beacon unreachable: ${snap.beacon.error}`);
  assert.equal(snap.beacon.spec.source, "beacon_live");
  assert.equal(snap.beacon.spec.epochsPerDay, 225);

  // Output formatters all succeed on real snapshot
  const json = formatJson(snap);
  assert.ok(JSON.parse(json).schemaVersion === "1.0.0");

  const prom = formatPrometheus(snap);
  assert.ok(prom.includes("lido_safety_scan_block_number"));
  assert.ok(prom.includes("lido_safety_gateway_limit_remaining_percent"));
  assert.ok(!prom.includes("NaN") && !prom.includes("Infinity"));

  const html = formatHtml(snap);
  assert.ok(html.startsWith("<!DOCTYPE html>"));
  assert.ok(html.includes(snap.block.blockNumber.toString()));
});
