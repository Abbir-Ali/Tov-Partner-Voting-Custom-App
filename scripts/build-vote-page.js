/**
 * Build vote-page and results-page JS/CSS into server-only modules.
 * Outputs:
 *   app/vote-page/dist/vote-assets.server.js (limit 24 KB)
 *   app/results-page/dist/results-assets.server.js (limit 15 KB)
 *   app/wishlist-page/dist/wishlist-assets.server.js (JS limit 16 KB, JS+CSS 27.2 KB)
 *   app/wishlist-page/dist/wishlist-extra-assets.server.js (lazy chunk, 12.6 KB)
 *   app/wishlist-page/dist/wishlist-share-assets.server.js (lazy chunk, 5.8 KB)
 *   app/my-boards-page/dist/myboards-assets.server.js (limit 14 KB)
 */

/* global Buffer, process */

import * as esbuild from "esbuild";
import { writeFileSync, readFileSync, mkdirSync } from "fs";
import { createHash } from "crypto";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT = join(__dirname, "..");

const VOTE_PAGE_DIR = join(ROOT, "app", "vote-page");
const VOTE_DIST_DIR = join(VOTE_PAGE_DIR, "dist");
// Raised 2026-11-16 (Abbir) for reason chips + v2 vote-page features. Warn at 27 KB.
const VOTE_SIZE_LIMIT = 40000; // 40 KB (Abbir 2026-11-16 for group voting)
const VOTE_SIZE_WARN = 36000; // 36 KB

const RESULTS_PAGE_DIR = join(ROOT, "app", "results-page");
const RESULTS_DIST_DIR = join(RESULTS_PAGE_DIR, "dist");
const RESULTS_SIZE_LIMIT = 29500; // lowered from 32,000 in T75a (measured 29,462)

const WISHLIST_PAGE_DIR = join(ROOT, "app", "wishlist-page");
const WISHLIST_DIST_DIR = join(WISHLIST_PAGE_DIR, "dist");
const WISHLIST_JS_LIMIT = 21300; // page JS budget (H12c2)
const WISHLIST_SIZE_LIMIT = 34500; // JS + CSS
// Lazy chunk (Select Variant popup + product view), served from /apps/board/wishlist/extra.js
const WISHLIST_EXTRA_LIMIT = 16200;
// Lazy chunk (public lists + share sheet), served from /apps/board/wishlist/share.js
const WISHLIST_SHARE_LIMIT = 4900;

const MY_BOARDS_PAGE_DIR = join(ROOT, "app", "my-boards-page");
const MY_BOARDS_DIST_DIR = join(MY_BOARDS_PAGE_DIR, "dist");
const MY_BOARDS_SIZE_LIMIT = 14000; // JS + CSS (Abbir, 7 Dec)

