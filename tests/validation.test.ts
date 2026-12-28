import { describe, expect, it } from "vitest";
import { authHeaders, createTestApp, readJson } from "./helpers";

describe("Zod validation", () => {
  it("returns a structured envelope for invalid REST intake payloads", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/api/intakes",
      {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ customerEmail: "bad", description: "x" }),
      },
      env,
    );
    expect(response.status).toBe(400);
    const body = await readJson<{ error: { code: string; details: Array<{ path: string }> } }>(response);
    expect(body.error.code).toBe("validation_error");
    expect(body.error.details.length).toBeGreaterThan(0);
  });

  it("returns invalid_json for a non-JSON body", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/api/intakes",
      { method: "POST", headers: authHeaders(), body: "not-json" },
      env,
    );
    expect(response.status).toBe(400);
    const body = await readJson<{ error: { code: string } }>(response);
    expect(body.error.code).toBe("invalid_json");
  });

  it("rejects an invalid intake id path parameter", async () => {
    const { app, env } = createTestApp();
    const response = await app.request("/api/intakes/not-a-uuid", { headers: authHeaders() }, env);
    expect(response.status).toBe(400);
  });

  it("accepts a natural-language intake when an email is present", async () => {
    const { app, env } = createTestApp();
    const response = await app.request(
      "/api/intakes",
      {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({
          naturalLanguage:
            "Contact: Jordan Hale. Email jordan.hale@example.com. Need HVAC service at 42 Market Street tomorrow morning.",
        }),
      },
      env,
    );
    expect(response.status).toBe(201);
    const body = await readJson<{ data: { serviceType: string; customerEmail: string } }>(response);
    expect(body.data.serviceType).toBe("hvac_maintenance");
    expect(body.data.customerEmail).toBe("jordan.hale@example.com");
  });
});
