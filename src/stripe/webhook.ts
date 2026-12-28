import { hexToBytes, hmacSha256Bytes, timingSafeEqualBytes } from "../crypto";
import { AppError } from "../errors";

export interface VerifiedStripeSignature {
  timestamp: number;
}

export async function verifyStripeSignature(options: {
  payload: string;
  header: string | null;
  secret: string;
  toleranceSeconds: number;
  nowSeconds?: number;
}): Promise<VerifiedStripeSignature> {
  const { payload, header, secret, toleranceSeconds } = options;
  const nowSeconds = options.nowSeconds ?? Math.floor(Date.now() / 1000);

  if (!secret.trim()) {
    throw new AppError(503, "webhook_unconfigured", "Stripe webhook secret is not configured");
  }
  if (!header) {
    throw new AppError(400, "webhook_invalid", "Missing Stripe-Signature header");
  }

  const parsed = parseSignatureHeader(header);
  if (parsed.timestamp === null || parsed.signatures.length === 0) {
    throw new AppError(400, "webhook_invalid", "Malformed Stripe-Signature header");
  }

  const age = Math.abs(nowSeconds - parsed.timestamp);
  if (age > toleranceSeconds) {
    throw new AppError(400, "webhook_invalid", "Stripe webhook timestamp is outside the tolerance window");
  }

  const expected = await hmacSha256Bytes(secret, `${parsed.timestamp}.${payload}`);
  let matched = false;
  for (const signature of parsed.signatures) {
    if (timingSafeEqualBytes(expected, signature)) {
      matched = true;
    }
  }

  if (!matched) {
    throw new AppError(400, "webhook_invalid", "Stripe webhook signature verification failed");
  }

  return { timestamp: parsed.timestamp };
}

export function parseSignatureHeader(header: string): {
  timestamp: number | null;
  signatures: Uint8Array[];
} {
  let timestamp: number | null = null;
  const signatures: Uint8Array[] = [];

  for (const part of header.split(",")) {
    const separator = part.indexOf("=");
    if (separator <= 0) {
      continue;
    }
    const key = part.slice(0, separator).trim();
    const value = part.slice(separator + 1).trim();
    if (key === "t") {
      const parsed = Number.parseInt(value, 10);
      timestamp = Number.isFinite(parsed) ? parsed : null;
    } else if (key === "v1") {
      const bytes = hexToBytes(value);
      if (bytes) {
        signatures.push(bytes);
      }
    }
  }

  return { timestamp, signatures };
}
