#!/usr/bin/env node
/* eslint-env node */
// One-command vote page regression: make a test board, run the Playwright
// layout spec, always clean up the test customer's boards.
// Exit: 0 pass, 1 tests failed, 2 preflight failed, 3 cleanup failed.
// Usage: npm run test:vote [-- --preflight-only]
import "dotenv/config";
import process from "node:process";
import { spawn } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, unlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const PREFLIGHT_ONLY = process.argv.includes("--preflight-only");
const SUMMARY_PATH = "test-results/vote-summary.json";
const SCREENS_DIR = ".kiro/handoff/screens";
const REAL_CUSTOMER_ID = "10230090825813";
const npx = process.platform === "win32" ? "npx.cmd" : "npx";
const node = process.execPath;

function devAppUrl() {
  if (process.env.DEV_APP_URL) return process.env.DEV_APP_URL;
  try {
    const dir = ".shopify/dev";
    const files = readdirSync(dir)
      .filter((f) => /^app-dev-.*\.json$/.test(f))
      .map((f) => ({ f, t: statSync(join(dir, f)).mtimeMs }))
      .sort((a, b) => b.t - a.t);
    for (const { f } of files) {
      const url = JSON.parse(readFileSync(join(dir, f), "utf8"))?.details?.appUrl;
      if (url) return url;
    }
  } catch {
    // fall through
  }
  return "";
}

async function preflight() {
  const problems = [];
  const id = String(process.env.TEST_CUSTOMER_ID || "").replace(/\D/g, "");
  if (!id) problems.push("TEST_CUSTOMER_ID is not set");
  if (id === REAL_CUSTOMER_ID) problems.push("TEST_CUSTOMER_ID is the real customer");
  if (!process.env.STOREFRONT_PASSWORD) problems.push("STOREFRONT_PASSWORD is not set");
  if (process.env.NODE_ENV === "production") problems.push("NODE_ENV is production");
  const url = devAppUrl();
  if (!url) {
    problems.push("dev app URL not found (set DEV_APP_URL or run shopify app dev)");
  } else {
    try {
      // Any HTTP answer means the tunnel and server are up.
      await fetch(url, { method: "HEAD", signal: AbortSignal.timeout(10000), redirect: "manual" });
    } catch {
      problems.push("dev app not reachable");
    }
  }
  return problems;
}

// Run a child process, return { code, out }. Output is scrubbed of secrets.
function run(cmd, args, env, scrub = []) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { env: { ...process.env, ...env }, shell: process.platform === "win32" && cmd.endsWith(".cmd") });
    let out = "";
    const clean = (s) => {
      let t = s.toString();
      for (const v of scrub) if (v && String(v).length >= 8) t = t.split(v).join("[hidden]");
      return t.replace(/\/apps\/board\/[A-Za-z0-9_-]{8,}/g, "/apps/board/[hidden]");
    };
    const onData = (d) => {
      const t = clean(d);
      out += t;
      process.stdout.write(t);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", () => resolve({ code: 1, out }));
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

async function cleanup() {
  const del = await run(node, ["scripts/clear-board-data.js", "--yes"], {});
  if (del.code !== 0) return false;
  const check = await run(node, ["scripts/clear-board-data.js"], {});
  return check.code === 0 && /\n0 boards and 0 voters/.test(check.out);
}

function screenshotPaths() {
  try {
    return readdirSync(SCREENS_DIR).filter((f) => /\.png$/.test(f)).map((f) => `${SCREENS_DIR}/${f}`);
  } catch {
    return [];
  }
}

function writeSummary(data) {
  mkdirSync("test-results", { recursive: true });
  writeFileSync(SUMMARY_PATH, JSON.stringify(data, null, 2));
}

function countTests(jsonPath) {
  const r = { passed: 0, failed: 0, skipped: 0 };
  try {
    const walk = (suite) => {
      for (const s of suite.suites || []) walk(s);
      for (const spec of suite.specs || []) {
        for (const t of spec.tests || []) {
          if (t.status === "expected") r.passed++;
          else if (t.status === "skipped") r.skipped++;
          else r.failed++;
        }
      }
    };
    for (const s of JSON.parse(readFileSync(jsonPath, "utf8")).suites || []) walk(s);
  } catch {
    r.failed = r.failed || 1;
  }
  return r;
}

async function main() {
  const problems = await preflight();
  if (problems.length) {
    for (const p of problems) console.error(`Preflight failed: ${p}`);
    process.exit(2);
  }
  console.log("Preflight ok.");
  if (PREFLIGHT_ONLY) return;

  const started = Date.now();
  let counts = { passed: 0, failed: 0, skipped: 0 };
  let testCode = 1;
  let cleanupOk = false;
  const jsonPath = "test-results/vote-playwright.json";
  try {
    const { makeVoteBoard } = await import("./make-vote-board.mjs");
    const { url, pieces } = await makeVoteBoard();
    console.log(`Test board created with ${pieces} pieces.`);
    mkdirSync("test-results", { recursive: true });
    for (const f of screenshotPaths()) unlinkSync(f);
    const res = await run(
      npx,
      ["playwright", "test", "tests/vote-layout.spec.js", "--reporter=list,json"],
      { VOTE_URL: url, PLAYWRIGHT_JSON_OUTPUT_NAME: jsonPath },
      [url, process.env.STOREFRONT_PASSWORD],
    );
    testCode = res.code;
    counts = countTests(jsonPath);
    if (testCode !== 0 && counts.failed === 0) counts.failed = 1;
  } catch (err) {
    console.error(`Test run error: ${err.code || err.message || "error"}`);
    testCode = 1;
  } finally {
    try {
      cleanupOk = await cleanup();
    } catch {
      cleanupOk = false;
    }
  }

  writeSummary({
    passed: counts.passed,
    failed: counts.failed,
    skipped: counts.skipped,
    durationMs: Date.now() - started,
    screenshots: screenshotPaths(),
    cleanupOk,
  });
  console.log(`Summary written to ${SUMMARY_PATH}. Cleanup ${cleanupOk ? "ok (0 boards)" : "FAILED"}.`);
  if (!cleanupOk) process.exit(3);
  process.exit(testCode === 0 ? 0 : 1);
}

main().catch((err) => {
  console.error("Script error:", err.code || "error");
  process.exit(1);
});
