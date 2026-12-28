import { AppError } from "../errors";
import type { CheckoutStatus, IntakeStatus } from "../schemas";
import type {
  CheckoutRecord,
  CreateCheckoutRecord,
  CreateIntakeRecord,
  IdempotencyRecord,
  IdempotencyScope,
  IntakeRecord,
  StorageAdapter,
  WebhookEventRecord,
} from "./types";

interface IntakeRow {
  id: string;
  source: IntakeRecord["source"];
  status: IntakeStatus;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  service_type: IntakeRecord["serviceType"];
  site_address: string;
  description: string;
  natural_language: string | null;
  priority: IntakeRecord["priority"];
  preferred_window: string | null;
  quote_amount_cents: number;
  currency: string;
  created_at: string;
  updated_at: string;
}

interface CheckoutRow {
  id: string;
  intake_id: string;
  stripe_session_id: string;
  status: CheckoutStatus;
  amount_cents: number;
  currency: string;
  checkout_url: string;
  created_at: string;
  updated_at: string;
}

interface IdempotencyRow {
  scope: IdempotencyScope;
  key: string;
  request_hash: string;
  response_status: number;
  response_body: unknown;
  created_at: string;
  expires_at: string;
}

export class SupabaseStorageAdapter implements StorageAdapter {
  readonly kind = "supabase" as const;

