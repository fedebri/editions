import type { ActionFunctionArgs } from "react-router";
import { authenticate } from "../shopify.server";
import { deleteShopSessions } from "../persistence.d1.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, topic, triggeredAt } = await authenticate.webhook(request);
  const cutoff = Date.parse(triggeredAt ?? "");
  if (topic !== "APP_UNINSTALLED" || !Number.isFinite(cutoff)) return new Response(null, { status: 400 });
  // A delayed delivery must not remove credentials established by a later installation.
  await deleteShopSessions(shop, cutoff);
  return new Response();
};
