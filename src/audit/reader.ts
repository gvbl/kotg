/**
 * Audit reader — reads and filters JSONL audit log records.
 *
 * Used by the CLI `kotg tail` command to inspect recent gateway activity.
 */

import { readFileSync, existsSync } from "node:fs";
import type { AuditRecord } from "../types.js";

export function readAuditLog(logPath: string): AuditRecord[] {
  if (!existsSync(logPath)) return [];

  const content = readFileSync(logPath, "utf-8").trim();
  if (content.length === 0) return [];

  return content
    .split("\n")
    .map((line, i) => {
      try {
        return JSON.parse(line) as AuditRecord;
      } catch {
        // Malformed line — skip it rather than crashing. Log corruption
        // shouldn't break the CLI.
        console.error(`Warning: skipping malformed audit line ${i + 1}`);
        return null;
      }
    })
    .filter((r): r is AuditRecord => r !== null);
}

export function tailAuditLog(logPath: string, n: number): AuditRecord[] {
  const all = readAuditLog(logPath);
  return all.slice(-n);
}

export function formatAuditRecord(record: AuditRecord): string {
  const status = record.allowed ? "ALLOW" : "DENY ";
  const route = record.routedTo.padEnd(8);
  const duration = `${record.durationMs}ms`.padStart(6);
  const rule = record.ruleId ? ` [${record.ruleId}]` : "";
  return `${record.timestamp}  ${status}  ${route}  ${duration}  ${record.toolName}${rule}`;
}
