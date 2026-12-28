import { hashCanonicalPayload } from "./crypto";
import { AppError } from "./errors";
import type { IdempotencyScope, StorageAdapter } from "./storage/types";

const IDEMPOTENCY_TTL_MS = 24 * 60 * 60 * 1000;

export interface CachedHttpResponse {
  status: number;
  body: unknown;
}

export async function replayOrStore(options: {
  storage: StorageAdapter;
  scope: IdempotencyScope;
  key: string | undefined;
  payload: unknown;
  now?: Date;
  execute: () => Promise<CachedHttpResponse>;
}): Promise<CachedHttpResponse & { replayed: boolean }> {
  const { storage, scope, key, payload, execute } = options;
  if (!key) {
    const result = await execute();
    return { ...result, replayed: false };
  }

  const now = options.now ?? new Date();
  const nowIso = now.toISOString();
  const requestHash = await hashCanonicalPayload(payload);
  const existing = await storage.getIdempotency(scope, key, nowIso);

  if (existing) {
    if (existing.requestHash !== requestHash) {
      throw new AppError(
        409,
        "idempotency_conflict",
        "Idempotency key was reused with a different request payload",
      );
    }
    return {
      status: existing.responseStatus,
      body: existing.responseBody,
      replayed: true,
    };
  }

  const result = await execute();
  const expiresAt = new Date(now.getTime() + IDEMPOTENCY_TTL_MS).toISOString();
  const inserted = await storage.putIdempotency({
    scope,
    key,
    requestHash,
    responseStatus: result.status,
    responseBody: result.body,
    createdAt: nowIso,
    expiresAt,
  });

  if (inserted === "exists") {
    const raced = await storage.getIdempotency(scope, key, nowIso);
    if (raced) {
      if (raced.requestHash !== requestHash) {
        throw new AppError(
          409,
          "idempotency_conflict",
          "Idempotency key was reused with a different request payload",
        );
      }
      return {
        status: raced.responseStatus,
        body: raced.responseBody,
        replayed: true,
      };
    }
  }

  return { ...result, replayed: false };
}
