import { env } from "cloudflare:workers";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { Session } from "@shopify/shopify-api";
import { mailingConflictMessage, type CollectionItem, type MailingAddress } from "../shared/collection";
import type { GarmentDetails, Stockist } from "./catalog.server";
import { ClaimError, seal, unseal, type Buyer } from "./claim-data.server";

const db = env.DB;

type StoredSession = Pick<ConstructorParameters<typeof Session>[0],
  "id" | "shop" | "state" | "isOnline" | "scope" | "accessToken" | "refreshToken" | "onlineAccessInfo"
> & {
  expires?: string;
  refreshTokenExpires?: string;
};

function restoreSession(payload: string): Session {
  const { expires, refreshTokenExpires, ...data } = JSON.parse(payload) as StoredSession;
  return new Session({
    ...data,
    expires: expires ? new Date(expires) : undefined,
    refreshTokenExpires: refreshTokenExpires ? new Date(refreshTokenExpires) : undefined,
  });
}

export const sessionStorage: NonNullable<
  Parameters<typeof import("@shopify/shopify-app-react-router/server").shopifyApp>[0]["sessionStorage"]
> = {
  async storeSession(session) {
    await db.prepare(`
      INSERT INTO Session (id, shop, payload, storedAt) VALUES (?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET shop = excluded.shop, payload = excluded.payload, storedAt = excluded.storedAt
    `).bind(session.id, session.shop, JSON.stringify(session.toObject()), Date.now()).run();
    return true;
  },
  async loadSession(id) {
    const row = await db.prepare("SELECT payload FROM Session WHERE id = ?").bind(id).first<string>("payload");
    return row === null ? undefined : restoreSession(row);
  },
  async deleteSession(id) {
    await db.prepare("DELETE FROM Session WHERE id = ?").bind(id).run();
    return true;
  },
  async deleteSessions(ids) {
    for (let offset = 0; offset < ids.length; offset += 100) {
      const group = ids.slice(offset, offset + 100);
      await db.prepare(`DELETE FROM Session WHERE id IN (${group.map(() => "?").join(", ")})`).bind(...group).run();
    }
    return true;
  },
  async findSessionsByShop(shop) {
    const { results } = await db.prepare("SELECT payload FROM Session WHERE shop = ?").bind(shop).all<{ payload: string }>();
    return results.map(({ payload }) => restoreSession(payload));
  },
};

export async function deleteShopSessions(shop: string, triggeredAt: number): Promise<void> {
  await db.prepare("DELETE FROM Session WHERE shop = ? AND storedAt <= ?").bind(shop, triggeredAt).run();
}

export function tagByCodeHash(digest: string) {
  return db.prepare("SELECT shop, sku, stockistName FROM GarmentTag WHERE codeHash = ?").bind(digest)
    .first<{ shop: string; sku: string; stockistName: string | null }>();
}

export async function findTag(shop: string, key: { id: string } | { codeHash: string }) {
  const column = "id" in key ? "id" : "codeHash";
  const row = await db.prepare(`
    SELECT t.id, t.sku, t.variantId, t.productTitle, t.variantTitle, t.imageUrl, t.stockistName,
           e.title, e.editionNumber, c.customerId
    FROM GarmentTag t JOIN CardEdition e ON e.id = t.editionId
    LEFT JOIN Claim c ON c.tagId = t.id
    WHERE t.shop = ? AND t.${column} = ?
  `).bind(shop, "id" in key ? key.id : key.codeHash).first<
    GarmentDetails & { id: string; variantId: string; stockistName: string | null;
      title: string; editionNumber: string; customerId: string | null }
  >();
  if (!row) return null;
  const { title, editionNumber, customerId, ...garment } = row;
  return { ...garment, edition: { title, editionNumber }, claim: customerId === null ? null : { customerId } };
}

export async function saveTag(
  shop: string, id: string, garment: GarmentDetails & { variantId: string }, stockist: Stockist, digest: string,
): Promise<void> {
  const { variantId, sku, productTitle, variantTitle, imageUrl } = garment;
  const [, existing] = await db.batch<{ shop: string; stockistId: string; variantId: string; sku: string; codeHash: string }>([
    db.prepare(`
      INSERT INTO GarmentTag (id, shop, codeHash, variantId, sku, productTitle, variantTitle, imageUrl,
                              stockistId, stockistName, editionId)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'blue-study') ON CONFLICT(id) DO NOTHING
    `).bind(id, shop, digest, variantId, sku, productTitle, variantTitle, imageUrl, stockist.id, stockist.displayName),
    db.prepare("SELECT shop, stockistId, variantId, sku, codeHash FROM GarmentTag WHERE id = ?").bind(id),
  ]);
  const tag = existing.results[0];
  if (!tag || tag.shop !== shop || tag.variantId !== variantId || tag.sku !== sku ||
      tag.stockistId !== stockist.id || tag.codeHash !== digest) {
    throw new ClaimError(409, "Refresh the page to issue a new tag.");
  }
}

export async function tagCounts(shop: string) {
  const counts = await db.prepare(`
    SELECT COUNT(*) AS generated, COUNT(c.id) AS redeemed,
           COUNT(*) - COUNT(t.stockistId) AS unassigned
    FROM GarmentTag t LEFT JOIN Claim c ON c.tagId = t.id WHERE t.shop = ?
  `).bind(shop).first<{ generated: number; redeemed: number; unassigned: number }>();
  return counts!;
}

