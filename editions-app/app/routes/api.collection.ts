import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import * as v from "valibot";
import { authenticate } from "../shopify.server";
import { ClaimError, type Buyer } from "../claim-data.server";
import { collection, requestMailing } from "../persistence.d1.server";
import { mailingSchema } from "../../shared/collection";

function buyerFromToken(token: { aud: string; dest: string; sub?: string }): Buyer {
  const match = /^(?:https:\/\/)?([a-z0-9][a-z0-9-]*\.myshopify\.com)\/?$/.exec(token.dest);
  if (!process.env.SHOPIFY_API_KEY || token.aud !== process.env.SHOPIFY_API_KEY || !match ||
      !token.sub || !/^gid:\/\/shopify\/Customer\/[1-9]\d*$/.test(token.sub)) {
    throw new ClaimError(403, "Sign in to your customer account to open your collection.");
  }
  return { shop: match[1], customerId: token.sub };
}

async function serve(request: Request) {
  const { sessionToken, cors } = await authenticate.public.customerAccount(request);
  const json = (body: unknown, status = 200) =>
    cors(Response.json(body, { status, headers: { "Cache-Control": "private, no-store" } }));
  try {
    const buyer = buyerFromToken(sessionToken);
    if (request.method === "GET") return json({ cards: await collection(buyer) });
    if (request.method !== "POST") return json({ error: "Unsupported method." }, 405);
    if (!request.headers.get("content-type")?.startsWith("application/json")) {
      return json({ error: "Expected a JSON mailing request." }, 415);
    }
    const body = await request.text();
    if (body.length > 8192) return json({ error: "Mailing request is too large." }, 413);
    let input: unknown;
    try { input = JSON.parse(body); } catch { return json({ error: "Invalid JSON." }, 400); }
    const result = v.safeParse(mailingSchema, input);
    if (!result.success) return json({ error: "Check the recipient and postal address." }, 422);
    return json(await requestMailing(buyer, result.output.claimId, result.output.address));
  } catch (error) {
    if (error instanceof ClaimError) return json({ error: error.message }, error.status);
    throw error;
  }
}

export const loader = ({ request }: LoaderFunctionArgs) => serve(request);
export const action = ({ request }: ActionFunctionArgs) => serve(request);
