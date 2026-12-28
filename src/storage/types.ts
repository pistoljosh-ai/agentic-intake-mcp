import type { CheckoutStatus, IntakeStatus, Priority, ServiceType } from "../schemas";

export type IntakeSource = "rest" | "mcp";
export type IdempotencyScope = "intakes" | "checkout";

export interface IntakeRecord {
  id: string;
  source: IntakeSource;
  status: IntakeStatus;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  serviceType: ServiceType;
  siteAddress: string;
  description: string;
  naturalLanguage: string | null;
  priority: Priority;
  preferredWindow: string | null;
  quoteAmountCents: number;
  currency: string;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutRecord {
  id: string;
  intakeId: string;
  stripeSessionId: string;
  status: CheckoutStatus;
  amountCents: number;
  currency: string;
  checkoutUrl: string;
  createdAt: string;
  updatedAt: string;
}

export interface IdempotencyRecord {
  scope: IdempotencyScope;
  key: string;
  requestHash: string;
  responseStatus: number;
  responseBody: unknown;
  createdAt: string;
  expiresAt: string;
}

export interface WebhookEventRecord {
  id: string;
  type: string;
  payload: unknown;
  processedAt: string;
  createdAt: string;
}

export interface CreateIntakeRecord {
  source: IntakeSource;
  status: IntakeStatus;
  customerName: string;
  customerEmail: string;
  customerPhone: string | null;
  serviceType: ServiceType;
  siteAddress: string;
  description: string;
  naturalLanguage: string | null;
  priority: Priority;
  preferredWindow: string | null;
  quoteAmountCents: number;
  currency: string;
}

export interface CreateCheckoutRecord {
  intakeId: string;
  stripeSessionId: string;
  status: CheckoutStatus;
  amountCents: number;
  currency: string;
  checkoutUrl: string;
}

export interface StorageAdapter {
  readonly kind: "memory" | "supabase";
  createIntake(record: CreateIntakeRecord): Promise<IntakeRecord>;
  getIntake(id: string): Promise<IntakeRecord | null>;
  listIntakes(options: { openOnly: boolean; limit: number }): Promise<IntakeRecord[]>;
  updateIntakeStatus(id: string, status: IntakeStatus, updatedAt: string): Promise<IntakeRecord | null>;
  createCheckout(record: CreateCheckoutRecord): Promise<CheckoutRecord>;
  getCheckoutByStripeSessionId(stripeSessionId: string): Promise<CheckoutRecord | null>;
  getOpenCheckoutForIntake(intakeId: string): Promise<CheckoutRecord | null>;
  updateCheckoutStatus(
    id: string,
    status: CheckoutStatus,
    updatedAt: string,
  ): Promise<CheckoutRecord | null>;
  getIdempotency(scope: IdempotencyScope, key: string, nowIso: string): Promise<IdempotencyRecord | null>;
  putIdempotency(record: IdempotencyRecord): Promise<"inserted" | "exists">;
  insertWebhookEvent(record: WebhookEventRecord): Promise<"inserted" | "duplicate">;
}
