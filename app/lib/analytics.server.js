/**
 * Analytics layer: track(shop, event) / trackMany(shop, events).
 * Fire-and-forget: never throws, never blocks a response. Events are checked against
 * analytics-schema.shared.js; unknown types and meta keys are dropped.
 *
 * Drivers (env ANALYTICS_DRIVER):
 *   log (default) - one JSON line per event to logs/events.log (10 MB, 3 files) and stdout.
 *   pipeline      - BigQuery pipeline, stub until H14. Without ANALYTICS_PIPELINE_URL and
 *                   ANALYTICS_PIPELINE_SECRET it logs a warning once and uses log.
 *
 * Never written: tokens (32-char ids), handles, emails, customer ids.
 * The log driver assumes one app instance writing logs/ (rotation size is per process);
 * with several instances, rely on stdout until the pipeline driver (H14).
 *
 * @module analytics.server
 */

import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { EVENT_SCHEMA, SCHEMA_CHECKS } from "./analytics-schema.shared.js";
import { log } from "../utils/log.server.js";

const ROTATE_BYTES = 10 * 1024 * 1024;
const KEEP_FILES = 3; // events.log, events.log.1, events.log.2
const SESSION_ID_LENGTH = 16;
const SHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/;
// A token-like value: 32 letters/digits on its own (share, owner, voter tokens)
const TOKEN_RE = /(^|[^A-Za-z0-9])[A-Za-z0-9]{32}([^A-Za-z0-9]|$)/;
const EMAIL_RE = /[^\s@]+@[^\s@]+\.[^\s@]+/;

// Options (tests may override)
const opts = {
  dir: path.resolve(process.cwd(), "logs"),
  rotateBytes: ROTATE_BYTES,
  stdout: (line) => process.stdout.write(line),
};

let chain = Promise.resolve();
let fileSize = null;
let pipelineWarned = false;

// ---------------------------------------------------------------------------
// Sanitizing
// ---------------------------------------------------------------------------

function unsafe(value) {
  return typeof value === "string" && (TOKEN_RE.test(value) || EMAIL_RE.test(value));
}

// "gid://shopify/Product/123" or "123" -> "123"
function toNumericId(value) {
  const s = String(value ?? "");
  const m = s.match(/(\d{1,20})$/);
  return m && SCHEMA_CHECKS.numericId(m[1]) ? m[1] : undefined;
}

/**
 * Check an event against the schema and build the line to write.
 * @param {string} shop
 * @param {object} event - { type, boardRef?, listRef?, productId?, variantId?, sessionId?, meta? }
 * @param {{ client?: boolean }} [o] - client: came from the pixel/proxy ingest
 * @returns {object|null} null when dropped
 */
export function sanitizeEvent(shop, event, { client = false } = {}) {
  if (!event || typeof event !== "object") return null;
  const spec = EVENT_SCHEMA[event.type];
  if (!spec) {
    log.debug("analytics.dropped", { reason: "unknown_type", type: String(event.type).slice(0, 40) });
    return null;
  }
  if (client && !spec.client) {
    log.debug("analytics.dropped", { reason: "server_only_type", type: event.type });
    return null;
  }
  if (typeof shop !== "string" || !SHOP_RE.test(shop)) return null;

  const line = { ts: new Date().toISOString(), shop, type: event.type, source: client ? "client" : "server" };
  if (SCHEMA_CHECKS.ref(event.boardRef)) line.boardRef = event.boardRef;
  if (SCHEMA_CHECKS.ref(event.listRef)) line.listRef = event.listRef;
  const productId = toNumericId(event.productId);
  if (event.productId != null && productId) line.productId = productId;
  const variantId = toNumericId(event.variantId);
  if (event.variantId != null && variantId) line.variantId = variantId;
  // Session: a server-side hash; only a short prefix is kept
  if (typeof event.sessionId === "string" && /^[a-f0-9]{16,}$/.test(event.sessionId)) {
    line.sessionId = event.sessionId.slice(0, SESSION_ID_LENGTH);
  }

  const meta = {};
  for (const [key, check] of Object.entries(spec.meta)) {
    const v = event.meta?.[key];
    if (v !== undefined && check(v) && !unsafe(v)) meta[key] = v;
  }
  if (Object.keys(meta).length) line.meta = meta;

  // Last guard: nothing token- or email-like anywhere
  for (const [k, v] of Object.entries(line)) {
    if (k !== "ts" && k !== "shop" && unsafe(v)) delete line[k];
  }
  return line;
}

