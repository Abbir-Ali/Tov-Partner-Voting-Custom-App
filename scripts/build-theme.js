#!/usr/bin/env node
/**
 * Bundle theme-src JS into pvb-theme assets.
 *
 * Size limits:
 * - pvb-button.js: 10,000 bytes (eager, product page)
 * - pvb-drawer.js: 10,000 bytes (eager, pill + lazy loader)
 *   These are loaded on the page and referenced in block schemas.
 *   Shopify theme check enforces a 10KB limit on such assets.
 *
 * - pvb-panel.js: 25,000 bytes (lazy, drawer panel)
 * - pvb-share.js: 28,900 bytes (lazy, share sheet - raised for icon sprite + redesign)
 *   These are lazy-loaded on first use (pill click, share button).
 *   Not referenced in any block schema, so theme check doesn't apply.
 *   Extra budget allows readable code with full UI.
 *   Never change these limits without asking.
 *
 * - pvb-plp.js: 10,000 bytes (collection-page hearts, embed schema)
 * - pvb-list-picker.js: 7,200 bytes (lazy, raised from 5,000 for the Stitch picker)
 * - pvb-toast.js: 5,000 bytes (lazy)
 * - pvb-server-lazy.js: 10,000 bytes (lazy, loaded by pvb-server.js on first use)
 */
import * as esbuild from 'esbuild';
import { fileURLToPath } from 'url';
import { dirname, join } from 'path';
import { statSync } from 'fs';

const __dirname = dirname(fileURLToPath(import.meta.url));
const root = join(__dirname, '..');
const src = join(root, 'theme-src');
const out = join(root, 'extensions', 'pvb-theme', 'assets');

const bundles = [
  // Core is loaded externally by both blocks (save-to-board, board-drawer)
  { entry: 'entry-core.js', output: 'pvb-core.js', limit: 11500 },
  // Server module: queue, overlay, merge. Loaded only for logged-in customers.
  { entry: 'entry-server.js', output: 'pvb-server.js', limit: 8700 },
  { entry: 'entry-button.js', output: 'pvb-button.js', limit: 8100 },
  { entry: 'entry-pill.js', output: 'pvb-drawer.js', limit: 2100 },
  { entry: 'entry-panel.js', output: 'pvb-panel.js', limit: 11000 },
  { entry: 'entry-share.js', output: 'pvb-share.js', limit: 29900, warn: 25000 },
  // Collection-page hearts
  { entry: 'entry-plp.js', output: 'pvb-plp.js', limit: 6050 },
  // Lazy on first use (approved H12c3): list picker and toast
  { entry: 'entry-picker.js', output: 'pvb-list-picker.js', limit: 7200 },
  { entry: 'entry-toast.js', output: 'pvb-toast.js', limit: 2700 },
  // Smart Save: lazy, product pages only, when on in Settings (H13)
  { entry: 'entry-smart.js', output: 'pvb-smart.js', limit: 2050 },
  // Second Opinion launch: header heart, New badge, intro triggers (eager) and its sheets (lazy)
  { entry: 'entry-hearts.js', output: 'pvb-hearts.js', limit: 2900 },
  { entry: 'entry-launch.js', output: 'pvb-launch.js', limit: 6700 },
  { entry: 'entry-launch-ui.js', output: 'pvb-launch-ui.js', limit: 6000 },
  // Lazy server-mode chunk: picker wiring, guest merge, share claim (H12c3b)
  { entry: 'entry-server-lazy.js', output: 'pvb-server-lazy.js', limit: 8750 }
];

async function build() {
  let failed = false;

  for (const { entry, output, limit } of bundles) {
    await esbuild.build({
      entryPoints: [join(src, entry)],
      outfile: join(out, output),
      bundle: true,
      minify: true,
      format: 'iife',
      target: ['es2017'],
      legalComments: 'none',
      banner: { js: '/* eslint-disable */' }
    });

    const size = statSync(join(out, output)).size;
    const ok = size <= limit;
    const status = ok ? '✓' : '✗ OVER LIMIT';
    console.log(`${output}: ${size.toLocaleString()} bytes (limit ${limit.toLocaleString()}) ${status}`);

    if (!ok) failed = true;
  }

  if (failed) {
    console.error('\nBuild failed: one or more bundles exceed size limit.');
    // eslint-disable-next-line no-undef
    process.exit(1);
  }
}

build().catch(e => {
  console.error(e);
  // eslint-disable-next-line no-undef
  process.exit(1);
});
