import type { AdminApiContext } from "@shopify/shopify-app-react-router/server";
import * as v from "valibot";
import { ClaimError } from "./claim-data.server";

const stockistType = "$app:editions_stockist";
const stockistFields = "id displayName";
const variantFields = `
  id sku title
  product {
    title hasOnlyDefaultVariant
    featuredMedia { preview { image { url(transform: {maxWidth: 720}) } } }
  }
  media(first: 1) { nodes { preview { image { url(transform: {maxWidth: 720}) } } } }
`;

export const variantIdSchema = v.pipe(v.string(), v.regex(/^gid:\/\/shopify\/ProductVariant\/[1-9]\d*$/));
export const stockistIdSchema = v.pipe(v.string(), v.regex(/^gid:\/\/shopify\/Metaobject\/[1-9]\d*$/));
const stockistSchema = v.object({ id: stockistIdSchema, displayName: v.pipe(v.string(), v.trim(), v.nonEmpty()) });
const mediaSchema = v.object({ preview: v.nullable(v.object({
  image: v.nullable(v.object({ url: v.string() })),
})) });
const variantSchema = v.object({
  id: variantIdSchema, sku: v.nullable(v.string()), title: v.string(),
  product: v.object({ title: v.string(), hasOnlyDefaultVariant: v.boolean(), featuredMedia: v.nullable(mediaSchema) }),
  media: v.object({ nodes: v.array(mediaSchema) }),
});
const stockistListSchema = v.object({ metaobjects: v.object({
  nodes: v.array(stockistSchema),
  pageInfo: v.object({ hasNextPage: v.boolean(), endCursor: v.nullable(v.string()) }),
}) });

export type Stockist = v.InferOutput<typeof stockistSchema>;
type ShopifyVariant = v.InferOutput<typeof variantSchema>;

export interface GarmentDetails {
  productTitle: string | null;
  variantTitle: string | null;
  imageUrl: string | null;
  sku: string;
}

async function catalogQuery<Schema extends v.BaseSchema<unknown, unknown, v.BaseIssue<unknown>>>(
  admin: AdminApiContext,
  query: string,
  variables: Record<string, unknown>,
  schema: Schema,
  message: string,
  signal = AbortSignal.timeout(10000),
): Promise<v.InferOutput<Schema>> {
  try {
    const response = await admin.graphql(query, { variables, signal });
    const body: { data?: unknown; errors?: unknown[] } = await response.json();
    if (!response.ok || body.errors?.length) throw new Error("Shopify Admin returned a catalog error.");
    return v.parse(schema, body.data);
  } catch (cause) {
    if (cause instanceof Response && (cause.status === 401 || cause.status < 400)) throw cause;
    throw new ClaimError(502, message, { cause });
  }
}

// Keep only the last successful list in this single-merchant Worker isolate.
let catalog: { shop: string; expiresAt: number; stockists: Stockist[] } | undefined;

export async function listStockists(admin: AdminApiContext, shop: string): Promise<Stockist[]> {
  if (catalog?.shop === shop && catalog.expiresAt > Date.now()) return catalog.stockists;
  const stockists: Stockist[] = [];
  const signal = AbortSignal.timeout(10000);
  let after: string | null = null;
  do {
    const result: v.InferOutput<typeof stockistListSchema> = await catalogQuery(admin, `#graphql
      query EditionsStockists($type: String!, $after: String) {
        metaobjects(type: $type, first: 100, after: $after, sortKey: "display_name") {
          nodes { ${stockistFields} }
          pageInfo { hasNextPage endCursor }
        }
      }`, { type: stockistType, after }, stockistListSchema, "Shopify could not load Editions stockists.", signal);
    const { nodes, pageInfo } = result.metaobjects;
    stockists.push(...nodes);
    const next: string | null = pageInfo.hasNextPage ? pageInfo.endCursor : null;
    if (pageInfo.hasNextPage && (!next || next === after)) {
      throw new ClaimError(502, "Shopify could not finish loading Editions stockists.");
    }
    after = next;
  } while (after);
  if (stockists.length) catalog = { shop, expiresAt: Date.now() + 30_000, stockists };
  return stockists;
}

function garmentDetails(variant: ShopifyVariant, sku: string): GarmentDetails {
  const photos = [variant.media.nodes[0], variant.product.featuredMedia];
  const image = photos
    .map(media => URL.parse(media?.preview?.image?.url ?? ""))
    .find(url => url?.origin === "https://cdn.shopify.com" && !url.username && !url.password);
  return {
    productTitle: variant.product.title,
    variantTitle: variant.product.hasOnlyDefaultVariant ? null : variant.title,
    imageUrl: image?.href ?? null,
    sku,
  };
}

export async function tagCatalogSelection(admin: AdminApiContext, variantId: string, stockistId: string) {
  const schema = v.object({
    productVariant: v.nullable(variantSchema), metaobjects: v.object({ nodes: v.array(stockistSchema) }),
  });
  const { productVariant, metaobjects } = await catalogQuery(admin, `#graphql
    query EditionsTagSelection($variant: ID!, $type: String!, $stockist: String!) {
      productVariant(id: $variant) { ${variantFields} }
      metaobjects(type: $type, first: 1, query: $stockist) { nodes { ${stockistFields} } }
    }`, { variant: variantId, type: stockistType, stockist: "id:" + stockistId.split("/").at(-1) },
  schema, "Shopify could not verify the selected variant and stockist.");
  if (!productVariant || productVariant.id !== variantId || !productVariant.sku?.trim()) {
    throw new ClaimError(422, "Select an existing garment variant with a SKU.");
  }
  const stockist = metaobjects.nodes.find(entry => entry.id === stockistId);
  if (!stockist) throw new ClaimError(422, "Select an existing Editions stockist.");
  return { garment: { variantId, ...garmentDetails(productVariant, productVariant.sku) }, stockist };
}

export async function garmentDetailsByVariant(admin: AdminApiContext, variantId: string, sku: string) {
  const { productVariant } = await catalogQuery(admin, `#graphql
    query EditionsGarmentDetails($variant: ID!) {
      productVariant(id: $variant) { ${variantFields} }
    }`, { variant: variantId }, v.object({ productVariant: v.nullable(variantSchema) }),
  "Shopify could not load the garment.");
  return productVariant?.id === variantId ? garmentDetails(productVariant, sku) : null;
}
