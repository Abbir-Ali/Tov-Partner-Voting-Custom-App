#!/usr/bin/env node
/* eslint-env node */
/**
 * Fails on raw px in spacing, radius, font-size and offset properties.
 * Allowed: 0, 1px/2px, 100%, auto, var(), calc() built from tokens, rules marked with a theme comment.
 * Files: extension assets (except pvb-tokens.css), wishlist, vote, results and shared page CSS.
 *
 * Usage: node scripts/css-tokens-check.mjs [--list]
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIRS = ["extensions/pvb-theme/assets", "app/wishlist-page", "app/vote-page", "app/results-page", "app/shared"];
const PROPS = /^(margin(-[a-z]+)?|padding(-[a-z]+)?|gap|row-gap|column-gap|border(-[a-z]+)?-radius|font-size|top|right|bottom|left|inset)$/;
const files = DIRS.flatMap((d) => readdirSync(join(root, d)).filter((f) => f.endsWith(".css") && f !== "pvb-tokens.css").map((f) => join(d, f)));
let bad = 0;
const rows = [];
for (const f of files) {
  const css = readFileSync(join(root, f), "utf8");
  const re = /([^{}]*)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css))) {
    const head = m[1];
    if (/\/\*\s*theme\s*\*\//.test(head) || /\/\*\s*theme\s*\*\//.test(m[2])) continue;
    for (const decl of m[2].split(";")) {
      const i = decl.indexOf(":");
      if (i < 0) continue;
      const prop = decl.slice(0, i).trim().replace(/^\/\*.*?\*\//, "").trim();
      if (!PROPS.test(prop)) continue;
      // strip var(...) and calc() that only holds tokens
      let val = decl.slice(i + 1).replace(/var\([^)]*\)/g, "T");
      val = val.replace(/calc\(([^)]*)\)/g, (s, x) => (/\d+(\.\d+)?px/.test(x.replace(/\b[12]px\b/g, "")) ? s : "T"));
      const px = (val.match(/-?\d*\.?\d+px/g) || []).filter((x) => !/^-?[12]px$/.test(x));
      if (px.length) { bad++; rows.push(`${f}: ${head.trim().split("\n").pop().slice(0, 60)} { ${prop}: ${decl.slice(i + 1).trim().slice(0, 50)} }`); }
    }
  }
}
if (process.argv.includes("--list")) console.log(rows.join("\n"));
console.log(bad ? `${bad} raw px values in spacing, radius, font-size or offsets` : "css tokens: ok");
process.exit(bad ? 1 : 0);
