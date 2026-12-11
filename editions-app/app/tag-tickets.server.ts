import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { SignJWT, jwtVerify } from "jose";
import * as v from "valibot";

function key(purpose: string) {
  const secret = process.env.SHOPIFY_API_SECRET;
  if (!secret) throw new Error("Missing Shopify app secret.");
  return createHmac("sha256", secret).update(purpose).digest();
}

export function printCode(shop: string, issueId: string): string {
  return createHmac("sha256", key("derver/tag/v1")).update(shop + "/" + issueId).digest("base64url");
}

export function codeHash(code: string): string {
  return createHash("sha256").update(code).digest("hex");
}

// The attachment endpoint returns only the exact PNG generated for the staff preview.
export function previewProof(image: string): string {
  return createHmac("sha256", key("derver/qr-preview/v1")).update(image).digest("base64url");
}

export function verifyPreview(image: string, proof: string): boolean {
  return /^[\w-]{43}$/.test(proof) && timingSafeEqual(Buffer.from(proof), Buffer.from(previewProof(image)));
}

// The long-lived printed code stays out of the sign-in link. A claim form is
// separately bound to the verified customer who opened it.
export async function makeTicket(shop: string, tagId: string, customer?: string) {
  return new SignJWT({ customer })
    .setProtectedHeader({ alg: "HS256" }).setSubject(tagId).setIssuer(shop)
    .setAudience(customer ? "claim" : "resume").setIssuedAt().setExpirationTime("30m")
    .sign(key("derver/handoff/v1"));
}

export async function openTicket(token: string, shop: string, customer?: string) {
  const secret = key("derver/handoff/v1");
  try {
    const { payload } = await jwtVerify(token, secret, {
      issuer: shop, audience: customer ? "claim" : "resume", algorithms: ["HS256"],
      requiredClaims: ["sub", "exp", "iat"],
    });
    if (payload.customer === customer && v.is(v.pipe(v.string(), v.uuid()), payload.sub)) {
      return payload.sub;
    }
  } catch { /* Invalid and expired handoffs both require a fresh scan. */ }
  return null;
}