// Escape for JS template string
const escapeForTemplate = (str) =>
  str.replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${");

// One token source: `/*@tok a=accent ...*/` in a page CSS becomes `--a:<value of --pvb-accent>;...`
// from the light :root block of extensions/pvb-theme/assets/pvb-tokens.css (values live only there).
const TOKENS = (() => {
  const css = readFileSync(join(ROOT, "extensions", "pvb-theme", "assets", "pvb-tokens.css"), "utf8");
  const root = css.slice(css.indexOf(":root{") + 6, css.indexOf("\n}"));
  const map = {};
  for (const m of root.matchAll(/--pvb-([\w-]+):((?:[^;(]|\([^)]*\))+);/g)) map[m[1]] = m[2].trim();
  return map;
})();
const tokenCss = (text) => text.replace(/\/\*@tok ([^*]*)\*\//g, (_, pairs) =>
  pairs.trim().split(/\s+/).map((p) => {
    const [short, name] = p.split("=");
    if (!Object.hasOwn(TOKENS, name)) throw new Error(`Unknown token ${name}`);
    return `--${short}:${TOKENS[name].replace(/#([0-9a-f])\1([0-9a-f])\2([0-9a-f])\3\b/gi, "#$1$2$3")};`;
  }).join(""));
const tokenPlugin = { name: "tokens", setup(b) { b.onLoad({ filter: /\.css$/ }, (a) => ({ contents: tokenCss(readFileSync(a.path, "utf8")), loader: "css" })); } };

async function buildPage(name, srcDir, distDir, sizeLimit, sizeWarn = null, jsLimit = null) {
  mkdirSync(distDir, { recursive: true });

  // Build JS
  const jsResult = await esbuild.build({
    entryPoints: [join(srcDir, `${name}.js`)],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    target: ["es2020"],
  });
  const jsCode = jsResult.outputFiles[0].text;

  // Build CSS
  const cssResult = await esbuild.build({
    entryPoints: [join(srcDir, `${name}.css`)],
    bundle: true,
    minify: true,
    write: false,
    plugins: [tokenPlugin],
  });
  const cssCode = cssResult.outputFiles[0].text;

  // Check combined size
  const jsSize = Buffer.byteLength(jsCode, "utf8");
  const cssSize = Buffer.byteLength(cssCode, "utf8");
  const totalSize = jsSize + cssSize;

  console.log(`${name}.js: ${jsSize.toLocaleString()} bytes`);
  console.log(`${name}.css: ${cssSize.toLocaleString()} bytes`);
  console.log(`Total: ${totalSize.toLocaleString()} bytes (limit ${sizeLimit.toLocaleString()})`);

  if (jsLimit && jsSize > jsLimit) {
    console.error(`
Build failed: ${name}.js size ${jsSize} exceeds JS limit ${jsLimit}`);
    process.exit(1);
  }

  if (totalSize > sizeLimit) {
    console.error(`\nBuild failed: ${name} size ${totalSize} exceeds limit ${sizeLimit}`);
    process.exit(1);
  }

  if (sizeWarn && totalSize > sizeWarn) {
    console.warn(`\nWarning: ${name} size ${totalSize} exceeds warning threshold ${sizeWarn}`);
  }

  // Export names: VOTE_JS/VOTE_CSS or RESULTS_JS/RESULTS_CSS
  const exportName = name.toUpperCase();
  const serverModule = `/**
 * ${name.charAt(0).toUpperCase() + name.slice(1)} page assets (auto-generated).
 * Do not edit by hand.
 */

export const ${exportName}_JS = \`${escapeForTemplate(jsCode)}\`;

export const ${exportName}_CSS = \`${escapeForTemplate(cssCode)}\`;

export const ${exportName}_ASSETS_SIZE = ${totalSize};
`;

  writeFileSync(join(distDir, `${name}-assets.server.js`), serverModule);
  console.log(`Wrote app/${name}-page/dist/${name}-assets.server.js\n`);

  return { jsSize, cssSize, totalSize };
}

// Lazy JS-only chunk; CSS is inside the JS. Exports the code and a short hash for cache busting.
// name "extra" -> WISHLIST_EXTRA_JS / WISHLIST_EXTRA_VERSION in wishlist-extra-assets.server.js
async function buildChunk(name, limit) {
  const result = await esbuild.build({
    entryPoints: [join(WISHLIST_PAGE_DIR, `wishlist-${name}.js`)],
    bundle: true,
    minify: true,
    write: false,
    format: "iife",
    target: ["es2020"],
    // .css imports become minified strings (readable source, smaller output)
    plugins: [{ name: "mincss", setup(b) { b.onLoad({ filter: /\.css$/ }, (a) => ({ contents: esbuild.transformSync(readFileSync(a.path, "utf8"), { loader: "css", minify: true }).code, loader: "text" })); } }],
  });
  const code = result.outputFiles[0].text;
  const size = Buffer.byteLength(code, "utf8");
  console.log(`wishlist-${name}.js: ${size.toLocaleString()} bytes (limit ${limit.toLocaleString()})`);
  if (size > limit) {
    console.error(`Build failed: wishlist-${name} size ${size} exceeds limit ${limit}`);
    process.exit(1);
  }
  const hash = createHash("sha256").update(code).digest("hex").slice(0, 10);
  const prefix = `WISHLIST_${name.toUpperCase()}`;
  writeFileSync(
    join(WISHLIST_DIST_DIR, `wishlist-${name}-assets.server.js`),
    `/**
 * Wishlist ${name} chunk (auto-generated). Do not edit by hand.
 */

` +
      `export const ${prefix}_JS = \`${escapeForTemplate(code)}\`;

export const ${prefix}_VERSION = "${hash}";
`
  );
}

async function build() {
  console.log("Building vote page...");
  await buildPage("vote", VOTE_PAGE_DIR, VOTE_DIST_DIR, VOTE_SIZE_LIMIT, VOTE_SIZE_WARN);

  console.log("Building results page...");
  await buildPage("results", RESULTS_PAGE_DIR, RESULTS_DIST_DIR, RESULTS_SIZE_LIMIT);

  console.log("Building wishlist page...");
  await buildPage("wishlist", WISHLIST_PAGE_DIR, WISHLIST_DIST_DIR, WISHLIST_SIZE_LIMIT, null, WISHLIST_JS_LIMIT);

  console.log("Building wishlist extra chunk...");
  await buildChunk("extra", WISHLIST_EXTRA_LIMIT);

  console.log("Building wishlist share chunk...");
  await buildChunk("share", WISHLIST_SHARE_LIMIT);

  console.log("Building my boards page...");
  await buildPage("myboards", MY_BOARDS_PAGE_DIR, MY_BOARDS_DIST_DIR, MY_BOARDS_SIZE_LIMIT);

  console.log("All builds complete");
}

build().catch((err) => {
  console.error(err);
  process.exit(1);
});
