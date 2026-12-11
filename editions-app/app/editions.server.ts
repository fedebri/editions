import QRCode from "qrcode";
import type { GarmentDetails, Stockist } from "./catalog.server";
import { codeHash, previewProof, printCode } from "./tag-tickets.server";
import { issueTag as saveTag } from "./persistence.d1.server";

export { collection, claimTag, mailingQueue, markMailingDone, requestMailing, tagCounts } from "./persistence.d1.server";
export { ClaimError, type Buyer } from "./claim-data.server";

export const defaultProxyPath = "/apps/derver-cards";
export const proxyPathPattern = /^\/(apps|a|tools|community)\/[\w-]{1,30}$/;

export function proxyPath() {
  const path = process.env.SHOPIFY_APP_PROXY_PATH ?? defaultProxyPath;
  if (!proxyPathPattern.test(path)) throw new Error("Invalid Shopify app proxy path.");
  return path;
}

export function tagUrl(code: string) {
  const origin = new URL(process.env.TAG_ORIGIN || process.env.SHOPIFY_APP_URL!);
  if (origin.protocol !== "https:" || origin.username || origin.password || origin.href !== origin.origin + "/") {
    throw new Error("The garment tag origin must be an HTTPS origin.");
  }
  return origin.origin + "/t/" + code;
}

export function renderTag(url: string) {
  return QRCode.toDataURL(url, { width: 360, margin: 4 });
}

export async function issueTag(
  shop: string, id: string, garment: GarmentDetails & { variantId: string }, stockist: Stockist,
) {
  proxyPath();
  const token = printCode(shop, id);
  const url = tagUrl(token);
  const image = await renderTag(url);
  await saveTag(shop, id, garment, stockist, codeHash(token));
  return { url, image, proof: previewProof(image) };
}
