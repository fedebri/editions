import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import * as v from "valibot";
import { storedAddressSchema, type MailingAddress } from "../shared/collection";

export class ClaimError extends Error {
  constructor(public status: number, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

export interface Buyer {
  shop: string;
  customerId: string;
}

function addressKey() {
  const encoded = process.env.DERVER_MAILING_KEY ?? "";
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== 32 || bytes.toString("base64") !== encoded) {
    throw new Error("Configure DERVER_MAILING_KEY with 32 random base64-encoded bytes.");
  }
  return bytes;
}

export function seal(address: MailingAddress, claimId: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", addressKey(), nonce);
  cipher.setAAD(Buffer.from(claimId));
  const body = Buffer.concat([cipher.update(JSON.stringify(address), "utf8"), cipher.final()]);
  return Buffer.concat([nonce, cipher.getAuthTag(), body]).toString("base64");
}

export function unseal(box: string, claimId: string): MailingAddress {
  const bytes = Buffer.from(box, "base64");
  const cipher = createDecipheriv("aes-256-gcm", addressKey(), bytes.subarray(0, 12));
  cipher.setAAD(Buffer.from(claimId));
  cipher.setAuthTag(bytes.subarray(12, 28));
  const json = Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString("utf8");
  return v.parse(storedAddressSchema, JSON.parse(json));
}
