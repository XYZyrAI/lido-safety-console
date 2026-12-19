# `lido-safety-console`

Read-only, zero-key safety telemetry console for **Lido Protocol v4.1.0** on Ethereum Mainnet (`chainId: 1`).

Covers five critical operational safety surfaces in a single block-pinned snapshot:

1. **CircuitBreaker (LIP-34 & Lido Lend)** — Both `0x6019…B2F7` (24 pausables across 3 committees) and `0xd0A8…3afd` (Lido Lend, 1 pausable), active `PauserSet` / `HeartbeatUpdated` / `PauseTriggered` event history via zero-key Routescan logs, strict `<` heartbeat expiry countdowns, and per-target `isPaused()` / `getResumeSinceTimestamp()` probes.
2. **Execution Delegation Framework (LIP-37 EDF)** — Full event discovery of `DelegationFactory` (`0xD990…46e6`) deployments, live `owner()` / `getDelegate()` / `getPendingDelegate()` / `getCooldown()` / `isTerminated()` reads, active delegate ETH gas balance checks (`< 0.05 ETH` warning), and neutral tagging of `canonical` vs `unlisted_in_docs` instances.
3. **`OracleReportSanityChecker` v4.0.0** — All 16 `LimitsList` fields (`0x147f…7be9`), `secondOpinionOracle` status, Beacon `fulu` network churn equations (reproducing `t/12260`, Vote #208 target `148,275 ETH/day`, `checkExitedValidatorsCount` doubling, reverted-report doubling, AND Zealynx's `aprSafetyCap` slack nuance using live `stETH` supply as Lido CL proxy), plus live Beacon API `pending_deposits`, `pending_partial_withdrawals`, and `pending_consolidations` queue lengths.
4. **Pectra Gateways** — `TriggerableWithdrawalsGateway` (TWG), `ConsolidationGateway` (including direct packed storage-slot `prevTimestamp` read for exact next-tick refill countdown), `TopUpGateway`, and `ConsolidationBus` context.
5. **Protocol Context** — `stETH` supply, `wstETH` rate, `WithdrawalQueueERC721` pause/bunker/unfinalized counts, `AccountingOracle` / `VEBO` ref-slot alignment, `DualGovernance` state, and `EmergencyProtectedTimelock` emergency mode.

## Security & Architecture

- **Minimal runtime dependency:** `viem` only (read-only `createPublicClient` + `http` transport).
- **Zero keys / zero signing:** No wallets, mnemonics, private keys, transaction signing, or secret environment variables. Enforced automatically by `test/security.test.ts`.
- **Fail-closed Mainnet chain pinning:** Rejects any RPC where `eth_chainId !== 1` (`ChainIdMismatchError`). Captures one block (`number`, `hash`, `timestamp`), pins reads to it, and re-verifies the block hash after scan completion to detect reorgs or provider skew.
- **Air-gapped HTML console:** Zero external scripts, fonts, stylesheets, or images; strict SHA-256 CSP (`default-src 'none'`, zero `'unsafe-inline'`, `frame-ancestors 'none'` on HTTP responses); all dynamic values HTML-escaped and embedded JSON escapes `<` as `\u003c`.
- **Zero API keys required:** Default fallback RPC chain (`ethereum-rpc.publicnode.com`, `cloudflare-eth.com`, `eth.drpc.org`), Beacon API (`ethereum-beacon-api.publicnode.com`, verified `DEPOSIT_CHAIN_ID === 1` / `CONFIG_NAME === mainnet`), and Routescan full-history `getLogs` pinned to snapshot `blockNumber` with strict emitter-address & `topic0` checks.

See [SECURITY.md](SECURITY.md) for the full threat model and non-goals.

## Requirements

- Node.js `>= 22.0.0` (verified locally on Node `v26.15.0`)

## Quick Start

```bash
npm install
npm run build
npm test          # deterministic unit math + static security audit
npm run test:live # zero-mock live Ethereum Mainnet integration test
```

*(On Windows PowerShell, use `npm.cmd` if script execution policy blocks `npm`.)*

### CLI Commands

```bash
# Terminal summary (default text format)
node dist/src/cli.js scan

# Strict CI exit codes: 0 = OK, 1 = WARN, 2 = CRITICAL
node dist/src/cli.js scan --strict

# Single live scan -> render HTML, Prometheus, and strict text from the exact same block
node dist/src/cli.js scan --format json --out snapshot.json
node dist/src/cli.js scan --from-snapshot snapshot.json --format html --out console.html
node dist/src/cli.js scan --from-snapshot snapshot.json --format prometheus --out metrics.prom
node dist/src/cli.js scan --from-snapshot snapshot.json --format text --strict

# Deterministic active-stake scenario override (ETH; APR-adjusted crossover ~44,498,944 ETH)
node dist/src/cli.js scan --active-eth-override 44498944

# Offline/fallback mode (skips Routescan log explorer, uses pinned canonical EDF seed)
node dist/src/cli.js scan --no-logs

# Detect parameter / pause / EDF / governance drift vs a saved baseline snapshot
node dist/src/cli.js check-drift --baseline snapshot.json --strict

# Serve live cached console locally (/, /metrics, /api/snapshot.json, /healthz)
node dist/src/cli.js serve --port 8080 --host 127.0.0.1 --ttl 60
```

## Verified Live Snapshot (`2026-12-19T13:15:24Z`)

Captured on Ethereum Mainnet block **`#26664642`** (`0x4fb8…e165`, `pinnedAtBlock: true`, `blockSkewed: false`, `hashVerified: true`, `reorgDetected: false`, `6,250 ms`, zero API keys; all 4 demo formats rendered from this single JSON snapshot via `--from-snapshot`):

| Check | Observed Live Value | Status |
|---|---|---|
| `CircuitBreaker` (LIP-34, `0x6019…B2F7`) | 24 pausables, 3 live committees (`217.1d`, `308.0d`, `343.0d` HB left), `PauserSet=30` (`Revoked=3`), `Heartbeat=27`, `PauseTriggered=0`, `0` paused | `OK` |
| `CircuitBreaker` (Lido Lend, `0xd0A8…3afd`) | 1 pausable, 1 live committee (`345.8d` HB left), `PauserSet=1`, `Heartbeat=1`, `0` paused | `OK` |
| `DelegationFactory` (LIP-37 EDF) | 19 live instances (`16` canonical + `3` `unlisted_in_docs`), `0` terminated, `0` pending rotations, `1` unlisted active delegate at `0.0000 ETH` | `WARN` |
| `OracleReportSanityChecker` v4.0.0 | All 16 `LimitsList` fields read (JSON & HTML render all 16; text summarizes headline limits): `consolidationEthAmountPerDayLimit = 93,375 ETH/day` (Vote #208 pending: Main Phase ends `2026-12-19 13:43:59Z`, 48h Objection Phase ends `2026-12-21 13:43:59Z`, + ~3d DG timelock → `148,275` ~Dec 24), `secondOpinionOracle = 0x0` (disabled), `44.38M ETH` ref scenario: naive `-1,350 ETH/day`, net APR slack `+1,637 ETH/day` (`+287 ETH/day` adjusted headroom), naive crossover `43.97M`, APR-adjusted `44.50M` (`44,498,944 ETH` exact formula at `9.62M` stETH proxy) | `WARN` |
| Beacon API (`fulu`) | Head `15905174`, finalized `15905088`, `pending_deposits=3546`, `pending_partial_withdrawals=1975`, `pending_consolidations=44606` | `OK` |
| `TWG` | `250 / 250` (`100.0%`), `1 / 240s` (`360/day`), not paused, next tick `48s` | `OK` |
| `ConsolidationGateway` | `165 / 2900` (`5.7%`), `1 / 30s` (`2,880/day`), not paused, full in `22h 47m` (next tick `6s`) | `WARN` |
| `TopUpGateway` | Not paused, `maxVal=32`, `minBlockDistance=75` (passed), `target=2046.75 ETH`, last `2026-12-09` | `OK` |
| Protocol Context | `stETH = 9,624,855.31`, `wstETH = 1.252508`, `DualGovernance = Normal (1)`, `WQ = Turbo` (`1,021` reqs / `305,017.83 stETH`), `AO/VEBO slot = 15904799` (aligned), `Timelock emergency = false` | `OK` |

**Test results (`npm run test:all`):** `15 / 15` passed (0 failed, 0 skipped) in `7.82 s`, including unit math, static read-only security audit, `SECURITY_REVIEW.md` regression tests (`HIGH-1`, `HIGH-2`, `MED-2`, `MED-4`, `MED-5`, `MED-7`), and the zero-mock live Ethereum Mainnet integration test (`6.91 s`).

## Templates

- [`templates/prometheus-alerts.yml`](templates/prometheus-alerts.yml) — Ready-to-use Alertmanager rules matching exported `lido_safety_*` gauges.
- [`templates/github-action-safety-check.yml`](templates/github-action-safety-check.yml) — Scheduled GitHub Actions workflow uploading snapshot artifacts and enforcing `--strict`.

## License

MIT License — Copyright (c) 2026 XYZyrAI (`zyrathegreat@proton.me`, `https://github.com/XYZyrAI`).
