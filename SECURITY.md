# Security Policy & Threat Model

## Read-Only Invariant

`lido-safety-console` is **strictly read-only**:

- Uses only `viem`'s `createPublicClient` / `http` read transports (`eth_chainId`, `eth_getBlockByNumber`, `eth_call`, `eth_getBalance`, `eth_getStorageAt`, `eth_getCode`).
- Zero wallet, account, mnemonic, keystore, signer, or private-key imports or APIs.
- Zero transaction construction, simulation-for-signing, or broadcast paths (`eth_sendTransaction`, `eth_sendRawTransaction`).
- Zero secret environment-variable lookups. Default endpoints require zero API keys.
- All HTTP calls to Beacon API and Routescan log explorer use read-only `GET` requests with explicit timeouts and response size caps.
- Automatically enforced in CI by `test/security.test.ts`, which statically inspects every file under `src/**/*.ts`.

## Chain-Pinning & Single-Block Consistency (Fail-Closed)

- Every JSON-RPC provider is verified with `eth_chainId === 1` (Ethereum Mainnet) before use. Any chain mismatch throws `ChainIdMismatchError` and fails closed rather than silently reading another network or testnet.
- At scan start, one target block (`number`, `hash`, `timestamp`) is captured. State reads are pinned to that exact `blockNumber` whenever the provider supports historical block queries, and the block hash is re-checked at the end of the scan to detect reorgs or provider skew.
- If a public RPC lacks archive/historical pinning for a read, the snapshot explicitly records `pinnedAtBlock: false` / `pinWarning` rather than misrepresenting consistency.
- If Routescan event discovery is unavailable or rate-limited, fallback to the pinned canonical `deployed-mainnet.json` EDF seed (or caller-provided offline seed) is explicitly labeled in `dataSource` and emits a `WARN` finding.

## Untrusted Data, Prompt-Injection & XSS Hygiene

- Onchain metadata, event logs, third-party API payloads, and user-supplied labels are treated as **untrusted inputs**:
  - Addresses are strictly validated and EIP-55 checksummed; log `topic0` hashes are validated against known selectors before decoding.
  - All API responses are runtime-checked for expected shapes and bounded in byte size (`maxBytes`) before parsing.
  - The static HTML formatter (`src/formatters/html.ts`) escapes every interpolated string (`escapeHtml`), escapes `<` inside embedded JSON scripts (`\u003c`), and loads **zero external scripts, stylesheets, fonts, or images** (air-gapped compatible).
  - The local HTTP server (`serve`) binds to `127.0.0.1` by default, serves only four explicit routes (`/`, `/metrics`, `/api/snapshot.json`, `/healthz`), disables directory/file reads, and applies a restrictive `Content-Security-Policy` header.
  - Prometheus output escapes all label values (`\`, `"`, `\n`) and emits only finite numeric gauge values.
  - Error messages are sanitized to strip query strings and potential bearer tokens from custom RPC URLs before logging or embedding in snapshots.

## Non-Goals

- Does **not** sign, propose, queue, or execute governance, pause, or delegation transactions.
- Does **not** monitor private keys, Safe signer devices, or off-chain validator keystores.
- Does **not** claim unlisted `DelegationFactory` deployments are malicious — they are labeled neutrally as `unlisted_in_docs` for human review.
- Does **not** replace Lido DAO audits, Immunefi bug bounties, or dedicated multi-region alerting stacks with archival nodes.

## Reporting Issues

Report security issues privately via GitHub Security Advisories on this repository (GitHub: `https://github.com/XYZyrAI`).
