import type { Priority, ServiceType } from "./schemas";

/** Synthetic catalog prices in USD cents. Not real commercial rates. */
const BASE_QUOTE_CENTS: Record<ServiceType, number> = {
  hvac_maintenance: 18900,
  plumbing_repair: 24500,
  electrical_inspection: 16500,
  equipment_install: 42000,
  emergency_dispatch: 36000,
};

const PRIORITY_ADDER_CENTS: Record<Priority, number> = {
  low: 0,
  normal: 0,
  high: 2500,
  emergency: 7500,
};

export function quoteAmountCents(serviceType: ServiceType, priority: Priority): number {
  return BASE_QUOTE_CENTS[serviceType] + PRIORITY_ADDER_CENTS[priority];
}
