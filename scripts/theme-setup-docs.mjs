#!/usr/bin/env node
/* eslint-env node */
// Writes docs/THEME-SETUP.md from app/models/theme-setup.shared.js.
// `--check` only compares (exit 1 when the doc is out of date).
import { readFileSync, writeFileSync } from "node:fs";
import { themeSetupMarkdown } from "../app/models/theme-setup.shared.js";

const file = new URL("../docs/THEME-SETUP.md", import.meta.url);
const next = themeSetupMarkdown();
if (process.argv.includes("--check")) {
  const cur = readFileSync(file, "utf8").replace(/\r\n/g, "\n");
  if (cur !== next) { console.log("docs/THEME-SETUP.md is out of date: run node scripts/theme-setup-docs.mjs"); process.exit(1); }
  console.log("docs/THEME-SETUP.md is in sync");
} else {
  writeFileSync(file, next);
  console.log("Wrote docs/THEME-SETUP.md");
}
