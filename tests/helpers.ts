import { createApp, type AppRuntime } from "../src/app";
import { hmacSha256Hex } from "../src/crypto";
import type { AppEnv } from "../src/env";
import { MemoryStorageAdapter } from "../src/storage/memory";
import { createStripeClient } from "../src/stripe/client";

export const TEST_API_KEY = "test-api-key-123456";
export const TEST_WEBHOOK_SECRET = "whsec_test_secret_value";

export const SAMPLE_INTAKE = {
  customerName: "Alex Rivera",
  customerEmail: "alex.rivera@example.com",
  customerPhone: "555-0100",
  serviceType: "hvac_maintenance",
  siteAddress: "100 Industrial Way, Springfield",
  description: "Seasonal rooftop unit inspection and filter replacement",
  priority: "normal",
} as const;

export function createTestRuntime(overrides?: {
  env?: Partial<AppEnv>;
  now?: () => Date;
}): AppRuntime & { storage: MemoryStorageAdapter } {
  const env: AppEnv = {
    ENVIRONMENT: "test",
    API_KEY: TEST_API_KEY,
    STRIPE_WEBHOOK_SECRET: TEST_WEBHOOK_SECRET,
    STRIPE_WEBHOOK_TOLERANCE_SECONDS: "300",
    CHECKOUT_SUCCESS_URL: "https://example.com/checkout/success",
    CHECKOUT_CANCEL_URL: "https://example.com/checkout/cancel",
    ...overrides?.env,
  };
  const storage = new MemoryStorageAdapter();
  return {
    env,
    storage,
    stripe: createStripeClient(env),
    now: overrides?.now,
  };
}

export function createTestApp(overrides?: { env?: Partial<AppEnv>; now?: () => Date }) {
  const runtime = createTestRuntime(overrides);
  return {
    app: createApp(runtime),
    runtime,
    env: runtime.env,
  };
}

export function authHeaders(extra?: Record<string, string>): Record<string, string> {
  return {
    Authorization: `Bearer ${TEST_API_KEY}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

export async function signStripePayload(
  payload: string,
  secret: string,
  timestamp: number,
): Promise<string> {
  const signature = await hmacSha256Hex(secret, `${timestamp}.${payload}`);
  return `t=${timestamp},v1=${signature}`;
}

export async function readJson<T>(response: Response): Promise<T> {
  return (await response.json()) as T;
}
