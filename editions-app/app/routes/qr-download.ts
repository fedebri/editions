import type { ActionFunctionArgs } from "react-router";
import { defaultProxyPath, proxyPath, renderTag, tagUrl } from "../editions.server";
import { shopForTag } from "../persistence.d1.server";
import { codeHash, verifyPreview } from "../tag-tickets.server";

const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const pngPrefix = "data:image/png;base64,";

// Support staff who still have a URL-only download form open during an update.
async function imageForClaimUrl(url: string) {
  const code = /\/t\/([\w-]{43})$/.exec(url)?.[1];
  if (!code) return null;
  const shop = await shopForTag(codeHash(code));
  if (!shop) return null;
  const allowed = [tagUrl(code), `https://${shop}${proxyPath()}/t/${code}`, `https://${shop}${defaultProxyPath}/t/${code}`];
  return allowed.includes(url) ? renderTag(url) : null;
}

export async function action({ request }: ActionFunctionArgs) {
  if (request.method !== "POST") return new Response(null, { status: 405, headers: privateHeaders });
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) {
    return new Response(null, { status: 415, headers: privateHeaders });
  }
  const body = await request.text();
  if (body.length > 16384) return new Response(null, { status: 413, headers: privateHeaders });
  const fields = new URLSearchParams(body);
  let preview = fields.get("image");
  if (preview === null) {
    preview = await imageForClaimUrl(fields.get("claimUrl") ?? "");
  } else if (!verifyPreview(preview, fields.get("proof") ?? "")) {
    preview = null;
  }
  if (!preview?.startsWith(pngPrefix)) {
    return new Response("This garment tag is unavailable.", { status: 404, headers: privateHeaders });
  }
  const bytes = Buffer.from(preview.slice(pngPrefix.length), "base64");
  return new Response(new Uint8Array(bytes), {
    headers: {
      ...privateHeaders,
      "Content-Type": "image/png",
      "Content-Disposition": 'attachment; filename="derver-blue-study.png"',
    },
  });
}
