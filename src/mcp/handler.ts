import { AppError, jsonError } from "../errors";
import {
  jsonRpcRequestSchema,
  mcpInitializeParamsSchema,
  mcpToolsCallParamsSchema,
  zodDetails,
} from "../schemas";
import type { IntakeService } from "../domain/intake-service";
import type { StorageAdapter } from "../storage/types";
import { callMcpTool, MCP_TOOLS } from "./tools";

const SUPPORTED_PROTOCOL_VERSIONS = ["2025-03-26", "2024-11-05"] as const;
const LATEST_PROTOCOL_VERSION = SUPPORTED_PROTOCOL_VERSIONS[0];

export interface JsonRpcSuccess {
  jsonrpc: "2.0";
  id: string | number | null;
  result: unknown;
}

export interface JsonRpcFailure {
  jsonrpc: "2.0";
  id: string | number | null;
  error: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export async function handleMcpPost(options: {
  request: Request;
  service: IntakeService;
  storage: StorageAdapter;
}): Promise<Response> {
  const contentType = options.request.headers.get("Content-Type") ?? "";
  if (!contentType.toLowerCase().includes("application/json")) {
    return jsonError(415, "validation_error", "MCP requests must use Content-Type: application/json");
  }

  const accept = options.request.headers.get("Accept");
  if (accept && !acceptsJsonOrSse(accept)) {
    return jsonError(
      406,
      "not_acceptable",
      "Accept header must include application/json or text/event-stream",
    );
  }

  let payload: unknown;
  try {
    payload = await options.request.json();
  } catch {
    return jsonRpcHttp({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32700, message: "Parse error" },
    });
  }

  if (Array.isArray(payload)) {
    return jsonRpcHttp({
      jsonrpc: "2.0",
      id: null,
      error: { code: -32600, message: "JSON-RPC batches are not supported" },
    });
  }

  const parsed = jsonRpcRequestSchema.safeParse(payload);
  if (!parsed.success) {
    return jsonRpcHttp({
      jsonrpc: "2.0",
      id: readId(payload),
      error: {
        code: -32600,
        message: "Invalid Request",
        data: zodDetails(parsed.error),
      },
    });
  }

  const message = parsed.data;
  const isNotification = message.id === undefined;

  if (isNotification) {
    if (message.method === "notifications/initialized" || message.method === "notifications/cancelled") {
      return new Response(null, { status: 202 });
    }
    return new Response(null, { status: 202 });
  }

  const id = message.id ?? null;

  try {
    switch (message.method) {
      case "initialize": {
        const params = mcpInitializeParamsSchema.safeParse(message.params ?? {});
        if (!params.success) {
          return jsonRpcHttp({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: "Invalid params",
              data: zodDetails(params.error),
            },
          });
        }
        const requested = params.data.protocolVersion;
        const protocolVersion = SUPPORTED_PROTOCOL_VERSIONS.includes(
          requested as (typeof SUPPORTED_PROTOCOL_VERSIONS)[number],
        )
          ? requested
          : LATEST_PROTOCOL_VERSION;
        return jsonRpcHttp({
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion,
            capabilities: { tools: { listChanged: false } },
            serverInfo: { name: "agentic-intake-mcp", version: "1.0.0" },
            instructions:
              "Field-service intake tools. Create an intake, check status, list open work, then create a sandbox checkout.",
          },
        });
      }
      case "ping":
        return jsonRpcHttp({ jsonrpc: "2.0", id, result: {} });
      case "tools/list":
        return jsonRpcHttp({
          jsonrpc: "2.0",
          id,
          result: { tools: MCP_TOOLS },
        });
      case "tools/call": {
        const params = mcpToolsCallParamsSchema.safeParse(message.params ?? {});
        if (!params.success) {
          return jsonRpcHttp({
            jsonrpc: "2.0",
            id,
            error: {
              code: -32602,
              message: "Invalid params",
              data: zodDetails(params.error),
            },
          });
        }
        const result = await callMcpTool({
          name: params.data.name,
          args: params.data.arguments,
          service: options.service,
          storage: options.storage,
        });
        return jsonRpcHttp({ jsonrpc: "2.0", id, result });
      }
      default:
        return jsonRpcHttp({
          jsonrpc: "2.0",
          id,
          error: { code: -32601, message: `Method not found: ${message.method}` },
        });
    }
  } catch (error) {
    const messageText = error instanceof AppError ? error.message : "Internal error";
    return jsonRpcHttp({
      jsonrpc: "2.0",
      id,
      error: { code: -32603, message: messageText },
    });
  }
}

function jsonRpcHttp(body: JsonRpcSuccess | JsonRpcFailure): Response {
  return Response.json(body, {
    status: 200,
    headers: {
      "Content-Type": "application/json",
    },
  });
}

function acceptsJsonOrSse(accept: string): boolean {
  const value = accept.toLowerCase();
  return value.includes("application/json") || value.includes("text/event-stream") || value.includes("*/*");
}

function readId(payload: unknown): string | number | null {
  if (payload && typeof payload === "object" && "id" in payload) {
    const id = (payload as { id: unknown }).id;
    if (typeof id === "string" || typeof id === "number" || id === null) {
      return id;
    }
  }
  return null;
}
