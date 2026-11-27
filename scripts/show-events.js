#!/usr/bin/env node
/* eslint-env node */
/**
 * Quick event viewer for development. Reads logs/events.log (and .1, .2).
 * Usage: npm run events
 * Shows counts per type for the last 24 hours and the last 10 events.
 */
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import process from "node:process";

const DIR = path.join(process.cwd(), "logs");
const FILES = ["events.log.2", "events.log.1", "events.log"];
const DAY_MS = 24 * 60 * 60 * 1000;

function readEvents() {
  const events = [];
  for (const name of FILES) {
    const file = path.join(DIR, name);
    if (!existsSync(file)) continue;
    for (const line of readFileSync(file, "utf8").split("\n")) {
      if (!line.trim()) continue;
      try {
        events.push(JSON.parse(line));
      } catch {
        // skip a partial line
      }
    }
  }
  return events;
}

const events = readEvents();
if (events.length === 0) {
  console.log("No events in logs/events.log yet.");
  process.exit(0);
}

const since = Date.now() - DAY_MS;
const counts = new Map();
for (const e of events) {
  if (Date.parse(e.ts) < since) continue;
  counts.set(e.type, (counts.get(e.type) || 0) + 1);
}

console.log("\nCounts (last 24h):");
console.log("─".repeat(30));
if (counts.size === 0) console.log("  (none)");
for (const [type, n] of [...counts].sort((a, b) => b[1] - a[1])) {
  console.log(`  ${String(type).padEnd(20)} ${n}`);
}

console.log("\nLast 10 events:");
console.log("─".repeat(60));
for (const e of events.slice(-10).reverse()) {
  const time = String(e.ts || "").replace("T", " ").slice(0, 19);
  const cents = e.meta?.valueCents;
  const val = cents ? ` $${(cents / 100).toFixed(2)}` : "";
  const ref = e.boardRef ? ` ${e.boardRef}` : "";
  console.log(`  ${time}  ${String(e.type).padEnd(18)}${val}${ref}`);
}
console.log("");
