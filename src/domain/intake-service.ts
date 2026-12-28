import { AppError } from "../errors";
import { normalizeIntake } from "../nl-intake";
import { quoteAmountCents } from "../quote";
import type { CreateCheckoutInput, CreateIntakeInput, StripeEvent } from "../schemas";
import type { StripeCheckoutClient } from "../stripe/client";
import type { CheckoutRecord, IntakeRecord, IntakeSource, StorageAdapter } from "../storage/types";

export class IntakeService {
  constructor(
    private readonly storage: StorageAdapter,
    private readonly stripe: StripeCheckoutClient,
    private readonly now: () => Date = () => new Date(),
  ) {}

  async createIntake(input: CreateIntakeInput, source: IntakeSource): Promise<IntakeRecord> {
    let normalized;
    try {
      normalized = normalizeIntake(input);
    } catch (error) {
      throw new AppError(
        400,
        "validation_error",
        error instanceof Error ? error.message : "Unable to normalize intake",
      );
    }

    return this.storage.createIntake({
      source,
      status: "quoted",
      customerName: normalized.customerName,
      customerEmail: normalized.customerEmail,
      customerPhone: normalized.customerPhone ?? null,
      serviceType: normalized.serviceType,
      siteAddress: normalized.siteAddress,
      description: normalized.description,
      naturalLanguage: normalized.naturalLanguage ?? null,
      priority: normalized.priority,
      preferredWindow: normalized.preferredWindow ?? null,
      quoteAmountCents: quoteAmountCents(normalized.serviceType, normalized.priority),
      currency: "usd",
    });
  }

  async getIntake(id: string): Promise<IntakeRecord> {
    const intake = await this.storage.getIntake(id);
    if (!intake) {
      throw new AppError(404, "not_found", "Intake request not found");
    }
    return intake;
  }

  async listIntakes(options: { openOnly: boolean; limit: number }): Promise<IntakeRecord[]> {
    return this.storage.listIntakes(options);
  }

  async createCheckout(input: CreateCheckoutInput): Promise<CheckoutRecord> {
    const intake = await this.getIntake(input.intakeId);
    if (intake.status === "paid" || intake.status === "cancelled") {
      throw new AppError(409, "conflict", `Cannot create checkout for intake in status ${intake.status}`);
    }

    const existing = await this.storage.getOpenCheckoutForIntake(intake.id);
    if (existing) {
      return existing;
    }

    const session = await this.stripe.createCheckoutSession({
      intakeId: intake.id,
      amountCents: intake.quoteAmountCents,
      currency: intake.currency,
      productName: `Field service quote ${intake.serviceType}`,
      successUrl: input.successUrl,
      cancelUrl: input.cancelUrl,
    });

    const checkout = await this.storage.createCheckout({
      intakeId: intake.id,
      stripeSessionId: session.id,
      status: "open",
      amountCents: session.amountCents,
      currency: session.currency,
      checkoutUrl: session.url,
    });

    await this.storage.updateIntakeStatus(intake.id, "checkout_pending", this.now().toISOString());
    return checkout;
  }

  async handleStripeEvent(event: StripeEvent): Promise<{ duplicate: boolean; handled: boolean }> {
    const nowIso = this.now().toISOString();
    const inserted = await this.storage.insertWebhookEvent({
      id: event.id,
      type: event.type,
      payload: event,
      processedAt: nowIso,
      createdAt: nowIso,
    });

    if (inserted === "duplicate") {
      return { duplicate: true, handled: false };
    }

    const sessionId = event.data.object.id;
    if (!sessionId) {
      return { duplicate: false, handled: false };
    }

    const checkout = await this.storage.getCheckoutByStripeSessionId(sessionId);
    if (!checkout) {
      return { duplicate: false, handled: false };
    }

    if (event.type === "checkout.session.completed") {
      await this.storage.updateCheckoutStatus(checkout.id, "complete", nowIso);
      await this.storage.updateIntakeStatus(checkout.intakeId, "paid", nowIso);
      return { duplicate: false, handled: true };
    }

    if (event.type === "checkout.session.expired") {
      await this.storage.updateCheckoutStatus(checkout.id, "expired", nowIso);
      await this.storage.updateIntakeStatus(checkout.intakeId, "quoted", nowIso);
      return { duplicate: false, handled: true };
    }

    return { duplicate: false, handled: false };
  }
}