export async function garmentTags(shop: string, page: number) {
  const { results } = await db.prepare(`
    SELECT t.id, t.codeHash, t.sku, t.stockistName, c.id IS NOT NULL AS redeemed
    FROM GarmentTag t LEFT JOIN Claim c ON c.tagId = t.id
    WHERE t.shop = ? ORDER BY t.rowid DESC LIMIT 21 OFFSET ?
  `).bind(shop, page * 20).all<{
    id: string; codeHash: string; sku: string; stockistName: string | null; redeemed: 0 | 1;
  }>();
  return { tags: results.slice(0, 20), hasMoreTags: results.length > 20 };
}

export async function claimTag({ shop, customerId }: Buyer, tagId: string): Promise<string> {
  // Scope the insert and the winning claim to the shop in the same transaction.
  const [, selected] = await db.batch<{ id: string; customerId: string }>([
    db.prepare(`
      INSERT INTO Claim (id, shop, customerId, tagId, createdAt)
      SELECT ?, shop, ?, id, ? FROM GarmentTag WHERE id = ? AND shop = ?
      ON CONFLICT(tagId) DO NOTHING
    `).bind(randomUUID(), customerId, new Date().toISOString(), tagId, shop),
    db.prepare("SELECT id, customerId FROM Claim WHERE tagId = ? AND shop = ?").bind(tagId, shop),
  ]);
  const claim = selected.results[0];
  if (!claim) throw new ClaimError(404, "Tag unavailable.");
  if (claim.customerId !== customerId) throw new ClaimError(409, "This tag has already been claimed.");
  return claim.id;
}

export async function collection({ shop, customerId }: Buyer): Promise<CollectionItem[]> {
  const { results } = await db.prepare(`
    SELECT c.id, e.title, e.editionNumber, t.productTitle, t.variantTitle, t.sku,
           m.id AS mailingId, m.completedAt
    FROM Claim c JOIN GarmentTag t ON t.id = c.tagId JOIN CardEdition e ON e.id = t.editionId
    LEFT JOIN MailingRequest m ON m.claimId = c.id
    WHERE c.shop = ? AND c.customerId = ? ORDER BY c.createdAt DESC, c.id DESC
  `).bind(shop, customerId).all<{ id: string; title: string; editionNumber: string;
    productTitle: string | null; variantTitle: string | null; sku: string;
    mailingId: string | null; completedAt: string | null }>();
  return results.map(({ id, title, editionNumber, mailingId, completedAt, productTitle, variantTitle, sku }) => ({
    id, title, editionNumber, mailingRequested: Boolean(mailingId),
    ...(completedAt ? { mailingCompleted: true } : {}),
    ...(productTitle ? { garment: { title: productTitle, variantTitle, sku } } : {}),
  }));
}

export async function requestMailing({ shop, customerId }: Buyer, claimId: string, address: MailingAddress) {
  const id = randomUUID();
  const [, selected] = await db.batch<{ id: string; addressBox: string }>([
    db.prepare(`
      INSERT INTO MailingRequest (id, claimId, addressBox, createdAt)
      SELECT ?, id, ?, ? FROM Claim WHERE id = ? AND shop = ? AND customerId = ?
      ON CONFLICT(claimId) DO NOTHING
    `).bind(id, seal(address, claimId), new Date().toISOString(), claimId, shop, customerId),
    db.prepare(`
      SELECT m.id, m.addressBox FROM MailingRequest m JOIN Claim c ON c.id = m.claimId
      WHERE m.claimId = ? AND c.shop = ? AND c.customerId = ?
    `).bind(claimId, shop, customerId),
  ]);
  const request = selected.results[0];
  if (!request) throw new ClaimError(404, "Card unavailable.");
  if (request.id !== id && !isDeepStrictEqual(unseal(request.addressBox, claimId), address)) {
    throw new ClaimError(409, mailingConflictMessage);
  }
  return { id: request.id };
}

export async function markMailingDone(shop: string, id: string): Promise<void> {
  const found = await db.prepare(`
    UPDATE MailingRequest SET completedAt = COALESCE(completedAt, ?)
    WHERE id = ? AND EXISTS (SELECT 1 FROM Claim WHERE id = MailingRequest.claimId AND shop = ?)
    RETURNING id
  `).bind(new Date().toISOString(), id, shop).first<string>("id");
  if (found === null) throw new ClaimError(404, "Mailing request not found.");
}

export async function mailingQueue(shop: string, page: number, archive = false) {
  // CROSS JOIN keeps SQLite on the ordered mailing index even before it has
  // statistics for this single-merchant database. Filter the shop before LIMIT.
  const { results } = await db.prepare(`
    SELECT m.id, m.addressBox, m.claimId, m.createdAt, m.completedAt,
           e.title AS editionTitle, e.fulfillmentSku AS cardSku, t.sku, t.stockistName
    FROM MailingRequest m CROSS JOIN Claim c ON c.id = m.claimId
    JOIN GarmentTag t ON t.id = c.tagId JOIN CardEdition e ON e.id = t.editionId
    WHERE c.shop = ? AND m.completedAt IS ${archive ? "NOT NULL" : "NULL"}
    ORDER BY ${archive ? "m.completedAt DESC, m.id DESC" : "m.createdAt ASC, m.id ASC"}
    LIMIT 21 OFFSET ?
  `).bind(shop, page * 20).all<{ id: string; addressBox: string; claimId: string; createdAt: string;
    completedAt: string | null; editionTitle: string; cardSku: string; sku: string; stockistName: string | null }>();
  return { hasNext: results.length > 20, items: results.slice(0, 20).map(row => ({
    id: row.id, address: unseal(row.addressBox, row.claimId), editionTitle: row.editionTitle,
    cardSku: row.cardSku, createdAt: row.createdAt,
    completedAt: row.completedAt ?? undefined, sku: row.sku, stockistName: row.stockistName,
  })) };
}
