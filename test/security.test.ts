import * as assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// Resolve repo root from dist/test/security.test.js back to repo root
const TEST_DIR = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = resolve(TEST_DIR, "..", "..");
const SRC_DIR = join(REPO_ROOT, "src");

function listTsFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      out.push(...listTsFiles(full));
    } else if (entry.endsWith(".ts")) {
      out.push(full);
    }
  }
  return out.sort();
}

const FORBIDDEN_PATTERNS: ReadonlyArray<{ label: string; regex: RegExp }> = [
  { label: "wallet client import/usage", regex: /\b(createWalletClient|walletActions)\b/ },
  { label: "private key account helper", regex: /\bprivateKeyToAccount\b/ },
  { label: "mnemonic account helper", regex: /\bmnemonicToAccount\b/ },
  { label: "HD key helper", regex: /\bhdKeyToAccount\b/ },
  { label: "signing API", regex: /\b(signMessage|signTransaction|signTypedData)\b/ },
  { label: "transaction broadcast", regex: /\b(sendRawTransaction|eth_sendTransaction|eth_sendRawTransaction)\b/ },
  { label: "secret env var lookup", regex: /\bprocess(?:\.env|\s*\[\s*["'`]env["'`]\s*\])/ },
  { label: "dynamic eval/Function", regex: /(\beval\s*\(|\bnew\s+Function\b)/ },
  { label: "child_process execution", regex: /\bchild_process\b/ },
  { label: "mutating HTTP method", regex: /method\s*:\s*["'`](POST|PUT|DELETE|PATCH)["'`]/i },
  { label: "hardcoded phone number", regex: /\+1\d{10}\b/ },
  { label: "viem/accounts import", regex: /viem\/accounts/ },
];

test("Static security audit across src/**/*.ts enforces read-only zero-key invariants", () => {
  const files = listTsFiles(SRC_DIR);
  assert.ok(files.length >= 12, `Expected >= 12 source files, found ${files.length}`);

  const violations: string[] = [];
  for (const file of files) {
    const content = readFileSync(file, "utf8");
    const rel = file.slice(REPO_ROOT.length + 1);
    for (const rule of FORBIDDEN_PATTERNS) {
      if (rule.regex.test(content)) {
        violations.push(`${rel}: matched forbidden ${rule.label} (${rule.regex})`);
      }
    }
  }

  assert.deepEqual(violations, [], `Security violations found:\n${violations.join("\n")}`);
});

test("HTML formatter emits zero external CDN/script/font/image references", () => {
  const htmlSrc = readFileSync(join(SRC_DIR, "formatters", "html.ts"), "utf8");
  assert.ok(!/<script[^>]+src=/i.test(htmlSrc));
  assert.ok(!/<link[^>]+rel=["']stylesheet/i.test(htmlSrc));
  assert.ok(!/<img[^>]+src=/i.test(htmlSrc));
  assert.ok(!/@import\s+url\(/i.test(htmlSrc));
});
