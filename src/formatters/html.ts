import { createHash } from "node:crypto";
import type { SafetySnapshot, Severity } from "../types.js";
import { formatDuration, shortAddress } from "../utils.js";
import { formatJson } from "./json.js";

function sha256B64(content: string): string {
  return createHash("sha256").update(content, "utf8").digest("base64");
}

const INLINE_STYLE = `
  :root {
    --bg: #070d19;
    --panel: #0f172a;
    --panel-2: #131f37;
    --border: #1e2d4a;
    --text: #e2e8f0;
    --muted: #8fa3c4;
    --accent: #00a3ff;
    --ok: #10b981;
    --warn: #f59e0b;
    --crit: #ef4444;
  }
  * { box-sizing: border-box; }
  body { margin: 0; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; background: radial-gradient(circle at top right, #10203f 0%, var(--bg) 45%); color: var(--text); line-height: 1.45; }
  .wrap { max-width: 1280px; margin: 0 auto; padding: 24px 20px 60px; }
  header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 16px; border-bottom: 1px solid var(--border); padding-bottom: 18px; margin-bottom: 22px; }
  h1 { margin: 0; font-size: 26px; letter-spacing: -0.02em; }
  h2 { margin: 0 0 14px; font-size: 16px; text-transform: uppercase; letter-spacing: 0.08em; color: var(--accent); }
  h3 { margin: 0; font-size: 15px; }
  .brand-dot { display: inline-block; width: 10px; height: 10px; border-radius: 50%; background: var(--accent); margin-right: 8px; box-shadow: 0 0 12px var(--accent); }
  .mono { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-size: 12.5px; }
  .muted { color: var(--muted); }
  .small { font-size: 12px; margin-top: 6px; }
  .header-meta { display: flex; flex-wrap: wrap; gap: 8px; align-items: center; }
  .kpis { display: grid; grid-template-columns: repeat(auto-fit, minmax(210px, 1fr)); gap: 14px; margin-bottom: 22px; }
  .kpi { background: var(--panel); border: 1px solid var(--border); border-radius: 12px; padding: 16px; }
  .kpi-label { font-size: 11.5px; text-transform: uppercase; letter-spacing: 0.06em; color: var(--muted); }
  .kpi-val { font-size: 26px; font-weight: 700; margin: 6px 0 2px; }
  .kpi-sub { font-size: 12px; color: var(--muted); }
  section { background: var(--panel); border: 1px solid var(--border); border-radius: 14px; padding: 18px; margin-bottom: 18px; }
  .subcard { background: var(--panel-2); border: 1px solid var(--border); border-radius: 10px; padding: 14px; margin-bottom: 12px; }
  .subcard:last-child { margin-bottom: 0; }
  .subcard-head { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: flex-start; gap: 10px; }
  .meta-pills { display: flex; flex-wrap: wrap; gap: 6px; }
  .pill { background: rgba(0,163,255,0.1); border: 1px solid rgba(0,163,255,0.28); color: #bae6fd; padding: 2px 8px; border-radius: 999px; font-size: 11.5px; }
  .badge { display: inline-block; padding: 2px 8px; border-radius: 6px; font-size: 11px; font-weight: 700; letter-spacing: 0.04em; }
  .badge-ok { background: rgba(16,185,129,0.16); color: #6ee7b7; border: 1px solid rgba(16,185,129,0.4); }
  .badge-warn { background: rgba(245,158,11,0.16); color: #fcd34d; border: 1px solid rgba(245,158,11,0.4); }
  .badge-crit { background: rgba(239,68,68,0.18); color: #fca5a5; border: 1px solid rgba(239,68,68,0.45); }
  .finding { display: flex; gap: 12px; align-items: flex-start; padding: 10px 12px; border-radius: 8px; background: var(--panel-2); border: 1px solid var(--border); margin-bottom: 8px; }
  .finding-title { font-weight: 600; font-size: 13.5px; }
  .finding-detail { font-size: 12.5px; color: var(--muted); margin-top: 2px; }
  .stack { display: flex; flex-direction: column; gap: 10px; margin-top: 12px; }
  .row-head { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 8px; margin-bottom: 5px; font-size: 13px; }
  .meter { height: 7px; border-radius: 999px; background: #1c2942; overflow: hidden; }
  .meter-lg { height: 11px; margin: 10px 0 6px; }
  .meter-fill { height: 100%; border-radius: 999px; }
  .bar-ok { background: linear-gradient(90deg, #059669, #34d399); }
  .bar-warn { background: linear-gradient(90deg, #d97706, #fbbf24); }
  .bar-crit { background: linear-gradient(90deg, #dc2626, #f87171); }
  .bar-accent { background: linear-gradient(90deg, #0284c7, #38bdf8); }
  .grid-2 { display: grid; grid-template-columns: repeat(auto-fit, minmax(320px, 1fr)); gap: 14px; }
  .big-num { font-size: 28px; font-weight: 700; margin-top: 8px; }
  .table-wrap { overflow-x: auto; }
  table { width: 100%; border-collapse: collapse; font-size: 13px; }
  th, td { text-align: left; padding: 8px 10px; border-bottom: 1px solid var(--border); }
  th { font-size: 11px; text-transform: uppercase; letter-spacing: 0.05em; color: var(--muted); }
  .chart-row { display: grid; grid-template-columns: 95px 1fr 110px; gap: 10px; align-items: center; margin-bottom: 8px; }
  .chart-track { position: relative; height: 16px; background: #1c2942; border-radius: 4px; }
  .chart-bar { height: 100%; border-radius: 4px; }
  .chart-marker { position: absolute; top: -3px; bottom: -3px; width: 2px; background: #f59e0b; }
  .marker-v208 { background: #10b981; }
  .legend { display: flex; flex-wrap: wrap; gap: 14px; font-size: 12px; color: var(--muted); margin-top: 8px; }
  .leg-dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-right: 5px; vertical-align: middle; }
  .btn-group { display: flex; flex-wrap: wrap; gap: 6px; margin-bottom: 12px; }
  button { cursor: pointer; background: var(--panel-2); color: var(--text); border: 1px solid var(--border); border-radius: 7px; padding: 5px 11px; font-size: 12px; }
  button.active, button:hover { border-color: var(--accent); color: #fff; }
  .kv-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(220px, 1fr)); gap: 10px; }
  .kv { background: var(--panel-2); border: 1px solid var(--border); border-radius: 8px; padding: 10px 12px; }
  .kv-k { font-size: 11px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.04em; }
  .kv-v { font-size: 14px; font-weight: 600; margin-top: 3px; }
  footer { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 10px; color: var(--muted); font-size: 12px; padding-top: 12px; }
  .hidden { display: none !important; }
  .mt-12 { margin-top: 12px; }
  .mt-10 { margin-top: 10px; }
  .mb-10 { margin-bottom: 10px; }
  .bg-warn { background: #f59e0b; }
  .bg-ok { background: #10b981; }
`;

