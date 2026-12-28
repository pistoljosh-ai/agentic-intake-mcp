import type { Context, Next } from "hono";
import { timingSafeEqualString } from "./crypto";
import { jsonError } from "./errors";
import { resolveApiKey, type AppEnv } from "./env";

export async function requireBearerAuth(c: Context, next: Next): Promise<Response | void> {
  const expected = resolveApiKey(c.env as AppEnv);
  if (!expected) {
    return jsonError(500, "internal_error", "API_KEY is not configured");
  }

  const header = c.req.header("Authorization");
  if (!header?.startsWith("Bearer ")) {
    return jsonError(401, "unauthorized", "Missing or invalid Authorization header");
  }

  const provided = header.slice("Bearer ".length).trim();
  const matches = await timingSafeEqualString(provided, expected);
  if (!matches) {
    return jsonError(401, "unauthorized", "Invalid API key");
  }

  await next();
}
