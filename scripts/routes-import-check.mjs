#!/usr/bin/env node
/**
 * Routes import check: statically verifies import paths in route files.
 *
 * Parses import statements and checks that each path resolves to an existing file.
 * This catches broken imports like '../lib/logger.server.js' when the file doesn't exist.
 *
 * Usage: node scripts/routes-import-check.mjs
 */

import { readdirSync, readFileSync, existsSync } from "fs";
import { resolve, dirname, extname } from "path";
import { fileURLToPath } from "url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const routesDir = resolve(__dirname, "..", "app", "routes");
const appDir = resolve(__dirname, "..", "app");

let passed = 0;
let failed = 0;
const errors = [];

// Parse import statements from file content
function parseImports(content) {
  const imports = [];
  // Match: import ... from "path" or import ... from 'path'
  const importRegex = /import\s+(?:[^;]+\s+from\s+)?['"]([^'"]+)['"]/g;
  let match;
  while ((match = importRegex.exec(content)) !== null) {
    imports.push(match[1]);
  }
  return imports;
}

// Resolve an import path to a file
function resolveImport(rawImportPath, fromFile) {
  // Vite suffix (?url) is not part of the file name
  const importPath = rawImportPath.replace(/\?url$/, "");
  // Skip node modules and built-in modules
  if (!importPath.startsWith(".") && !importPath.startsWith("/")) {
    return { ok: true, resolved: importPath, isExternal: true };
  }

  const fromDir = dirname(fromFile);
  let resolved = resolve(fromDir, importPath);

  // If path has extension and exists, use it
  if (extname(resolved) && existsSync(resolved)) {
    return { ok: true, resolved };
  }

  // If no extension or doesn't exist, try common extensions
  const extensions = [".js", ".jsx", ".ts", ".tsx", ".mjs"];
  for (const ext of extensions) {
    if (existsSync(resolved + ext)) {
      return { ok: true, resolved: resolved + ext };
    }
  }
  // Try index file
  for (const ext of extensions) {
    if (existsSync(resolve(resolved, "index" + ext))) {
      return { ok: true, resolved: resolve(resolved, "index" + ext) };
    }
  }

  return { ok: false, resolved, error: "File not found" };
}

async function main() {
  console.log("🔍 Routes Import Check\n");

  const files = readdirSync(routesDir).filter(
    (f) => f.endsWith(".js") || f.endsWith(".jsx")
  );

  // Server modules behind routes that lint cannot follow (public list page: /apps/board/list/<handle>)
  const extraFiles = [
    "models/public-list.server.js",
    "models/list-mirror.server.js",
    "wishlist-page/public-list-page.server.js",
  ];
  files.push(...extraFiles.map((f) => `../${f}`));

  console.log(`Found ${files.length} route files\n`);

  for (const file of files) {
    const fullPath = resolve(routesDir, file);
    const content = readFileSync(fullPath, "utf-8");
    const imports = parseImports(content);

    let fileOk = true;
    const fileErrors = [];

    for (const importPath of imports) {
      const result = resolveImport(importPath, fullPath);
      if (!result.ok) {
        fileOk = false;
        fileErrors.push(`  → ${importPath}: ${result.error}`);
      }
    }

    if (fileOk) {
      console.log(`✅ ${file}`);
      passed++;
    } else {
      console.error(`❌ ${file}`);
      for (const err of fileErrors) {
        console.error(err);
      }
      errors.push({ file, errors: fileErrors });
      failed++;
    }
  }

  console.log(`\n${passed} passed, ${failed} failed`);

  if (failed > 0) {
    process.exit(1);
  }
}

main().catch((e) => {
  console.error("Fatal error:", e);
  process.exit(1);
});
