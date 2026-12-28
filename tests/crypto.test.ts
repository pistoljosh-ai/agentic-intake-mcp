import { describe, expect, it } from "vitest";
import { hmacSha256Hex, timingSafeEqualString } from "../src/crypto";
import { verifyStripeSignature } from "../src/stripe/webhook";

describe("crypto helpers", () => {
  it("compares equal secrets without throwing", async () => {
    await expect(timingSafeEqualString("same-value", "same-value")).resolves.toBe(true);
    await expect(timingSafeEqualString("same-value", "other-value")).resolves.toBe(false);
  });

  it("verifies a known HMAC payload", async () => {
    const payload = "{\"id\":\"evt_1\"}";
    const secret = "whsec_unit";
    const timestamp = 1_717_243_200;
    const signature = await hmacSha256Hex(secret, `${timestamp}.${payload}`);
    await expect(
      verifyStripeSignature({
        payload,
        header: `t=${timestamp},v1=${signature}`,
        secret,
        toleranceSeconds: 300,
        nowSeconds: timestamp + 10,
      }),
    ).resolves.toEqual({ timestamp });
  });
});
