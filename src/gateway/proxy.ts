/**
 * Upstream proxy — forwards JSON-RPC requests to a configured MCP server.
 *
 * Uses undici (Node's built-in HTTP client) for requests. The upstream URL
 * is passed in per-call so the gateway can support multiple upstreams later.
 *
 * Error handling: network failures and non-2xx responses are caught and
 * returned as structured RPC errors rather than crashing the gateway.
 */

import { request } from "undici";
import type { RpcRequest, RpcResponse } from "../types.js";

const DEFAULT_TIMEOUT_MS = 30_000;

export async function proxyToUpstream(
  rpcRequest: RpcRequest,
  upstreamUrl: string,
): Promise<RpcResponse> {
  try {
    const { statusCode, body } = await request(upstreamUrl, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(rpcRequest),
      headersTimeout: DEFAULT_TIMEOUT_MS,
      bodyTimeout: DEFAULT_TIMEOUT_MS,
    });

    const responseText = await body.text();

    if (statusCode < 200 || statusCode >= 300) {
      return {
        id: rpcRequest.id,
        error: {
          code: "UPSTREAM_ERROR",
          message: `Upstream returned HTTP ${statusCode}: ${responseText.slice(0, 200)}`,
        },
      };
    }

    const parsed = JSON.parse(responseText);
    return {
      id: rpcRequest.id,
      result: parsed.result ?? parsed,
    };
  } catch (err) {
    return {
      id: rpcRequest.id,
      error: {
        code: "UPSTREAM_UNREACHABLE",
        message: `Failed to reach upstream at ${upstreamUrl}: ${(err as Error).message}`,
      },
    };
  }
}
