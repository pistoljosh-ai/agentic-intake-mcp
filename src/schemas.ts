import { z } from "zod";

export const serviceTypeSchema = z.enum([
  "hvac_maintenance",
  "plumbing_repair",
  "electrical_inspection",
  "equipment_install",
  "emergency_dispatch",
]);

export const prioritySchema = z.enum(["low", "normal", "high", "emergency"]);

export const intakeStatusSchema = z.enum([
  "received",
  "quoted",
  "checkout_pending",
  "paid",
  "cancelled",
]);

export const checkoutStatusSchema = z.enum(["open", "complete", "expired", "cancelled"]);

export const idempotencyKeySchema = z
  .string()
  .trim()
  .min(8)
  .max(255)
  .regex(/^[A-Za-z0-9._:-]+$/, "Idempotency key must be URL-safe");

export const createIntakeSchema = z
  .object({
    customerName: z.string().trim().min(1).max(120).optional(),
    customerEmail: z.email().optional(),
    customerPhone: z.string().trim().min(7).max(32).optional(),
    serviceType: serviceTypeSchema.optional(),
    siteAddress: z.string().trim().min(3).max(240).optional(),
    description: z.string().trim().min(3).max(4000).optional(),
    naturalLanguage: z.string().trim().min(8).max(4000).optional(),
    priority: prioritySchema.optional(),
    preferredWindow: z.string().trim().min(1).max(120).optional(),
    idempotencyKey: idempotencyKeySchema.optional(),
  })
  .superRefine((value, ctx) => {
    const hasStructured =
      Boolean(value.customerName) &&
      Boolean(value.customerEmail) &&
      Boolean(value.serviceType) &&
      Boolean(value.siteAddress) &&
      Boolean(value.description);
    const hasNaturalLanguage = Boolean(value.naturalLanguage);

    if (!hasStructured && !hasNaturalLanguage) {
      ctx.addIssue({
        code: "custom",
        message:
          "Provide structured intake fields (customerName, customerEmail, serviceType, siteAddress, description) or naturalLanguage.",
      });
    }

    if (hasNaturalLanguage && !value.customerEmail && !extractEmail(value.naturalLanguage ?? "")) {
      ctx.addIssue({
        code: "custom",
        path: ["customerEmail"],
        message: "customerEmail is required unless naturalLanguage contains an email address.",
      });
    }
  });

export const intakeIdParamSchema = z.object({
  id: z.uuid(),
});

export const getIntakeStatusSchema = z.object({
  intakeId: z.uuid(),
});

export const listOpenIntakesSchema = z.object({
  limit: z.number().int().min(1).max(100).optional(),
});

export const listIntakesQuerySchema = z.object({
  status: z.enum(["open", "all"]).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

export const createCheckoutSchema = z.object({
  intakeId: z.uuid(),
  successUrl: z.url().optional(),
  cancelUrl: z.url().optional(),
  idempotencyKey: idempotencyKeySchema.optional(),
});

export const mcpInitializeParamsSchema = z.object({
  protocolVersion: z.string().min(1),
  capabilities: z.record(z.string(), z.unknown()).optional(),
  clientInfo: z
    .object({
      name: z.string().min(1),
      version: z.string().min(1),
    })
    .optional(),
});

export const mcpToolsCallParamsSchema = z.object({
  name: z.string().min(1),
  arguments: z.record(z.string(), z.unknown()).optional(),
});

export const jsonRpcRequestSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.union([z.string(), z.number(), z.null()]).optional(),
  method: z.string().min(1),
  params: z.unknown().optional(),
});

export const stripeEventSchema = z.object({
  id: z.string().min(1),
  type: z.string().min(1),
  data: z.object({
    object: z
      .object({
        id: z.string().optional(),
        client_reference_id: z.string().nullable().optional(),
        metadata: z.record(z.string(), z.string()).optional(),
        payment_status: z.string().optional(),
        status: z.string().optional(),
      })
      .passthrough(),
  }),
});

export type ServiceType = z.infer<typeof serviceTypeSchema>;
export type Priority = z.infer<typeof prioritySchema>;
export type IntakeStatus = z.infer<typeof intakeStatusSchema>;
export type CheckoutStatus = z.infer<typeof checkoutStatusSchema>;
export type CreateIntakeInput = z.infer<typeof createIntakeSchema>;
export type CreateCheckoutInput = z.infer<typeof createCheckoutSchema>;
export type StripeEvent = z.infer<typeof stripeEventSchema>;

export function extractEmail(text: string): string | undefined {
  const match = text.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  return match?.[0]?.toLowerCase();
}

export function zodDetails(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join(".") : "(root)",
    message: issue.message,
  }));
}
