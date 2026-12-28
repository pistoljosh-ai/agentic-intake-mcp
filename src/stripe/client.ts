import { AppError } from "../errors";
import { resolveCheckoutUrls, type AppEnv } from "../env";

export interface CheckoutSessionResult {
  id: string;
  url: string;
  amountCents: number;
  currency: string;
}

export interface CreateCheckoutSessionInput {
  intakeId: string;
  amountCents: number;
  currency: string;
  productName: string;
  successUrl?: string;
  cancelUrl?: string;
}

export interface StripeCheckoutClient {
  readonly mode: "mock" | "sandbox";
  createCheckoutSession(input: CreateCheckoutSessionInput): Promise<CheckoutSessionResult>;
}

export function createStripeClient(env: AppEnv, fetchImpl: typeof fetch = fetch): StripeCheckoutClient {
  const secret = env.STRIPE_SECRET_KEY?.trim();
  if (!secret) {
    return new MockStripeCheckoutClient();
  }
  return new LiveStripeCheckoutClient(secret, env, fetchImpl);
}

class MockStripeCheckoutClient implements StripeCheckoutClient {
  readonly mode = "mock" as const;

  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<CheckoutSessionResult> {
    const id = `cs_test_mock_${input.intakeId.replaceAll("-", "")}_${crypto.randomUUID().slice(0, 8)}`;
    return {
      id,
      url: `https://checkout.stripe.test/c/pay/${id}`,
      amountCents: input.amountCents,
      currency: input.currency,
    };
  }
}

class LiveStripeCheckoutClient implements StripeCheckoutClient {
  readonly mode = "sandbox" as const;

  constructor(
    private readonly secretKey: string,
    private readonly env: AppEnv,
    private readonly fetchImpl: typeof fetch,
  ) {}

  async createCheckoutSession(input: CreateCheckoutSessionInput): Promise<CheckoutSessionResult> {
    if (!this.secretKey.startsWith("sk_test_")) {
      throw new AppError(
        500,
        "stripe_error",
        "STRIPE_SECRET_KEY must be a Stripe test key (sk_test_...)",
      );
    }
    const defaults = resolveCheckoutUrls(this.env);
    const body = new URLSearchParams({
      mode: "payment",
      success_url: input.successUrl ?? defaults.successUrl,
      cancel_url: input.cancelUrl ?? defaults.cancelUrl,
      client_reference_id: input.intakeId,
      "metadata[intake_id]": input.intakeId,
      "line_items[0][quantity]": "1",
      "line_items[0][price_data][currency]": input.currency,
      "line_items[0][price_data][unit_amount]": String(input.amountCents),
      "line_items[0][price_data][product_data][name]": input.productName,
    });

    const response = await this.fetchImpl("https://api.stripe.com/v1/checkout/sessions", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${this.secretKey}`,
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });

    const payload = (await response.json()) as {
      id?: string;
      url?: string;
      error?: { message?: string };
    };

    if (!response.ok || !payload.id || !payload.url) {
      throw new AppError(
        502,
        "stripe_error",
        payload.error?.message ?? "Stripe Checkout Session creation failed",
      );
    }

    return {
      id: payload.id,
      url: payload.url,
      amountCents: input.amountCents,
      currency: input.currency,
    };
  }
}
