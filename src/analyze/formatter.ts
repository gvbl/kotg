/**
 * Console table formatter for cluster analysis output.
 *
 * Produces a human-readable table showing the top clusters from the
 * condensation analysis, with candidate markers for actionable patterns.
 */

import type { Cluster } from "../types.js";

/**
 * Format clusters as a console-friendly table.
 *
 * Example output:
 *   CLUSTER   TOOL NAME       COUNT  LAST SEEN             VARIANCE  CANDIDATE
 *   c0        search.query       12  2026-02-16T10:30:00Z     0.08  ✓
 *   c1        github.pr.list      7  2026-02-16T09:15:00Z     0.14  ✓
 *   c2        slack.post          3  2026-02-16T08:00:00Z     0.00
 */
export function formatClusters(clusters: Cluster[]): string {
  if (clusters.length === 0) {
    return "No upstream tool-call clusters found in the audit log.\n" +
      "Run some tool calls through the gateway first, then try again.";
  }

  // Column headers
  const header = [
    "CLUSTER".padEnd(10),
    "TOOL NAME".padEnd(28),
    "COUNT".padStart(6),
    "LAST SEEN".padEnd(22),
    "VARIANCE".padStart(9),
    "CANDIDATE",
  ].join("  ");

  const separator = "-".repeat(header.length);

  const rows = clusters.map((c) => {
    const candidate = c.candidate ? "yes" : "";
    const lastSeen = c.lastSeen.length > 20
      ? c.lastSeen.slice(0, 20)
      : c.lastSeen;

    return [
      c.clusterId.padEnd(10),
      c.toolName.padEnd(28),
      String(c.count).padStart(6),
      lastSeen.padEnd(22),
      c.varianceScore.toFixed(2).padStart(9),
      candidate,
    ].join("  ");
  });

  return [separator, header, separator, ...rows, separator].join("\n");
}
