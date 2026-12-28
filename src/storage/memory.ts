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
import type { CheckoutStatus, IntakeStatus } from "../schemas";

const OPEN_STATUSES: ReadonlySet<IntakeStatus> = new Set(["received", "quoted", "checkout_pending"]);

export class MemoryStorageAdapter implements StorageAdapter {
  readonly kind = "memory" as const;
  private readonly intakes = new Map<string, IntakeRecord>();
  private readonly checkouts = new Map<string, CheckoutRecord>();
  private readonly idempotency = new Map<string, IdempotencyRecord>();
  private readonly webhooks = new Map<string, WebhookEventRecord>();

  async createIntake(record: CreateIntakeRecord): Promise<IntakeRecord> {
    const now = new Date().toISOString();
    const stored: IntakeRecord = {
      id: crypto.randomUUID(),
      ...record,
      createdAt: now,
      updatedAt: now,
    };
    this.intakes.set(stored.id, stored);
    return clone(stored);
  }

  async getIntake(id: string): Promise<IntakeRecord | null> {
    const record = this.intakes.get(id);
    return record ? clone(record) : null;
  }

  async listIntakes(options: { openOnly: boolean; limit: number }): Promise<IntakeRecord[]> {
    return [...this.intakes.values()]
      .filter((record) => (options.openOnly ? OPEN_STATUSES.has(record.status) : true))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, options.limit)
      .map(clone);
  }

  async updateIntakeStatus(
    id: string,
    status: IntakeStatus,
    updatedAt: string,
  ): Promise<IntakeRecord | null> {
    const current = this.intakes.get(id);
    if (!current) {
      return null;
    }
    const next = { ...current, status, updatedAt };
    this.intakes.set(id, next);
    return clone(next);
  }

  async createCheckout(record: CreateCheckoutRecord): Promise<CheckoutRecord> {
    const now = new Date().toISOString();
    const stored: CheckoutRecord = {
      id: crypto.randomUUID(),
      ...record,
      createdAt: now,
      updatedAt: now,
    };
    this.checkouts.set(stored.id, stored);
    return clone(stored);
  }

  async getCheckoutByStripeSessionId(stripeSessionId: string): Promise<CheckoutRecord | null> {
    for (const record of this.checkouts.values()) {
      if (record.stripeSessionId === stripeSessionId) {
        return clone(record);
      }
    }
    return null;
  }

  async getOpenCheckoutForIntake(intakeId: string): Promise<CheckoutRecord | null> {
    for (const record of this.checkouts.values()) {
      if (record.intakeId === intakeId && record.status === "open") {
        return clone(record);
      }
    }
    return null;
  }

  async updateCheckoutStatus(
    id: string,
    status: CheckoutStatus,
    updatedAt: string,
  ): Promise<CheckoutRecord | null> {
    const current = this.checkouts.get(id);
    if (!current) {
      return null;
    }
    const next = { ...current, status, updatedAt };
    this.checkouts.set(id, next);
    return clone(next);
  }

  async getIdempotency(
    scope: IdempotencyScope,
    key: string,
    nowIso: string,
  ): Promise<IdempotencyRecord | null> {
    const record = this.idempotency.get(idempotencyId(scope, key));
    if (!record) {
      return null;
    }
    if (record.expiresAt <= nowIso) {
      this.idempotency.delete(idempotencyId(scope, key));
      return null;
    }
    return clone(record);
  }

  async putIdempotency(record: IdempotencyRecord): Promise<"inserted" | "exists"> {
    const id = idempotencyId(record.scope, record.key);
    const existing = this.idempotency.get(id);
    if (existing && existing.expiresAt > record.createdAt) {
      return "exists";
    }
    this.idempotency.set(id, clone(record));
    return "inserted";
  }

  async insertWebhookEvent(record: WebhookEventRecord): Promise<"inserted" | "duplicate"> {
    if (this.webhooks.has(record.id)) {
      return "duplicate";
    }
    this.webhooks.set(record.id, clone(record));
    return "inserted";
  }
}

function idempotencyId(scope: IdempotencyScope, key: string): string {
  return `${scope}:${key}`;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}
