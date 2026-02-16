/**
 * Clustering engine for the condensation loop.
 *
 * Groups audit records into clusters by (toolName, normalizedArgsFingerprint).
 * Each cluster represents a repeated pattern of tool usage that might be
 * worth converting into a local recipe.
 *
 * Clustering strategy:
 *   1. Filter to upstream-routed, allowed records (recipe calls are already
 *      local; denied calls aren't useful patterns).
 *   2. For each record, normalize its args and compute a fingerprint.
 *   3. Group by (toolName, fingerprint).
 *   4. Compute a variance score per cluster:
 *        varianceScore = 1 - (mostCommonRawArgsCount / totalCount)
 *      So 0 = all raw args identical (perfect repetition),
 *      approaching 1 = every call has unique raw args.
 *   5. Mark as candidate if count >= threshold AND varianceScore <= threshold.
 */

import type { AuditRecord, Cluster } from "../types.js";
import { normalizeArgs, fingerprint } from "./normalizer.js";

// ── Options ─────────────────────────────────────────────────────────

export interface ClusterOptions {
  /** Minimum number of calls to qualify as candidate. Default: 5. */
  countThreshold?: number;
  /** Maximum variance score to qualify as candidate. Default: 0.25. */
  varianceThreshold?: number;
}

// ── Internal bucket used during aggregation ─────────────────────────

interface ClusterBucket {
  toolName: string;
  fp: string;
  normalizedArgs: Record<string, unknown>;
  records: AuditRecord[];
  rawArgsSamples: Record<string, unknown>[];
  /** Maps paramsHash → count of records with that hash. */
  rawArgsHashCounts: Map<string, number>;
  lastSeen: string;
}

// ── Public API ──────────────────────────────────────────────────────

/**
 * Cluster audit records by (toolName, normalizedArgsFingerprint).
 *
 * Records without a `params` field are clustered by toolName + paramsHash
 * instead (graceful degradation for audit records from before condensation
 * was added).
 *
 * Returns clusters sorted by count descending (busiest first).
 */
export function clusterAuditRecords(
  records: AuditRecord[],
  opts: ClusterOptions = {},
): Cluster[] {
  const countThreshold = opts.countThreshold ?? 5;
  const varianceThreshold = opts.varianceThreshold ?? 0.25;

  // Only upstream-routed allowed calls are candidates for becoming recipes.
  // Recipe calls are already local; denied calls are blocked by policy.
  const relevant = records.filter(
    (r) => r.routedTo === "upstream" && r.allowed,
  );

  const buckets = new Map<string, ClusterBucket>();

  for (const record of relevant) {
    let fp: string;
    let normArgs: Record<string, unknown>;

    if (record.params && typeof record.params === "object") {
      // Full params available — normalize and fingerprint
      normArgs = normalizeArgs(record.params);
      fp = fingerprint(record.toolName, normArgs);
    } else {
      // Fallback: use paramsHash directly as the fingerprint
      fp = record.paramsHash;
      normArgs = {};
    }

    const key = `${record.toolName}::${fp}`;

    if (!buckets.has(key)) {
      buckets.set(key, {
        toolName: record.toolName,
        fp,
        normalizedArgs: normArgs,
        records: [],
        rawArgsSamples: [],
        rawArgsHashCounts: new Map(),
        lastSeen: record.timestamp,
      });
    }

    const bucket = buckets.get(key)!;
    bucket.records.push(record);

    // Track raw-args diversity for variance scoring
    const rawHash = record.paramsHash;
    bucket.rawArgsHashCounts.set(
      rawHash,
      (bucket.rawArgsHashCounts.get(rawHash) ?? 0) + 1,
    );

    // Keep up to 5 sample raw args for fixture generation
    if (record.params && bucket.rawArgsSamples.length < 5) {
      bucket.rawArgsSamples.push(record.params);
    }

    // Update lastSeen to the most recent timestamp
    if (record.timestamp > bucket.lastSeen) {
      bucket.lastSeen = record.timestamp;
    }
  }

  // Convert buckets to clusters, sorted by count descending
  const sortedBuckets = [...buckets.values()].sort(
    (a, b) => b.records.length - a.records.length,
  );

  return sortedBuckets.map((bucket, index) => {
    const count = bucket.records.length;

    // Variance score: what fraction of calls are NOT the dominant raw-args pattern?
    // 0 = all identical, approaching 1 = all unique.
    const maxHashCount = Math.max(...bucket.rawArgsHashCounts.values());
    const varianceScore =
      count > 0 ? Math.round((1 - maxHashCount / count) * 100) / 100 : 0;

    return {
      clusterId: `c${index}`,
      toolName: bucket.toolName,
      count,
      lastSeen: bucket.lastSeen,
      varianceScore,
      candidate: count >= countThreshold && varianceScore <= varianceThreshold,
      fingerprint: bucket.fp,
      normalizedArgs: bucket.normalizedArgs,
      sampleArgs: bucket.rawArgsSamples,
    };
  });
}
