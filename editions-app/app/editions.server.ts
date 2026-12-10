import type { GarmentDetails, Stockist } from "./catalog.server";
import { codeHash, printCode } from "./tag-tickets.server";
import { issueTag as saveTag } from "./persistence.d1.server";

export { collection, claimTag, mailingQueue, markMailingDone, requestMailing, tagCounts } from "./persistence.d1.server";
export { ClaimError, type Buyer } from "./claim-data.server";

export async function issueTag(
  shop: string, id: string, garment: GarmentDetails & { variantId: string }, stockist: Stockist,
): Promise<string> {
  const token = printCode(shop, id);
  await saveTag(shop, id, garment, stockist, codeHash(token));
  return token;
}
