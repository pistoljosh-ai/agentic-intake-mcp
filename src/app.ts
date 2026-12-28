import { Hono } from "hono";
import { requireBearerAuth } from "./auth";
import { IntakeService } from "./domain/intake-service";
import { resolveWebhookToleranceSeconds, stripeMode, type AppEnv } from "./env";
import { AppError, errorEnvelope, jsonError } from "./errors";
import { replayOrStore } from "./idempotency";
import { handleMcpPost } from "./mcp/handler";
import {
  createCheckoutSchema,
  createIntakeSchema,
  idempotencyKeySchema,
  intakeIdParamSchema,
  listIntakesQuerySchema,
  stripeEventSchema,
  zodDetails,
} from "./schemas";
import { createStorageAdapter } from "./storage/factory";
import type { StorageAdapter } from "./storage/types";
import { createStripeClient, type StripeCheckoutClient } from "./stripe/client";
import { verifyStripeSignature } from "./stripe/webhook";

export interface AppRuntime {
  env: AppEnv;
  storage: StorageAdapter;
  stripe: StripeCheckoutClient;
  now?: () => Date;
}

export function createRuntime(env: AppEnv, overrides?: Partial<AppRuntime>): AppRuntime {
  return {
    env,
    storage: overrides?.storage ?? createStorageAdapter(env),
    stripe: overrides?.stripe ?? createStripeClient(env),
    now: overrides?.now,
  };
}