// ---------------------------------------------------------------------------
// Log driver
// ---------------------------------------------------------------------------

function file() {
  return path.join(opts.dir, "events.log");
}

async function rotate() {
  const base = file();
  await fsp.rm(`${base}.${KEEP_FILES - 1}`, { force: true });
  for (let i = KEEP_FILES - 2; i >= 1; i--) {
    await fsp.rename(`${base}.${i}`, `${base}.${i + 1}`).catch(() => {});
  }
  await fsp.rename(base, `${base}.1`).catch(() => {});
}

async function append(text) {
  await fsp.mkdir(opts.dir, { recursive: true });
  if (fileSize === null) fileSize = await fsp.stat(file()).then((s) => s.size, () => 0);
  const bytes = Buffer.byteLength(text);
  if (fileSize > 0 && fileSize + bytes > opts.rotateBytes) {
    await rotate();
    fileSize = 0;
  }
  await fsp.appendFile(file(), text);
  fileSize += bytes;
}

function writeLog(lines) {
  const text = lines.map((l) => JSON.stringify(l) + "\n").join("");
  try {
    opts.stdout(text);
  } catch {
    // stdout unavailable
  }
  // Writes are serialized so rotation and size stay correct
  chain = chain.then(() => append(text)).catch((err) => {
    log.warn("analytics.write_failed", { code: err?.code || "unknown" });
  });
}

// ---------------------------------------------------------------------------
// Pipeline driver (stub until H14)
// ---------------------------------------------------------------------------

function pipelineConfigured() {
  return !!(process.env.ANALYTICS_PIPELINE_URL && process.env.ANALYTICS_PIPELINE_SECRET);
}

function writePipeline(lines) {
  if (!pipelineConfigured()) {
    if (!pipelineWarned) {
      pipelineWarned = true;
      log.warn("analytics.pipeline_not_configured", { fallback: "log" });
    }
    return writeLog(lines);
  }
  // TODO(H14): buffer and send batches to ANALYTICS_PIPELINE_URL (secret in a header, never logged).
  // Until then the lines also go to the log driver so nothing is lost.
  return writeLog(lines);
}

function emit(lines) {
  if (!lines.length) return;
  if ((process.env.ANALYTICS_DRIVER || "log") === "pipeline") writePipeline(lines);
  else writeLog(lines);
}

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Track one server event. Never throws.
 * @returns {boolean} true when the event was accepted
 */
export function track(shop, event) {
  try {
    const line = sanitizeEvent(shop, event);
    if (!line) return false;
    emit([line]);
    return true;
  } catch (err) {
    log.warn("analytics.track_failed", { code: err?.code || "unknown" });
    return false;
  }
}

/**
 * Track several events (client: from the pixel/proxy ingest). Never throws.
 * @returns {number} events accepted
 */
export function trackMany(shop, events, { client = false } = {}) {
  try {
    const lines = (Array.isArray(events) ? events : []).map((e) => sanitizeEvent(shop, e, { client })).filter(Boolean);
    emit(lines);
    return lines.length;
  } catch (err) {
    log.warn("analytics.track_failed", { code: err?.code || "unknown" });
    return 0;
  }
}

/** Wait for pending file writes (tests, shutdown). */
export function flushAnalytics() {
  return chain;
}

// ---------------------------------------------------------------------------
// Read side: no event store until BigQuery (H14)
// ---------------------------------------------------------------------------

const NOT_CONNECTED = Object.freeze({ available: false, reason: "connect_bigquery" });

export const analyticsRead = {
  /** Event counts by type in a period. */
  counts: async () => NOT_CONNECTED,
  /** Latest events. */
  recent: async () => NOT_CONNECTED,
  /** Date of the first tracking event. */
  firstEventDate: async () => NOT_CONNECTED,
};

// Test hooks
export const __test = {
  setOptions(o) {
    Object.assign(opts, o);
    fileSize = null;
  },
  resetPipelineWarning() {
    pipelineWarned = false;
  },
  fileExists: (p) => fs.existsSync(p),
};
