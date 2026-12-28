import { describe, expect, it } from "vitest";
import { SupabaseStorageAdapter } from "../src/storage/supabase";

describe("Supabase storage adapter", () => {
  it("maps PostgREST intake rows into domain records", async () => {
    const calls: Array<{ url: string; method: string }> = [];
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method ?? "GET" });
      return Response.json([
        {
          id: "11111111-1111-4111-8111-111111111111",
          source: "rest",
          status: "quoted",
          customer_name: "Alex Rivera",
          customer_email: "alex.rivera@example.com",
          customer_phone: null,
          service_type: "hvac_maintenance",
          site_address: "100 Industrial Way, Springfield",
          description: "Seasonal inspection",
          natural_language: null,
          priority: "normal",
          preferred_window: null,
          quote_amount_cents: 18900,
          currency: "usd",
          created_at: "2026-06-01T12:00:00.000Z",
          updated_at: "2026-06-01T12:00:00.000Z",
        },
      ]);
    };

    const adapter = new SupabaseStorageAdapter(
      "https://example.supabase.co",
      "service-role-test-key",
      fetchImpl,
    );
    const intake = await adapter.getIntake("11111111-1111-4111-8111-111111111111");
    expect(intake?.customerEmail).toBe("alex.rivera@example.com");
    expect(intake?.quoteAmountCents).toBe(18900);
    expect(calls[0]?.url).toContain("/rest/v1/intake_requests?id=eq.");
    expect(calls[0]?.method).toBe("GET");
  });

  it("treats a unique webhook insert conflict as a duplicate", async () => {
    const fetchImpl: typeof fetch = async () => new Response("conflict", { status: 409 });
    const adapter = new SupabaseStorageAdapter(
      "https://example.supabase.co",
      "service-role-test-key",
      fetchImpl,
    );
    const result = await adapter.insertWebhookEvent({
      id: "evt_dup",
      type: "checkout.session.completed",
      payload: {},
      processedAt: "2026-06-01T12:00:00.000Z",
      createdAt: "2026-06-01T12:00:00.000Z",
    });
    expect(result).toBe("duplicate");
  });
});
