import { extractEmail, type CreateIntakeInput, type Priority, type ServiceType } from "./schemas";

export interface NormalizedIntake {
  customerName: string;
  customerEmail: string;
  customerPhone?: string;
  serviceType: ServiceType;
  siteAddress: string;
  description: string;
  naturalLanguage?: string;
  priority: Priority;
  preferredWindow?: string;
}

const SERVICE_KEYWORDS: Array<{ type: ServiceType; pattern: RegExp }> = [
  { type: "emergency_dispatch", pattern: /\b(emergency|urgent|flood(?:ing)?|no heat|gas leak)\b/i },
  { type: "hvac_maintenance", pattern: /\b(hvac|furnace|air conditioning|\bac\b|heat pump|thermostat)\b/i },
  { type: "plumbing_repair", pattern: /\b(plumb(?:ing)?|leak|drain|pipe|toilet|water heater)\b/i },
  { type: "electrical_inspection", pattern: /\b(electric(?:al)?|outlet|breaker|wiring|panel)\b/i },
  { type: "equipment_install", pattern: /\b(install(?:ation)?|replace(?:ment)?|new unit)\b/i },
];

export function normalizeIntake(input: CreateIntakeInput): NormalizedIntake {
  const naturalLanguage = input.naturalLanguage;
  const inferredEmail = naturalLanguage ? extractEmail(naturalLanguage) : undefined;
  const customerEmail = (input.customerEmail ?? inferredEmail)?.toLowerCase();

  if (!customerEmail) {
    throw new Error("customerEmail could not be resolved");
  }

  const serviceType = input.serviceType ?? inferServiceType(naturalLanguage ?? input.description ?? "");
  if (!serviceType) {
    throw new Error("serviceType could not be inferred from naturalLanguage");
  }

  const description = input.description ?? naturalLanguage;
  if (!description) {
    throw new Error("description is required");
  }

  return {
    customerName: input.customerName ?? inferName(naturalLanguage) ?? "Field contact",
    customerEmail,
    customerPhone: input.customerPhone ?? inferPhone(naturalLanguage),
    serviceType,
    siteAddress: input.siteAddress ?? inferAddress(naturalLanguage) ?? "Address pending confirmation",
    description,
    naturalLanguage,
    priority: input.priority ?? inferPriority(naturalLanguage) ?? "normal",
    preferredWindow: input.preferredWindow,
  };
}

function inferServiceType(text: string): ServiceType | undefined {
  for (const entry of SERVICE_KEYWORDS) {
    if (entry.pattern.test(text)) {
      return entry.type;
    }
  }
  return undefined;
}

function inferPriority(text: string | undefined): Priority | undefined {
  if (!text) {
    return undefined;
  }
  if (/\b(emergency|urgent|asap)\b/i.test(text)) {
    return "emergency";
  }
  if (/\b(high priority|as soon as possible)\b/i.test(text)) {
    return "high";
  }
  return undefined;
}

function inferName(text: string | undefined): string | undefined {
  if (!text) {
    return undefined;
  }
  const match = text.match(/\b(?:name|contact)\s*[:\-]\s*([A-Za-z][A-Za-z .'-]{1,80})/i);
  return match?.[1]?.trim();
}

function inferPhone(text: string | undefined): string | undefined {
  if (!text) {
    return undefined;
  }
  const match = text.match(/\+?\d[\d\s().-]{6,20}\d/);
  return match?.[0]?.trim();
}

function inferAddress(text: string | undefined): string | undefined {
  if (!text) {
    return undefined;
  }
  const match = text.match(/\b(?:at|address)\s*[:\-]?\s*(\d{1,6}\s+[A-Za-z0-9 .'-]{3,80})/i);
  return match?.[1]?.trim();
}
