import { describe, expect, it } from "vitest";
import {
  authHeaders,
  createTestApp,
  readJson,
  SAMPLE_INTAKE,
  signStripePayload,
  TEST_WEBHOOK_SECRET,
} from "./helpers";

async function createPaidCandidate(app: ReturnType<typeof createTestApp>["app"], env: ReturnType<typeof createTestApp>["env"]) {
  const created = await app.request(
    "/api/intakes",
    { method: "POST", headers: authHeaders(), body: JSON.stringify(SAMPLE_INTAKE) },
    env,
  );
  const intake = await readJson<{ data: { id: string } }>(created);
  const checkout = await app.request(
    "/api/checkout",
    { method: "POST", headers: authHeaders(), body: JSON.stringify({ intakeId: intake.data.id }) },
    env,
  );
  const session = await readJson<{ data: { stripeSessionId: string } }>(checkout);
  return { intakeId: intake.data.id, sessionId: session.data.stripeSessionId };
}

describe("Stripe webhooks", () => {
  it("accepts a valid signature and marks the intake paid", async () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const { app, env } = createTestApp({ now: () => now });
    const { intakeId, sessionId } = await createPaidCandidate(app, env);

    const payload = JSON.stringify({
      id: "evt_test_completed_001",
      type: "checkout.session.completed",
      data: { object: { id: sessionId, payment_status: "paid" } },
    });
    const timestamp = Math.floor(now.getTime() / 1000);
    const header = await signStripePayload(payload, TEST_WEBHOOK_SECRET, timestamp);

    const response = await app.request(
      "/api/webhooks/stripe",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Stripe-Signature": header },
        body: payload,
      },
      env,
    );
    expect(response.status).toBe(200);
    const body = await readJson<{ received: boolean; duplicate: boolean; handled: boolean }>(response);
    expect(body).toEqual({ received: true, duplicate: false, handled: true });

    const fetched = await app.request(`/api/intakes/${intakeId}`, { headers: authHeaders() }, env);
    const fetchedBody = await readJson<{ data: { status: string } }>(fetched);
    expect(fetchedBody.data.status).toBe("paid");
  });

  it("rejects an invalid signature", async () => {
    const { app, env } = createTestApp();
    const payload = JSON.stringify({
      id: "evt_test_bad_sig",
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_missing" } },
    });
    const response = await app.request(
      "/api/webhooks/stripe",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "Stripe-Signature": "t=1710000000,v1=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
        },
        body: payload,
      },
      env,
    );
    expect(response.status).toBe(400);
    const body = await readJson<{ error: { code: string } }>(response);
    expect(body.error.code).toBe("webhook_invalid");
  });

  it("rejects an expired timestamp outside the tolerance window", async () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const { app, env } = createTestApp({ now: () => now });
    const payload = JSON.stringify({
      id: "evt_test_expired",
      type: "checkout.session.completed",
      data: { object: { id: "cs_test_missing" } },
    });
    const timestamp = Math.floor(now.getTime() / 1000) - 301;
    const header = await signStripePayload(payload, TEST_WEBHOOK_SECRET, timestamp);

    const response = await app.request(
      "/api/webhooks/stripe",
      {
        method: "POST",
        headers: { "Content-Type": "application/json", "Stripe-Signature": header },
        body: payload,
      },
      env,
    );
    expect(response.status).toBe(400);
    const body = await readJson<{ error: { message: string } }>(response);
    expect(body.error.message).toContain("tolerance");
  });

  it("deduplicates a repeated webhook event id", async () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const { app, env } = createTestApp({ now: () => now });
    const { sessionId } = await createPaidCandidate(app, env);
    const payload = JSON.stringify({
      id: "evt_test_duplicate_001",
      type: "checkout.session.completed",
      data: { object: { id: sessionId } },
    });
    const timestamp = Math.floor(now.getTime() / 1000);
    const header = await signStripePayload(payload, TEST_WEBHOOK_SECRET, timestamp);
    const request = {
      method: "POST",
      headers: { "Content-Type": "application/json", "Stripe-Signature": header },
      body: payload,
    };

    const first = await app.request("/api/webhooks/stripe", request, env);
    const second = await app.request("/api/webhooks/stripe", request, env);
    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    const secondBody = await readJson<{ duplicate: boolean; handled: boolean }>(second);
    expect(secondBody.duplicate).toBe(true);
    expect(secondBody.handled).toBe(false);
  });

  it("does not require a bearer token on the webhook route", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/api/webhooks/stripe",
      { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" },
      env,
    );
    expect(response.status).not.toBe(401);
  });
});
