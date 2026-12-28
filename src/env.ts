export interface AppEnv {
  ENVIRONMENT?: string;
  API_KEY?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  STRIPE_SECRET_KEY?: string;
  STRIPE_WEBHOOK_SECRET?: string;
  STRIPE_WEBHOOK_TOLERANCE_SECONDS?: string;
  CHECKOUT_SUCCESS_URL?: string;
  CHECKOUT_CANCEL_URL?: string;
}

/** Documented local-only fallback. Never used when ENVIRONMENT is not development. */
export const LOCAL_DEV_API_KEY = "local-dev-api-key";

export const DEFAULT_WEBHOOK_TOLERANCE_SECONDS = 300;

export function resolveApiKey(env: AppEnv): string | undefined {
  if (env.API_KEY && env.API_KEY.trim().length > 0) {
    return env.API_KEY;
  }
  if ((env.ENVIRONMENT ?? "development") === "development") {
    return LOCAL_DEV_API_KEY;
  }
  return undefined;
}

export function resolveWebhookToleranceSeconds(env: AppEnv): number {
  const raw = env.STRIPE_WEBHOOK_TOLERANCE_SECONDS;
  if (!raw) {
    return DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  }
  const parsed = Number.parseInt(raw, 10);
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return DEFAULT_WEBHOOK_TOLERANCE_SECONDS;
  }
  return parsed;
}

export function resolveCheckoutUrls(env: AppEnv): { successUrl: string; cancelUrl: string } {
  return {
    successUrl: env.CHECKOUT_SUCCESS_URL ?? "https://example.com/checkout/success",
    cancelUrl: env.CHECKOUT_CANCEL_URL ?? "https://example.com/checkout/cancel",
  };
}

export function isSupabaseConfigured(env: AppEnv): boolean {
  return Boolean(env.SUPABASE_URL?.trim() && env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

export function stripeMode(env: AppEnv): "mock" | "sandbox" {
  return env.STRIPE_SECRET_KEY?.trim() ? "sandbox" : "mock";
}
