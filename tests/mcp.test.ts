import { describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson, SAMPLE_INTAKE } from "./helpers";

interface JsonRpcResponse {
  jsonrpc: string;
  id: number | string | null;
  result?: Record<string, unknown>;
  error?: { code: number; message: string };
}

async function mcp(
  app: ReturnType<typeof createTestApp>["app"],
  env: ReturnType<typeof createTestApp>["env"],
  body: unknown,
  headers?: Record<string, string>,
) {
  return app.request(
    "/mcp",
    {
      method: "POST",
      headers: authHeaders({
        Accept: "application/json, text/event-stream",
        ...headers,
      }),
      body: JSON.stringify(body),
    },
    env,
  );
}

describe("MCP JSON-RPC lifecycle", () => {
  it("rejects unauthenticated MCP calls", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/mcp",
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } }),
      },
      env,
    );
    expect(response.status).toBe(401);
  });

  it("initializes and returns server capabilities", async () => {
    const { app, env } = createTestApp();
    const response = await mcp(app, env, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-03-26",
        capabilities: {},
        clientInfo: { name: "test-client", version: "1.0.0" },
      },
    });
    expect(response.status).toBe(200);
    const body = await readJson<JsonRpcResponse>(response);
    expect(body.result?.protocolVersion).toBe("2025-03-26");
    expect(body.result?.serverInfo).toEqual({ name: "agentic-intake-mcp", version: "1.0.0" });
    expect(body.result?.capabilities).toEqual({ tools: { listChanged: false } });
  });

  it("accepts notifications/initialized with 202", async () => {
    const { app, env } = createTestApp();
    const response = await mcp(app, env, {
      jsonrpc: "2.0",
      method: "notifications/initialized",
    });
    expect(response.status).toBe(202);
  });

  it("lists the four intake tools", async () => {
    const { app, env } = createTestApp();
    const response = await mcp(app, env, { jsonrpc: "2.0", id: 2, method: "tools/list" });
    const body = await readJson<JsonRpcResponse>(response);
    const tools = body.result?.tools as Array<{ name: string }>;
    expect(tools.map((tool) => tool.name)).toEqual([
      "create_intake_request",
      "get_intake_status",
      "list_open_intakes",
      "create_sandbox_checkout",
    ]);
  });

  it("creates an intake, reads status, lists open work, and starts checkout", async () => {
    const { app, env } = createTestApp();

    const created = await mcp(app, env, {
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: { name: "create_intake_request", arguments: SAMPLE_INTAKE },
    });
    const createdBody = await readJson<JsonRpcResponse>(created);
    const createdResult = createdBody.result as { isError: boolean; content: Array<{ text: string }> };
    expect(createdResult.isError).toBe(false);
    const intake = JSON.parse(createdResult.content[0]!.text) as { data: { id: string; status: string } };
    expect(intake.data.status).toBe("quoted");

    const status = await mcp(app, env, {
      jsonrpc: "2.0",
      id: 4,
      method: "tools/call",
      params: { name: "get_intake_status", arguments: { intakeId: intake.data.id } },
    });
    const statusBody = await readJson<JsonRpcResponse>(status);
    const statusResult = statusBody.result as { content: Array<{ text: string }> };
    expect(JSON.parse(statusResult.content[0]!.text).data.id).toBe(intake.data.id);

    const listed = await mcp(app, env, {
      jsonrpc: "2.0",
      id: 5,
      method: "tools/call",
      params: { name: "list_open_intakes", arguments: { limit: 10 } },
    });
    const listedBody = await readJson<JsonRpcResponse>(listed);
    const listedResult = listedBody.result as { content: Array<{ text: string }> };
    expect(JSON.parse(listedResult.content[0]!.text).data).toHaveLength(1);

    const checkout = await mcp(app, env, {
      jsonrpc: "2.0",
      id: 6,
      method: "tools/call",
      params: { name: "create_sandbox_checkout", arguments: { intakeId: intake.data.id } },
    });
    const checkoutBody = await readJson<JsonRpcResponse>(checkout);
    const checkoutResult = checkoutBody.result as { isError: boolean; content: Array<{ text: string }> };
    expect(checkoutResult.isError).toBe(false);
    const session = JSON.parse(checkoutResult.content[0]!.text) as {
      data: { stripeSessionId: string; checkoutUrl: string };
    };
    expect(session.data.stripeSessionId.startsWith("cs_test_mock_")).toBe(true);
    expect(session.data.checkoutUrl).toContain("https://checkout.stripe.test/");
  });

  it("returns a tool error for invalid arguments", async () => {
    const { app, env } = createTestApp();
    const response = await mcp(app, env, {
      jsonrpc: "2.0",
      id: 7,
      method: "tools/call",
      params: { name: "create_intake_request", arguments: { customerEmail: "not-an-email" } },
    });
    const body = await readJson<JsonRpcResponse>(response);
    const result = body.result as { isError: boolean };
    expect(result.isError).toBe(true);
  });

  it("returns method-not-found for unknown JSON-RPC methods", async () => {
    const { app, env } = createTestApp();
    const response = await mcp(app, env, { jsonrpc: "2.0", id: 8, method: "resources/list" });
    const body = await readJson<JsonRpcResponse>(response);
    expect(body.error?.code).toBe(-32601);
  });

  it("returns 405 for GET /mcp", async () => {
    const { app, env } = createTestApp();
    const response = await app.request("/mcp", { method: "GET", headers: authHeaders() }, env);
    expect(response.status).toBe(405);
  });
});
