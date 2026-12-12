import type { ActionFunctionArgs } from "react-router";
import { defaultProxyPath, proxyPath, renderTag, tagUrl } from "../editions.server";
import { tagByCodeHash } from "../persistence.d1.server";
import { codeHash, verifyPreview } from "../tag-tickets.server";

const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const pngPrefix = "data:image/png;base64,";

async function tagForClaimUrl(url: string) {
  const code = /\/t\/([\w-]{43})$/.exec(url)?.[1];
  if (!code) return null;
  const tag = await tagByCodeHash(codeHash(code));
  if (!tag) return null;
  const { shop } = tag;
  const allowed = [tagUrl(code), `https://${shop}${proxyPath()}/t/${code}`, `https://${shop}${defaultProxyPath}/t/${code}`];
  return allowed.includes(url) ? tag : null;
}

function attachmentName(sku: string, stockist: string | null) {
  const part = (value: string) => value.normalize("NFC").toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}._-]+/gu, "-").replace(/^[.-]+|[.-]+$/g, "");
  const name = `${part(sku) || "sku"}-${part(stockist ?? "") || "unassigned-stockist"}.png`;
  const ascii = name.normalize("NFKD").replace(/\p{M}/gu, "").replace(/[^a-z0-9._-]+/g, "-");
  const fallback = `attachment; filename="${ascii}"`;
  return name === ascii ? fallback : `${fallback}; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: privateHeaders });
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    return new Response(null, { status: 415, headers: privateHeaders });
  }
  const body = await request.text();
  if (body.length > 16384) return new Response(null, { status: 413, headers: privateHeaders });
  const fields = new URLSearchParams(body);
  const url = fields.get("claimUrl") ?? "";
  const tag = url ? await tagForClaimUrl(url) : null;
  let preview = fields.get("image");
  if (tag) preview = await renderTag(url);
  // Keep the signed-image form working for staff who opened it before deployment.
  else if (url || preview === null || !verifyPreview(preview, fields.get("proof") ?? "")) preview = null;
  if (!preview?.startsWith(pngPrefix)) {
    return new Response("This garment tag is unavailable.", { status: 404, headers: privateHeaders });
  }
  const bytes = Buffer.from(preview.slice(pngPrefix.length), "base64");
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...privateHeaders,
      "Content-Type": "image/png",
      "Content-Disposition": tag ? attachmentName(tag.sku, tag.stockistName) : 'attachment; filename="derver-editions-tag.png"',
    },
  });
}
