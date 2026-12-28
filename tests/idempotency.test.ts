import { describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson, SAMPLE_INTAKE } from "./helpers";

describe("Idempotency", () => {
  it("replays the cached intake response for the same key and payload", async () => {
    const { app, env } = createTestApp();
    const headers = authHeaders({ "Idempotency-Key": "intake-retry-001" });

    const first = await app.request(
      "/api/intakes",
      { method: "POST", headers, body: JSON.stringify(SAMPLE_INTAKE) },
      env,
    );
    const second = await app.request(
      "/api/intakes",
      { method: "POST", headers, body: JSON.stringify(SAMPLE_INTAKE) },
      env,
    );

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get("Idempotent-Replayed")).toBe("true");

    const firstBody = await readJson<{ data: { id: string } }>(first);
    const secondBody = await readJson<{ data: { id: string } }>(second);
    expect(secondBody.data.id).toBe(firstBody.data.id);

    const listed = await app.request("/api/intakes?status=all", { headers: authHeaders() }, env);
    const listedBody = await readJson<{ data: unknown[] }>(listed);
    expect(listedBody.data).toHaveLength(1);
  });

  it("returns 409 when the same intake key is reused with a different payload", async () => {
    const { app, env } = createTestApp();
    const headers = authHeaders({ "Idempotency-Key": "intake-retry-002" });

    const first = await app.request(
      "/api/intakes",
      { method: "POST", headers, body: JSON.stringify(SAMPLE_INTAKE) },
      env,
    );
    expect(first.status).toBe(201);

    const conflict = await app.request(
      "/api/intakes",
      {
        method: "POST",
        headers,
        body: JSON.stringify({ ...SAMPLE_INTAKE, description: "Different scope of work for the same key" }),
      },
      env,
    );
    expect(conflict.status).toBe(409);
    const body = await readJson<{ error: { code: string } }>(conflict);
    expect(body.error.code).toBe("idempotency_conflict");
  });

  it("replays checkout creation and conflicts on payload mismatch", async () => {
    const { app, env } = createTestApp();
    const created = await app.request(
      "/api/intakes",
      { method: "POST", headers: authHeaders(), body: JSON.stringify(SAMPLE_INTAKE) },
      env,
    );
    const intake = await readJson<{ data: { id: string } }>(created);
    const headers = authHeaders({ "Idempotency-Key": "checkout-retry-001" });

    const first = await app.request(
      "/api/checkout",
      { method: "POST", headers, body: JSON.stringify({ intakeId: intake.data.id }) },
      env,
    );
    const second = await app.request(
      "/api/checkout",
      { method: "POST", headers, body: JSON.stringify({ intakeId: intake.data.id }) },
      env,
    );
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(second.headers.get("Idempotent-Replayed")).toBe("true");

    const conflict = await app.request(
      "/api/checkout",
      {
        method: "POST",
        headers,
        body: JSON.stringify({
          intakeId: intake.data.id,
          successUrl: "https://example.com/checkout/other-success",
        }),
      },
      env,
    );
    expect(conflict.status).toBe(409);
  });
});