const INLINE_SCRIPT = `
  (function () {
    document.querySelectorAll('[data-w]').forEach(function (el) {
      var w = Number(el.getAttribute('data-w'));
      if (Number.isFinite(w)) el.style.width = Math.max(0, Math.min(100, w)) + '%';
    });
    document.querySelectorAll('[data-left]').forEach(function (el) {
      var l = Number(el.getAttribute('data-left'));
      if (Number.isFinite(l)) el.style.left = Math.max(0, Math.min(100, l)) + '%';
    });
    document.querySelectorAll('.sev-filter').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.sev-filter').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        var f = btn.getAttribute('data-filter');
        document.querySelectorAll('#findingsList .finding').forEach(function (el) {
          el.classList.toggle('hidden', f !== 'ALL' && el.getAttribute('data-sev') !== f);
        });
      });
    });
    document.querySelectorAll('.edf-filter').forEach(function (btn) {
      btn.addEventListener('click', function () {
        document.querySelectorAll('.edf-filter').forEach(function (b) { b.classList.remove('active'); });
        btn.classList.add('active');
        var r = btn.getAttribute('data-reg');
        document.querySelectorAll('#edfTable tbody tr').forEach(function (tr) {
          tr.classList.toggle('hidden', r !== 'ALL' && tr.getAttribute('data-reg') !== r);
        });
      });
    });
    var copyBtn = document.getElementById('copyJsonBtn');
    if (copyBtn) {
      copyBtn.addEventListener('click', function () {
        var dataEl = document.getElementById('snapshot-data');
        if (!dataEl) return;
        var text = dataEl.textContent || '';
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () {
            copyBtn.textContent = 'Copied!';
            setTimeout(function () { copyBtn.textContent = 'Copy Snapshot JSON'; }, 1600);
          }).catch(function () {
            copyBtn.textContent = 'Copy blocked';
          });
        }
      });
    }
  })();
`;