export function createApp(runtime: AppRuntime) {
  const app = new Hono<{ Bindings: AppEnv; Variables: { requestId: string } }>();
  const now = runtime.now ?? (() => new Date());
  const service = new IntakeService(runtime.storage, runtime.stripe, now);

  app.use("*", async (c, next) => {
    const requestId = c.req.header("X-Request-Id") ?? crypto.randomUUID();
    c.set("requestId", requestId);
    c.header("X-Request-Id", requestId);
    await next();
  });

  app.get("/health", (c) =>
    c.json({
      status: "ok",
      service: "agentic-intake-mcp",
      storage: runtime.storage.kind,
      stripe: runtime.stripe.mode,
    }),
  );

  app.post("/api/webhooks/stripe", async (c) => {
    const secret = runtime.env.STRIPE_WEBHOOK_SECRET;
    if (!secret) {
      return jsonError(503, "webhook_unconfigured", "Stripe webhook secret is not configured", undefined, c.get("requestId"));
    }

    const payload = await c.req.text();
    try {
      await verifyStripeSignature({
        payload,
        header: c.req.header("Stripe-Signature") ?? null,
        secret,
        toleranceSeconds: resolveWebhookToleranceSeconds(runtime.env),
        nowSeconds: Math.floor(now().getTime() / 1000),
      });
    } catch (error) {
      return appErrorResponse(error, c.get("requestId"));
    }

    let parsedJson: unknown;
    try {
      parsedJson = JSON.parse(payload) as unknown;
    } catch {
      return jsonError(400, "invalid_json", "Webhook payload is not valid JSON", undefined, c.get("requestId"));
    }

    const event = stripeEventSchema.safeParse(parsedJson);
    if (!event.success) {
      return jsonError(
        400,
        "validation_error",
        "Webhook payload failed validation",
        zodDetails(event.error),
        c.get("requestId"),
      );
    }

    const result = await service.handleStripeEvent(event.data);
    return c.json({
      received: true,
      duplicate: result.duplicate,
      handled: result.handled,
    });
  });

  app.use("/api/*", (c, next) => requireBearerAuth(c, next));
  app.use("/mcp", (c, next) => requireBearerAuth(c, next));

  app.post("/mcp", async (c) =>
    handleMcpPost({
      request: c.req.raw,
      service,
      storage: runtime.storage,
    }),
  );

  app.get("/mcp", () =>
    new Response(null, {
      status: 405,
      headers: { Allow: "POST" },
    }),
  );

  app.post("/api/intakes", async (c) => {
    const body = await readJson(c.req.raw);
    if (body instanceof Response) {
      return body;
    }
    const parsed = createIntakeSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, "validation_error", "Request body failed validation", zodDetails(parsed.error), c.get("requestId"));
    }

    const key = readIdempotencyKey(c.req.header("Idempotency-Key") ?? parsed.data.idempotencyKey);
    if (key instanceof Response) {
      return key;
    }

    try {
      const result = await replayOrStore({
        storage: runtime.storage,
        scope: "intakes",
        key,
        payload: stripIdempotency(parsed.data),
        now: now(),
        execute: async () => {
          const intake = await service.createIntake(parsed.data, "rest");
          return { status: 201, body: { data: intake } };
        },
      });
      return Response.json(result.body, {
        status: result.status,
        headers: result.replayed ? { "Idempotent-Replayed": "true" } : undefined,
      });
    } catch (error) {
      return appErrorResponse(error, c.get("requestId"));
    }
  });

  app.get("/api/intakes", async (c) => {
    const query = listIntakesQuerySchema.safeParse({
      status: c.req.query("status"),
      limit: c.req.query("limit"),
    });
    if (!query.success) {
      return jsonError(400, "validation_error", "Query parameters failed validation", zodDetails(query.error), c.get("requestId"));
    }
    const intakes = await service.listIntakes({
      openOnly: (query.data.status ?? "open") === "open",
      limit: query.data.limit ?? 50,
    });
    return c.json({ data: intakes });
  });

  app.get("/api/intakes/:id", async (c) => {
    const params = intakeIdParamSchema.safeParse({ id: c.req.param("id") });
    if (!params.success) {
      return jsonError(400, "validation_error", "Path parameters failed validation", zodDetails(params.error), c.get("requestId"));
    }
    try {
      const intake = await service.getIntake(params.data.id);
      return c.json({ data: intake });
    } catch (error) {
      return appErrorResponse(error, c.get("requestId"));
    }
  });

  app.post("/api/checkout", async (c) => {
    const body = await readJson(c.req.raw);
    if (body instanceof Response) {
      return body;
    }
    const parsed = createCheckoutSchema.safeParse(body);
    if (!parsed.success) {
      return jsonError(400, "validation_error", "Request body failed validation", zodDetails(parsed.error), c.get("requestId"));
    }

    const key = readIdempotencyKey(c.req.header("Idempotency-Key") ?? parsed.data.idempotencyKey);
    if (key instanceof Response) {
      return key;
    }

    try {
      const result = await replayOrStore({
        storage: runtime.storage,
        scope: "checkout",
        key,
        payload: stripIdempotency(parsed.data),
        now: now(),
        execute: async () => {
          const checkout = await service.createCheckout(parsed.data);
          return { status: 201, body: { data: checkout } };
        },
      });
      return Response.json(result.body, {
        status: result.status,
        headers: result.replayed ? { "Idempotent-Replayed": "true" } : undefined,
      });
    } catch (error) {
      return appErrorResponse(error, c.get("requestId"));
    }
  });

  app.notFound((c) => jsonError(404, "not_found", "Route not found", undefined, c.get("requestId")));

  app.onError((error, c) => {
    console.error(JSON.stringify({ message: "unhandled error", error: error.message, path: c.req.path }));
    return jsonError(500, "internal_error", "Internal server error", undefined, c.get("requestId"));
  });

  return app;
}

export function createDefaultApp(env: AppEnv) {
  return createApp(createRuntime(env));
}

async function readJson(request: Request): Promise<unknown | Response> {
  try {
    return await request.json();
  } catch {
    return jsonError(400, "invalid_json", "Request body is not valid JSON");
  }
}

function readIdempotencyKey(raw: string | undefined): string | undefined | Response {
  if (!raw) {
    return undefined;
  }
  const parsed = idempotencyKeySchema.safeParse(raw);
  if (!parsed.success) {
    return jsonError(400, "validation_error", "Idempotency-Key header failed validation", zodDetails(parsed.error));
  }
  return parsed.data;
}

function stripIdempotency<T extends { idempotencyKey?: string }>(value: T): Omit<T, "idempotencyKey"> {
  const { idempotencyKey: _ignored, ...rest } = value;
  return rest;
}

function appErrorResponse(error: unknown, requestId: string): Response {
  if (error instanceof AppError) {
    return Response.json(errorEnvelope(error.code, error.message, error.details, requestId), {
      status: error.status,
    });
  }
  console.error(JSON.stringify({ message: "unexpected error", error: String(error) }));
  return jsonError(500, "internal_error", "Internal server error", undefined, requestId);
}

export { stripeMode };
