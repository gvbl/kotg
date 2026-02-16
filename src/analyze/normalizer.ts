/**
 * Argument normalizer and fingerprinter for the condensation loop.
 *
 * The goal is to produce a stable, deterministic fingerprint from tool-call
 * arguments so that "effectively the same" calls cluster together even when
 * noisy fields (timestamps, request IDs, tokens) differ between invocations.
 *
 * Normalization rules (applied recursively):
 *   1. Remove keys likely to be unique/noisy (timestamps, ids, tokens, hashes).
 *   2. Strings: trim, lowercase, collapse whitespace.
 *   3. Paths/URLs: keep only host + last path segment.
 *   4. Numbers: bucket into ranges (0, 1-9, 10-99, 100+, negatives mirrored).
 *   5. Large blobs (>500 chars): replaced with "[blob]".
 *   6. Values that look like UUIDs or long hex hashes: stripped.
 *   7. Object keys are sorted for deterministic serialization.
 */

import { createHash } from "node:crypto";

// ── Noisy-key detection ─────────────────────────────────────────────

/** Keys that are almost certainly unique per-call and carry no semantic value
 *  for clustering purposes. Checked case-insensitively. */
const NOISY_KEYS = new Set([
  "timestamp", "time", "date", "datetime", "createdat", "created_at",
  "updatedat", "updated_at", "deletedat", "deleted_at",
  "id", "uuid", "guid", "requestid", "request_id", "correlationid",
  "correlation_id", "messageid", "message_id",
  "token", "accesstoken", "access_token", "refreshtoken", "refresh_token",
  "apikey", "api_key", "secret", "password", "credential",
  "hash", "checksum", "digest", "nonce", "signature",
  "session", "sessionid", "session_id",
  "trace", "traceid", "trace_id", "spanid", "span_id",
  "cursor", "offset", "page_token", "pagetoken", "nexttoken",
]);

/** Max string length before we consider it a large blob. */
const BLOB_THRESHOLD = 500;

// ── Value-level normalizers ─────────────────────────────────────────

/** Returns true if a string value looks like a UUID or long hex hash. */
function looksLikeId(value: unknown): boolean {
  if (typeof value !== "string") return false;
  // Standard UUID: 8-4-4-4-12 hex digits
  if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)) return true;
  // Long hex string (16+ chars, hash-like)
  if (/^[0-9a-f]{16,}$/i.test(value)) return true;
  return false;
}

/**
 * Normalize a single value for fingerprinting.
 *
 * - Strings: trim → lowercase → collapse whitespace → URL/path normalization
 * - Numbers: bucket into human-readable ranges
 * - Arrays/Objects: recurse
 * - Nulls/booleans: pass through
 */
function normalizeValue(value: unknown): unknown {
  if (value === null || value === undefined) return null;

  if (typeof value === "string") {
    // Large strings → placeholder
    if (value.length > BLOB_THRESHOLD) return "[blob]";

    // Trim, lowercase, collapse whitespace
    let s = value.trim().toLowerCase().replace(/\s+/g, " ");

    // Try URL normalization: keep host + last path segment
    try {
      const url = new URL(s);
      const segments = url.pathname.split("/").filter(Boolean);
      const lastSegment = segments.length > 0 ? segments[segments.length - 1] : "";
      return `${url.host}/${lastSegment}`;
    } catch {
      // Not a URL — check if it looks like a file path
      if (s.includes("/") || s.includes("\\")) {
        const segments = s.split(/[/\\]/).filter(Boolean);
        if (segments.length > 1) {
          return segments[segments.length - 1];
        }
      }
    }

    return s;
  }

  if (typeof value === "number") {
    // Bucket numbers into human-readable ranges
    if (value === 0) return "0";
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value > 0 ? "+Inf" : "-Inf";
    if (value >= 1 && value <= 9) return "1-9";
    if (value >= 10 && value <= 99) return "10-99";
    if (value >= 100) return "100+";
    if (value <= -1 && value >= -9) return "-1--9";
    if (value <= -10 && value >= -99) return "-10--99";
    if (value <= -100) return "-100-";
    // Fractional values between -1 and 1 (non-zero)
    return "0.x";
  }

  if (typeof value === "boolean") return value;

  if (Array.isArray(value)) {
    return value.map(normalizeValue);
  }

  if (typeof value === "object") {
    return normalizeArgs(value as Record<string, unknown>);
  }

  return String(value);
}

// ── Public API ──────────────────────────────────────────────────────

/**
 * Normalize a tool-call arguments object for clustering.
 *
 * Strips noisy/unique keys, normalizes values, and sorts keys so that
 * structurally-equivalent argument sets produce identical output.
 */
export function normalizeArgs(args: Record<string, unknown>): Record<string, unknown> {
  const result: Record<string, unknown> = {};

  // Sort keys for deterministic output
  const sortedKeys = Object.keys(args).sort();

  for (const key of sortedKeys) {
    const lowerKey = key.toLowerCase();

    // Strip noisy keys
    if (NOISY_KEYS.has(lowerKey)) continue;

    const value = args[key];

    // Strip values that look like UUIDs/hashes even if the key isn't in NOISY_KEYS
    if (looksLikeId(value)) continue;

    // Large string values → placeholder
    if (typeof value === "string" && value.length > BLOB_THRESHOLD) {
      result[key] = "[blob]";
      continue;
    }

    result[key] = normalizeValue(value);
  }

  return result;
}

/**
 * Compute a stable, deterministic fingerprint of (toolName, normalizedArgs).
 *
 * Returns a 12-character hex string (truncated SHA-256). Two calls with the
 * same toolName and the same normalizedArgs will always produce the same
 * fingerprint. The fingerprint is short enough to use as a human-readable
 * cluster identifier suffix.
 */
export function fingerprint(toolName: string, normalizedArgs: Record<string, unknown>): string {
  const input = JSON.stringify({ tool: toolName, args: normalizedArgs });
  return createHash("sha256").update(input).digest("hex").slice(0, 12);
}