const STYLE_HASH = sha256B64(INLINE_STYLE);
const SCRIPT_HASH = sha256B64(INLINE_SCRIPT);

export const HTML_META_CSP = `default-src 'none'; style-src 'sha256-${STYLE_HASH}'; script-src 'sha256-${SCRIPT_HASH}'; img-src data:; base-uri 'none'; form-action 'none';`;
export const HTML_HTTP_CSP = `${HTML_META_CSP} frame-ancestors 'none';`;

function esc(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function badgeClass(sev: Severity): string {
  if (sev === "CRITICAL") return "badge-crit";
  if (sev === "WARN") return "badge-warn";
  return "badge-ok";
}

function barClass(sev: Severity): string {
  if (sev === "CRITICAL") return "bar-crit";
  if (sev === "WARN") return "bar-warn";
  return "bar-ok";
}

/**
 * Generates a self-contained, zero-CDN, air-gapped dark-slate HTML dashboard.
 * Every interpolated value is HTML-escaped; embedded JSON escapes `<` as `\u003c`.
 */
export function formatHtml(s: SafetySnapshot): string {
  const safeJson = formatJson(s).replace(/</g, "\\u003c").replace(/\u2028/g, "\\u2028").replace(/\u2029/g, "\\u2029");
  const sc = s.sanityChecker;
  const maxChartEth = Math.max(
    sc.limits.consolidationEthAmountPerDayLimit ? Number(sc.limits.consolidationEthAmountPerDayLimit) : 0,
    sc.vote208ProposedConsolidationLimitEthPerDay,
    ...sc.referenceScenarios.map((r) => r.consolidationChurnPerDayEth),
    1,
  );

  const findingsHtml = s.findings.length === 0
    ? `<div class="empty">No active alerts or warnings.</div>`
    : s.findings
        .map(
          (f) => `<div class="finding" data-sev="${esc(f.severity)}">
            <span class="badge ${badgeClass(f.severity)}">${esc(f.severity)}</span>
            <div class="finding-body">
              <div class="finding-title">${esc(f.title)} <span class="mono muted">[${esc(f.module)}]</span></div>
              <div class="finding-detail">${esc(f.detail)}</div>
            </div>
          </div>`,
        )
        .join("\n");

  const cbHtml = s.circuitBreakers
    .map((cb) => {
      const pausersHtml = cb.pausers
        .map((p) => {
          const pct = Math.min(100, Math.max(0, (Number(p.remainingHeartbeatSec) / Math.max(1, Number(cb.heartbeatIntervalSec))) * 100));
          return `<div class="row-item">
            <div class="row-head">
              <span><span class="badge ${badgeClass(p.severity)}">${esc(p.severity)}</span> <strong>${esc(p.label)}</strong> <span class="mono muted">${esc(shortAddress(p.address))}</span></span>
              <span class="mono">${p.pausableCount} pausables · ${p.remainingHeartbeatDays.toFixed(1)}d left (${esc(p.heartbeatExpiryIso?.slice(0, 10) ?? "n/a")})</span>
            </div>
            <div class="meter"><div class="meter-fill ${barClass(p.severity)}" data-w="${pct.toFixed(1)}"></div></div>
          </div>`;
        })
        .join("\n");

      const pausedList = cb.pausables.filter((p) => p.targetIsPaused === true);
      return `<div class="subcard">
        <div class="subcard-head">
          <div>
            <h3>${esc(cb.name)}</h3>
            <div class="mono muted">${esc(cb.address)} · Admin: ${esc(cb.adminLabel)} · Deploy #${cb.deployBlock}</div>
          </div>
          <div class="meta-pills">
            <span class="pill">${cb.pausableCount} pausables</span>
            <span class="pill">pause ${esc(formatDuration(cb.pauseDurationSec))}</span>
            <span class="pill">HB ${esc(formatDuration(cb.heartbeatIntervalSec))}</span>
            <span class="pill">${pausedList.length} paused</span>
          </div>
        </div>
        <div class="muted small">Events (${esc(cb.eventSource)}): PauserSet=${cb.eventCounts.pauserSet} · Revoked=${cb.eventCounts.pauserRevoked} · HeartbeatUpdated=${cb.eventCounts.heartbeatUpdated} · PauseTriggered=${cb.eventCounts.pauseTriggered}</div>
        <div class="stack">${pausersHtml}</div>
      </div>`;
    })
    .join("\n");

  const edfRows = s.delegation.instances
    .map((inst) => {
      const regBadge = inst.registryStatus === "canonical" ? "badge-ok" : "badge-warn";
      const stateTxt = inst.isTerminated
        ? "terminated"
        : inst.pendingCooldownRemainingSec > 0n
          ? `pending (${formatDuration(inst.pendingCooldownRemainingSec)})`
          : "active";
      return `<tr data-reg="${esc(inst.registryStatus)}">
        <td><strong>${esc(inst.label)}</strong></td>
        <td><span class="badge ${regBadge}">${esc(inst.registryStatus)}</span></td>
        <td class="mono">${esc(shortAddress(inst.address))}</td>
        <td class="mono">${esc(inst.ownerLabel)}</td>
        <td class="mono">${esc(shortAddress(inst.currentDelegate))}</td>
        <td class="mono">${esc(inst.delegateBalanceEth)} ETH${inst.lowGasWarning ? ' <span class="badge badge-warn">LOW</span>' : ""}</td>
        <td class="mono">${esc(formatDuration(inst.cooldownSec))}</td>
        <td>${esc(stateTxt)}</td>
      </tr>`;
    })
    .join("\n");

  const scenarioBars = sc.referenceScenarios
    .map((r) => {
      const widthPct = Math.min(100, (r.consolidationChurnPerDayEth / maxChartEth) * 100);
      const cls = r.adjustedBreach ? "bar-crit" : r.naiveBreach ? "bar-warn" : "bar-accent";
      return `<div class="chart-row">
        <div class="chart-label mono">${esc(r.label)}</div>
        <div class="chart-track">
          <div class="chart-bar ${cls}" data-w="${widthPct.toFixed(1)}"></div>
          <div class="chart-marker" data-left="${Math.min(100, (Number(sc.limits.consolidationEthAmountPerDayLimit) / maxChartEth) * 100).toFixed(1)}" title="Live Limit"></div>
          <div class="chart-marker marker-v208" data-left="${Math.min(100, (sc.vote208ProposedConsolidationLimitEthPerDay / maxChartEth) * 100).toFixed(1)}" title="Vote #208"></div>
        </div>
        <div class="chart-val mono">${r.consolidationChurnPerDayEth.toLocaleString()} ETH/d</div>
      </div>`;
    })
    .join("\n");

  const limitsRows: Array<[string, string]> = [
    ["exitedEthAmountPerDayLimit", `${Number(sc.limits.exitedEthAmountPerDayLimit).toLocaleString()} ETH/d`],
    ["appearedEthAmountPerDayLimit", `${Number(sc.limits.appearedEthAmountPerDayLimit).toLocaleString()} ETH/d`],
    ["consolidationEthAmountPerDayLimit", `${Number(sc.limits.consolidationEthAmountPerDayLimit).toLocaleString()} ETH/d (Vote #208: ${sc.vote208ProposedConsolidationLimitEthPerDay.toLocaleString()})`],
    ["exitedValidatorEthAmountLimit", `${Number(sc.limits.exitedValidatorEthAmountLimit).toLocaleString()} ETH/val`],
    ["exitedValidatorsCount cap (2×)", `${sc.exitedValidatorsDoubledLimitEthPerDay.toLocaleString()} ETH/d`],
    ["annualBalanceIncreaseBPLimit", `${(Number(sc.limits.annualBalanceIncreaseBPLimit) / 100).toFixed(2)}%`],
    ["maxCLBalanceDecreaseBP", `${(Number(sc.limits.maxCLBalanceDecreaseBP) / 100).toFixed(2)}%`],
    ["clBalanceOraclesErrorUpperBP", `${(Number(sc.limits.clBalanceOraclesErrorUpperBPLimit) / 100).toFixed(2)}%`],
    ["maxPositiveTokenRebase", `${(Number(sc.limits.maxPositiveTokenRebase) / 1e7).toFixed(4)}%`],
    ["simulatedShareRateDeviationBP", `${(Number(sc.limits.simulatedShareRateDeviationBPLimit) / 100).toFixed(2)}%`],
    ["maxBalanceExitRequestedPerReport", `${Number(sc.limits.maxBalanceExitRequestedPerReportInEth).toLocaleString()} ETH`],
    ["maxEffectiveBalance WC01 / WC02", `${sc.limits.maxEffectiveBalanceWeightWCType01.toString()} / ${sc.limits.maxEffectiveBalanceWeightWCType02.toString()} ETH`],
    ["maxItems / maxNodeOps ExtraData", `${sc.limits.maxItemsPerExtraDataTransaction.toString()} / ${sc.limits.maxNodeOperatorsPerExtraDataItem.toString()}`],
    ["requestTimestampMargin", `${formatDuration(sc.limits.requestTimestampMargin)}`],
    ["externalPendingBalanceCapEth", `${Number(sc.limits.externalPendingBalanceCapEth).toLocaleString()} ETH`],
    ["secondOpinionOracle", sc.secondOpinionEnabled ? shortAddress(sc.secondOpinionOracle) : "DISABLED (0x0)"],
  ];

  const gwCards = [s.gateways.twg, s.gateways.consolidationGateway]
    .map((gw) => {
      const refillInfo = gw.secondsToFullExact !== null
        ? `Exact full in ${formatDuration(gw.secondsToFullExact)} (next tick ${formatDuration(gw.secondsToNextRefillTick ?? 0)})`
        : `Upper bound full in ${formatDuration(gw.secondsToFullUpperBound)}`;
      return `<div class="subcard">
        <div class="subcard-head">
          <div>
            <h3>${esc(gw.name)}</h3>
            <div class="mono muted">${esc(shortAddress(gw.address))} · ${gw.itemsPerFrame.toString()} / ${gw.frameDurationInSec.toString()}s (${Math.round(gw.dailyRefillRate).toLocaleString()}/day)</div>
          </div>
          <span class="badge ${badgeClass(gw.severity)}">${gw.isPaused ? "PAUSED" : `${gw.remainingPct.toFixed(1)}%`}</span>
        </div>
        <div class="big-num mono">${gw.currentLimit.toString()} <span class="muted">/ ${gw.maxLimit.toString()}</span></div>
        <div class="meter meter-lg"><div class="meter-fill ${barClass(gw.severity)}" data-w="${gw.remainingPct.toFixed(1)}"></div></div>
        <div class="small muted">${esc(refillInfo)} · slot read: ${gw.storageSlotRead ? "yes" : "no"}</div>
      </div>`;
    })
    .join("\n");

  const tu = s.gateways.topUpGateway;
  const ctx = s.protocolContext;

  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<meta http-equiv="Content-Security-Policy" content="${esc(HTML_META_CSP)}" />
<title>Lido Safety Console — Block #${esc(s.block.blockNumber.toString())}</title>
<style>${INLINE_STYLE}</style>
</head>
<body>
<div class="wrap">
  <header>
    <div>
      <h1><span class="brand-dot"></span>Lido Safety Console</h1>
      <div class="mono muted">Read-Only Zero-Key Protocol Telemetry · Ethereum Mainnet (chainId ${s.block.chainId}) · Block #${esc(s.block.blockNumber.toString())} (${esc(shortAddress(s.block.blockHash))})</div>
    </div>
    <div class="header-meta">
      <span class="badge ${badgeClass(s.summary.overallSeverity)}">${esc(s.summary.overallSeverity)} (exit ${s.summary.exitCode})</span>
      <span class="pill">${s.block.pinnedAtBlock ? "Single-Block Pinned" : s.block.blockSkewed ? "Mixed-Block Skew" : "Unpinned"}</span>
      <span class="pill">${s.block.reorgDetected ? "Reorg Detected" : s.block.hashVerified ? "Hash Verified" : "Hash Unverified"}</span>
      <button id="copyJsonBtn" type="button">Copy Snapshot JSON</button>
    </div>
  </header>

  <div class="kpis">
    <div class="kpi">
      <div class="kpi-label">Findings Summary</div>
      <div class="kpi-val">${s.summary.criticalCount}C / ${s.summary.warnCount}W</div>
      <div class="kpi-sub">${s.summary.okCount} OK · ${s.findings.length} total</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">CircuitBreaker Pausables</div>
      <div class="kpi-val">${s.circuitBreakers.reduce((a, b) => a + b.pausableCount, 0)}</div>
      <div class="kpi-sub">${s.circuitBreakers.reduce((a, b) => a + b.pausers.length, 0)} active committees</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">LIP-37 EDF Instances</div>
      <div class="kpi-val">${s.delegation.totalDiscovered}</div>
      <div class="kpi-sub">${s.delegation.canonicalCount} canonical · ${s.delegation.unlistedCount} unlisted</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">ConsolidationGateway</div>
      <div class="kpi-val">${s.gateways.consolidationGateway.remainingPct.toFixed(1)}%</div>
      <div class="kpi-sub">${s.gateways.consolidationGateway.currentLimit.toString()} / ${s.gateways.consolidationGateway.maxLimit.toString()} left</div>
    </div>
    <div class="kpi">
      <div class="kpi-label">Dual Governance</div>
      <div class="kpi-val">${esc(ctx.dualGovernanceStateName)}</div>
      <div class="kpi-sub">Timelock emergency: ${ctx.timelockEmergencyMode ? "ACTIVE" : "off"}</div>
    </div>
  </div>

  <section>
    <h2>Active Findings</h2>
    <div class="btn-group">
      <button type="button" class="sev-filter active" data-filter="ALL">All (${s.findings.length})</button>
      <button type="button" class="sev-filter" data-filter="CRITICAL">Critical (${s.summary.criticalCount})</button>
      <button type="button" class="sev-filter" data-filter="WARN">Warn (${s.summary.warnCount})</button>
    </div>
    <div id="findingsList">${findingsHtml}</div>
  </section>

  <section>
    <h2>Pectra Gateways</h2>
    <div class="grid-2">${gwCards}</div>
    <div class="subcard mt-12">
      <div class="subcard-head">
        <div>
          <h3>TopUpGateway</h3>
          <div class="mono muted">${esc(shortAddress(tu.address))} · Deploy #${tu.deployBlock}</div>
        </div>
        <span class="badge ${badgeClass(tu.severity)}">${tu.isPaused ? "PAUSED" : "ACTIVE"}</span>
      </div>
      <div class="kv-grid mt-10">
        <div class="kv"><div class="kv-k">Max Validators / Batch</div><div class="kv-v mono">${tu.maxValidatorsPerTopUp.toString()}</div></div>
        <div class="kv"><div class="kv-k">Min Block Distance</div><div class="kv-v mono">${tu.minBlockDistance.toString()} blks (${tu.isBlockDistancePassed ? "passed" : "cooling"})</div></div>
        <div class="kv"><div class="kv-k">Target / Min Top-Up</div><div class="kv-v mono">${esc(tu.targetBalanceEth)} / ${esc(tu.minTopUpEth)} ETH</div></div>
        <div class="kv"><div class="kv-k">Last Top-Up</div><div class="kv-v mono">${esc(tu.lastTopUpTimestampIso?.slice(0, 19) ?? "n/a")}Z</div></div>
      </div>
    </div>
  </section>

  <section>
    <h2>CircuitBreaker (LIP-34 &amp; Lido Lend)</h2>
    ${cbHtml}
  </section>

  <section>
    <h2>OracleReportSanityChecker v4.0.0 &amp; Beacon fulu Churn</h2>
    <div class="subcard">
      <div class="subcard-head">
        <div>
          <h3>Consolidation Churn Headroom vs. Active Beacon Stake</h3>
          <div class="mono muted">Source: ${esc(sc.activeScenario.source)} · Beacon spec: ${esc(sc.beaconSpecSource)} · Lido CL proxy: ${sc.lidoClBalanceProxyEth.toLocaleString(undefined, { maximumFractionDigits: 0 })} ETH</div>
        </div>
        <span class="pill">Naive crossover: ${(sc.naiveCrossoverActiveStakeEth / 1e6).toFixed(2)}M · APR-adj: ${(sc.aprAdjustedCrossoverActiveStakeEth / 1e6).toFixed(2)}M</span>
      </div>
      <div class="mt-12">${scenarioBars}</div>
      <div class="legend">
        <span><span class="leg-dot bg-warn"></span>Live limit (${Number(sc.limits.consolidationEthAmountPerDayLimit).toLocaleString()} ETH/d)</span>
        <span><span class="leg-dot bg-ok"></span>Vote #208 target (${sc.vote208ProposedConsolidationLimitEthPerDay.toLocaleString()} ETH/d)</span>
        <span>Beacon queues (${esc(s.beacon.queueVersion ?? "n/a")}): deposits=${s.beacon.pendingDepositsCount ?? "n/a"}, partial_w=${s.beacon.pendingPartialWithdrawalsCount ?? "n/a"}, consol=${s.beacon.pendingConsolidationsCount ?? "n/a"}</span>
      </div>
    </div>
    <div class="kv-grid mt-12">
      ${limitsRows.map(([k, v]) => `<div class="kv"><div class="kv-k">${esc(k)}</div><div class="kv-v mono">${esc(v)}</div></div>`).join("\n")}
    </div>
  </section>

  <section>
    <h2>LIP-37 Execution Delegation Framework (EDF)</h2>
    <div class="btn-group">
      <button type="button" class="edf-filter active" data-reg="ALL">All (${s.delegation.totalDiscovered})</button>
      <button type="button" class="edf-filter" data-reg="canonical">Canonical (${s.delegation.canonicalCount})</button>
      <button type="button" class="edf-filter" data-reg="unlisted_in_docs">Unlisted in docs (${s.delegation.unlistedCount})</button>
    </div>
    <div class="small muted mb-10">Discovery source: <span class="mono">${esc(s.delegation.source)}</span>. Unlisted deployments are tagged neutrally for human review (not assumed malicious).</div>
    <div class="table-wrap">
      <table id="edfTable">
        <thead>
          <tr><th>Label</th><th>Status</th><th>Instance</th><th>Owner</th><th>Delegate</th><th>Gas Bal</th><th>Cooldown</th><th>State</th></tr>
        </thead>
        <tbody>${edfRows}</tbody>
      </table>
    </div>
  </section>

  <section>
    <h2>Protocol Context</h2>
    <div class="kv-grid">
      <div class="kv"><div class="kv-k">stETH Total Supply</div><div class="kv-v mono">${esc(ctx.stEthTotalSupplyEth)} stETH</div></div>
      <div class="kv"><div class="kv-k">wstETH Rate</div><div class="kv-v mono">${esc(ctx.wstEthStEthPerToken)} stETH</div></div>
      <div class="kv"><div class="kv-k">Withdrawal Queue</div><div class="kv-v mono">${ctx.wqIsPaused ? "PAUSED" : ctx.wqIsBunkerModeActive ? "BUNKER" : "Turbo"} · ${ctx.wqUnfinalizedCount.toString()} pending (${esc(ctx.wqUnfinalizedStEth)} stETH)</div></div>
      <div class="kv"><div class="kv-k">Oracle Ref Slots</div><div class="kv-v mono">AO ${ctx.accountingOracleLastRefSlot.toString()} / VEBO ${ctx.veboLastRefSlot.toString()} (${ctx.oracleRefSlotsAligned ? "aligned" : "SKEW"})</div></div>
      <div class="kv"><div class="kv-k">Dual Governance</div><div class="kv-v mono">${esc(ctx.dualGovernanceStateName)} (persisted=${ctx.dualGovernancePersistedState}, eff=${ctx.dualGovernanceEffectiveState})</div></div>
      <div class="kv"><div class="kv-k">EmergencyProtectedTimelock</div><div class="kv-v mono">emergency=${ctx.timelockEmergencyMode} · proposals=${ctx.timelockProposalsCount.toString()}</div></div>
    </div>
  </section>

  <footer>
    <span>lido-safety-console v${esc(s.toolVersion)} · MIT License · XYZyrAI · Zero keys · Offline self-contained HTML</span>
    <span class="mono">Generated ${esc(s.generatedAtIso)} · ${s.durationMs}ms</span>
  </footer>
</div>

<script id="snapshot-data" type="application/json">${safeJson}</script>
<script>${INLINE_SCRIPT}</script>
</body>
</html>
`;
}
