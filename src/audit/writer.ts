/**
 * Audit writer — appends JSONL records to the audit log file.
 *
 * Each line is a self-contained JSON object. This format is chosen because:
 * - Append-only writes are safe for concurrent access
 * - Easy to tail, grep, and pipe through jq
 * - No framing issues (each line is one record)
 */

import { appendFileSync, mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { createHash } from "node:crypto";
import type { AuditRecord, RoutedTo } from "../types.js";

export class AuditWriter {
  private logPath: string;

  constructor(logPath: string) {
    this.logPath = logPath;
    // Ensure the directory exists on construction so callers don't have to.
    mkdirSync(dirname(logPath), { recursive: true });
  }

  write(record: AuditRecord): void {
    const line = JSON.stringify(record) + "\n";
    appendFileSync(this.logPath, line, "utf-8");
  }

  /**
   * Convenience: build an AuditRecord from common request data and write it.
   */
  log(opts: {
    requestId: string;
    toolName: string;
    allowed: boolean;
    ruleId?: string;
    routedTo: RoutedTo;
    durationMs: number;
    upstreamUrl?: string;
    params: Record<string, unknown>;
    error?: string;
  }): void {
    const paramsHash = createHash("sha256")
      .update(JSON.stringify(opts.params))
      .digest("hex")
      .slice(0, 16); // Truncated — enough for correlation, not a security hash.

    this.write({
      timestamp: new Date().toISOString(),
      requestId: opts.requestId,
      toolName: opts.toolName,
      allowed: opts.allowed,
      ruleId: opts.ruleId,
      routedTo: opts.routedTo,
      durationMs: opts.durationMs,
      upstreamUrl: opts.upstreamUrl,
      paramsHash,
      params: opts.params,
      error: opts.error,
    });
  }
}