  constructor(
    private readonly baseUrl: string,
    private readonly serviceRoleKey: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async createIntake(record: CreateIntakeRecord): Promise<IntakeRecord> {
    const rows = await this.request<IntakeRow[]>("POST", "/intake_requests", {
      body: toIntakeRow(record),
      prefer: "return=representation",
    });
    return fromIntakeRow(requireRow(rows, "intake"));
  }

  async getIntake(id: string): Promise<IntakeRecord | null> {
    const rows = await this.request<IntakeRow[]>(
      "GET",
      `/intake_requests?id=eq.${encodeURIComponent(id)}&select=*`,
    );
    return rows[0] ? fromIntakeRow(rows[0]) : null;
  }

  async listIntakes(options: { openOnly: boolean; limit: number }): Promise<IntakeRecord[]> {
    const statusFilter = options.openOnly
      ? "&status=in.(received,quoted,checkout_pending)"
      : "";
    const rows = await this.request<IntakeRow[]>(
      "GET",
      `/intake_requests?select=*&order=created_at.desc&limit=${options.limit}${statusFilter}`,
    );
    return rows.map(fromIntakeRow);
  }

  async updateIntakeStatus(
    id: string,
    status: IntakeStatus,
    updatedAt: string,
  ): Promise<IntakeRecord | null> {
    const rows = await this.request<IntakeRow[]>(
      "PATCH",
      `/intake_requests?id=eq.${encodeURIComponent(id)}`,
      {
        body: { status, updated_at: updatedAt },
        prefer: "return=representation",
      },
    );
    return rows[0] ? fromIntakeRow(rows[0]) : null;
  }

  async createCheckout(record: CreateCheckoutRecord): Promise<CheckoutRecord> {
    const rows = await this.request<CheckoutRow[]>("POST", "/checkout_sessions", {
      body: {
        intake_id: record.intakeId,
        stripe_session_id: record.stripeSessionId,
        status: record.status,
        amount_cents: record.amountCents,
        currency: record.currency,
        checkout_url: record.checkoutUrl,
      },
      prefer: "return=representation",
    });
    return fromCheckoutRow(requireRow(rows, "checkout"));
  }

  async getCheckoutByStripeSessionId(stripeSessionId: string): Promise<CheckoutRecord | null> {
    const rows = await this.request<CheckoutRow[]>(
      "GET",
      `/checkout_sessions?stripe_session_id=eq.${encodeURIComponent(stripeSessionId)}&select=*`,
    );
    return rows[0] ? fromCheckoutRow(rows[0]) : null;
  }

  async getOpenCheckoutForIntake(intakeId: string): Promise<CheckoutRecord | null> {
    const rows = await this.request<CheckoutRow[]>(
      "GET",
      `/checkout_sessions?intake_id=eq.${encodeURIComponent(intakeId)}&status=eq.open&select=*&limit=1`,
    );
    return rows[0] ? fromCheckoutRow(rows[0]) : null;
  }

  async updateCheckoutStatus(
    id: string,
    status: CheckoutStatus,
    updatedAt: string,
  ): Promise<CheckoutRecord | null> {
    const rows = await this.request<CheckoutRow[]>(
      "PATCH",
      `/checkout_sessions?id=eq.${encodeURIComponent(id)}`,
      {
        body: { status, updated_at: updatedAt },
        prefer: "return=representation",
      },
    );
    return rows[0] ? fromCheckoutRow(rows[0]) : null;
  }

  async getIdempotency(
    scope: IdempotencyScope,
    key: string,
    nowIso: string,
  ): Promise<IdempotencyRecord | null> {
    const rows = await this.request<IdempotencyRow[]>(
      "GET",
      `/idempotency_keys?scope=eq.${encodeURIComponent(scope)}&key=eq.${encodeURIComponent(key)}&expires_at=gt.${encodeURIComponent(nowIso)}&select=*`,
    );
    return rows[0] ? fromIdempotencyRow(rows[0]) : null;
  }

  async putIdempotency(record: IdempotencyRecord): Promise<"inserted" | "exists"> {
    try {
      await this.request("POST", "/idempotency_keys", {
        body: {
          scope: record.scope,
          key: record.key,
          request_hash: record.requestHash,
          response_status: record.responseStatus,
          response_body: record.responseBody,
          created_at: record.createdAt,
          expires_at: record.expiresAt,
        },
      });
      return "inserted";
    } catch (error) {
      if (error instanceof AppError && error.status === 409) {
        return "exists";
      }
      throw error;
    }
  }

  async insertWebhookEvent(record: WebhookEventRecord): Promise<"inserted" | "duplicate"> {
    try {
      await this.request("POST", "/webhook_events", {
        body: {
          id: record.id,
          type: record.type,
          payload: record.payload,
          processed_at: record.processedAt,
          created_at: record.createdAt,
        },
      });
      return "inserted";
    } catch (error) {
      if (error instanceof AppError && error.status === 409) {
        return "duplicate";
      }
      throw error;
    }
  }

  private async request<T>(
    method: string,
    path: string,
    options?: { body?: unknown; prefer?: string },
  ): Promise<T> {
    const headers = new Headers({
      apikey: this.serviceRoleKey,
      Authorization: `Bearer ${this.serviceRoleKey}`,
      Accept: "application/json",
    });
    if (options?.body !== undefined) {
      headers.set("Content-Type", "application/json");
    }
    if (options?.prefer) {
      headers.set("Prefer", options.prefer);
    }

    const response = await this.fetchImpl(`${trimSlash(this.baseUrl)}/rest/v1${path}`, {
      method,
      headers,
      body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
    });

    if (response.status === 409) {
      throw new AppError(409, "conflict", "Supabase unique constraint conflict");
    }

    if (!response.ok) {
      const text = await response.text();
      throw new AppError(
        502,
        "internal_error",
        `Supabase request failed with status ${response.status}${text ? `: ${text.slice(0, 200)}` : ""}`,
      );
    }

    if (response.status === 204) {
      return undefined as T;
    }

    const text = await response.text();
    if (!text) {
      return undefined as T;
    }
    return JSON.parse(text) as T;
  }
}

function toIntakeRow(record: CreateIntakeRecord): Record<string, unknown> {
  return {
    source: record.source,
    status: record.status,
    customer_name: record.customerName,
    customer_email: record.customerEmail,
    customer_phone: record.customerPhone,
    service_type: record.serviceType,
    site_address: record.siteAddress,
    description: record.description,
    natural_language: record.naturalLanguage,
    priority: record.priority,
    preferred_window: record.preferredWindow,
    quote_amount_cents: record.quoteAmountCents,
    currency: record.currency,
  };
}

function fromIntakeRow(row: IntakeRow): IntakeRecord {
  return {
    id: row.id,
    source: row.source,
    status: row.status,
    customerName: row.customer_name,
    customerEmail: row.customer_email,
    customerPhone: row.customer_phone,
    serviceType: row.service_type,
    siteAddress: row.site_address,
    description: row.description,
    naturalLanguage: row.natural_language,
    priority: row.priority,
    preferredWindow: row.preferred_window,
    quoteAmountCents: row.quote_amount_cents,
    currency: row.currency,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromCheckoutRow(row: CheckoutRow): CheckoutRecord {
  return {
    id: row.id,
    intakeId: row.intake_id,
    stripeSessionId: row.stripe_session_id,
    status: row.status,
    amountCents: row.amount_cents,
    currency: row.currency,
    checkoutUrl: row.checkout_url,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function fromIdempotencyRow(row: IdempotencyRow): IdempotencyRecord {
  return {
    scope: row.scope,
    key: row.key,
    requestHash: row.request_hash,
    responseStatus: row.response_status,
    responseBody: row.response_body,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
  };
}

function requireRow<T>(rows: T[] | undefined, label: string): T {
  const row = rows?.[0];
  if (!row) {
    throw new AppError(502, "internal_error", `Supabase did not return the created ${label}`);
  }
  return row;
}

function trimSlash(value: string): string {
  return value.endsWith("/") ? value.slice(0, -1) : value;
}
