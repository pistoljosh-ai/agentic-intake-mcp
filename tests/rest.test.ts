import { describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson, SAMPLE_INTAKE } from "./helpers";

describe("REST API", () => {
  it("exposes a public health check", async () => {
    const { app, env } = createTestApp();
    const response = await app.request("/health", {}, env);
    expect(response.status).toBe(200);
    const body = await readJson<{ status: string; storage: string; stripe: string }>(response);
    expect(body).toMatchObject({ status: "ok", storage: "memory", stripe: "mock" });
  });

  it("rejects REST calls without a bearer token", async () => {
    const { app, env } = createTestApp();
    const response = await app.request("/api/intakes", { method: "GET" }, env);
    expect(response.status).toBe(401);
    const body = await readJson<{ error: { code: string } }>(response);
    expect(body.error.code).toBe("unauthorized");
  });

  it("rejects REST calls with the wrong API key", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/api/intakes",
      { headers: { Authorization: "Bearer wrong-key" } },
      env,
    );
    expect(response.status).toBe(401);
  });

  it("creates, lists, and fetches an intake", async () => {
    const { app, env } = createTestApp();
    const created = await app.request(
      "/api/intakes",
      { method: "POST", headers: authHeaders(), body: JSON.stringify(SAMPLE_INTAKE) },
      env,
    );
    expect(created.status).toBe(201);
    const createdBody = await readJson<{ data: { id: string; quoteAmountCents: number; status: string } }>(created);
    expect(createdBody.data.status).toBe("quoted");
    expect(createdBody.data.quoteAmountCents).toBe(18900);

    const listed = await app.request("/api/intakes", { headers: authHeaders() }, env);
    expect(listed.status).toBe(200);
    const listedBody = await readJson<{ data: unknown[] }>(listed);
    expect(listedBody.data).toHaveLength(1);

    const fetched = await app.request(`/api/intakes/${createdBody.data.id}`, { headers: authHeaders() }, env);
    expect(fetched.status).toBe(200);
    const fetchedBody = await readJson<{ data: { id: string } }>(fetched);
    expect(fetchedBody.data.id).toBe(createdBody.data.id);
  });

  it("creates a sandbox checkout for a quoted intake", async () => {
    const { app, env } = createTestApp();
    const created = await app.request(
      "/api/intakes",
      { method: "POST", headers: authHeaders(), body: JSON.stringify(SAMPLE_INTAKE) },
      env,
    );
    const intake = await readJson<{ data: { id: string } }>(created);

    const checkout = await app.request(
      "/api/checkout",
      {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ intakeId: intake.data.id }),
      },
      env,
    );
    expect(checkout.status).toBe(201);
    const checkoutBody = await readJson<{ data: { checkoutUrl: string; status: string } }>(checkout);
    expect(checkoutBody.data.status).toBe("open");
    expect(checkoutBody.data.checkoutUrl).toContain("checkout.stripe.test");

    const fetched = await app.request(`/api/intakes/${intake.data.id}`, { headers: authHeaders() }, env);
    const fetchedBody = await readJson<{ data: { status: string } }>(fetched);
    expect(fetchedBody.data.status).toBe("checkout_pending");
  });

  it("returns 404 for an unknown intake id", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/api/intakes/11111111-1111-4111-8111-111111111111",
      { headers: authHeaders() },
      env,
    );
    expect(response.status).toBe(404);
  });
});
