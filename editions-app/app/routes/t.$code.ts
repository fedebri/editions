import type { LoaderFunctionArgs } from "react-router";
import { proxyPath } from "../editions.server";
import { tagByCodeHash } from "../persistence.d1.server";
import { codeHash } from "../tag-tickets.server";

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

export async function loader({ params }: LoaderFunctionArgs) {
  const code = params.code ?? "";
  const tag = /^[\w-]{43}$/.test(code) ? await tagByCodeHash(codeHash(code)) : null;
  const shop = tag?.shop;
  if (!shop || !/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) {
    return new Response("This garment tag is unavailable.", { status: 404, headers });
  }
  return new Response(null, {
    status: 302,
    headers: { ...headers, Location: `https://${shop}${proxyPath()}/t/${code}` },
  });
}
