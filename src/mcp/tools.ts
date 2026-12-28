import { z } from "zod";
import { AppError } from "../errors";
import { replayOrStore } from "../idempotency";
import {
  createCheckoutSchema,
  createIntakeSchema,
  getIntakeStatusSchema,
  listOpenIntakesSchema,
  zodDetails,
} from "../schemas";
import type { IntakeService } from "../domain/intake-service";
import type { StorageAdapter } from "../storage/types";

export interface McpToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

const TOOL_SCHEMAS = {
  create_intake_request: createIntakeSchema,
  get_intake_status: getIntakeStatusSchema,
  list_open_intakes: listOpenIntakesSchema,
  create_sandbox_checkout: createCheckoutSchema,
} as const;

export const MCP_TOOLS: McpToolDefinition[] = [
  {
    name: "create_intake_request",
    description:
      "Create a field-service intake from structured fields or a natural-language request. Supports idempotencyKey for safe retries.",
    inputSchema: toToolSchema(createIntakeSchema),
  },
  {
    name: "get_intake_status",
    description: "Fetch the current status, quote, and contact details for an intake request.",
    inputSchema: toToolSchema(getIntakeStatusSchema),
  },
  {
    name: "list_open_intakes",
    description: "List intake requests that are still open (received, quoted, or checkout_pending).",
    inputSchema: toToolSchema(listOpenIntakesSchema),
  },
  {
    name: "create_sandbox_checkout",
    description:
      "Create a Stripe sandbox Checkout Session for an intake quote. Runs in mock mode when STRIPE_SECRET_KEY is unset.",
    inputSchema: toToolSchema(createCheckoutSchema),
  },
];

export async function callMcpTool(options: {
  name: string;
  args: Record<string, unknown> | undefined;
  service: IntakeService;
  storage: StorageAdapter;
}): Promise<{ content: Array<{ type: "text"; text: string }>; isError: boolean }> {
  const { name, args, service, storage } = options;

  try {
    switch (name) {
      case "create_intake_request": {
        const parsed = parseArgs(createIntakeSchema, args);
        const result = await replayOrStore({
          storage,
          scope: "intakes",
          key: parsed.idempotencyKey,
          payload: stripIdempotency(parsed),
          execute: async () => {
            const intake = await service.createIntake(parsed, "mcp");
            return { status: 201, body: { data: intake } };
          },
        });
        return toolResult(result.body, false);
      }
      case "get_intake_status": {
        const parsed = parseArgs(getIntakeStatusSchema, args);
        const intake = await service.getIntake(parsed.intakeId);
        return toolResult({ data: intake }, false);
      }
      case "list_open_intakes": {
        const parsed = parseArgs(listOpenIntakesSchema, args);
        const intakes = await service.listIntakes({
          openOnly: true,
          limit: parsed.limit ?? 50,
        });
        return toolResult({ data: intakes }, false);
      }
      case "create_sandbox_checkout": {
        const parsed = parseArgs(createCheckoutSchema, args);
        const result = await replayOrStore({
          storage,
          scope: "checkout",
          key: parsed.idempotencyKey,
          payload: stripIdempotency(parsed),
          execute: async () => {
            const checkout = await service.createCheckout(parsed);
            return { status: 201, body: { data: checkout } };
          },
        });
        return toolResult(result.body, false);
      }
      default:
        throw new AppError(404, "not_found", `Unknown tool: ${name}`);
    }
  } catch (error) {
    if (error instanceof AppError) {
      return toolResult(
        {
          error: {
            code: error.code,
            message: error.message,
            ...(error.details ? { details: error.details } : {}),
          },
        },
        true,
      );
    }
    throw error;
  }
}

function parseArgs<T>(schema: z.ZodType<T>, args: Record<string, unknown> | undefined): T {
  const parsed = schema.safeParse(args ?? {});
  if (!parsed.success) {
    throw new AppError(400, "validation_error", "Tool arguments failed validation", zodDetails(parsed.error));
  }
  return parsed.data;
}

function toolResult(body: unknown, isError: boolean) {
  return {
    content: [{ type: "text" as const, text: JSON.stringify(body) }],
    isError,
  };
}

function toToolSchema(schema: z.ZodType): Record<string, unknown> {
  const jsonSchema = schema.toJSONSchema({ target: "draft-07" }) as Record<string, unknown>;
  delete jsonSchema.$schema;
  return jsonSchema;
}

function stripIdempotency<T extends { idempotencyKey?: string }>(value: T): Omit<T, "idempotencyKey"> {
  const { idempotencyKey: _ignored, ...rest } = value;
  return rest;
}

export function isKnownTool(name: string): name is keyof typeof TOOL_SCHEMAS {
  return name in TOOL_SCHEMAS;
}
