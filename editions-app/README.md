# Derver Editions app

Derver Editions is a single-merchant Shopify app that connects a garment sold through a stockist to a collectible in the buyer’s Shopify account. Staff issue a QR code for a product variant and stockist. The buyer scans the tag, claims the edition, and can request a printed card through **My collection**. [Product overview and demo](../README.md)

## Architecture

A Cloudflare Worker runs the TypeScript and React Router backend. Shopify supplies product and account data, while Cloudflare D1 stores Shopify app sessions, issued tags, claims, and mailing requests. The Worker, Shopify app configuration and extension, and Liquid storefront theme are released independently. [Worker configuration](wrangler.jsonc), [Shopify app configuration](shopify.app.cloudflare.toml)

| Shopify surface | Implementation |
| --- | --- |
| **Embedded Admin** | React and App Bridge provide the product picker, tag issuance, and fulfillment queue. The server verifies the selected variant and stockist with Admin GraphQL. Stockists are Shopify metaobjects owned by the app. [Admin interface](app/routes/app._index.tsx), [catalog queries](app/catalog.server.ts) |
| **Storefront** | Printed QR codes resolve through a stable Worker URL, which looks up the issuing shop and redirects to its Shopify app proxy. Shopify renders the claim page within the store’s Liquid theme. [QR redirect](app/routes/t.%24code.ts), [app proxy](app/routes/proxy.%24.tsx) |
| **Customer accounts** | A full-page Preact extension displays the buyer’s redeemed cards and mailing status. Its API verifies a Shopify session token and scopes collection reads and mailing requests to the shop and buyer. [Extension](extensions/my-collection/), [collection API](app/routes/api.collection.ts) |

## Implementation

**Redemption.** D1 stores a hash of the printed code. A short-lived signed ticket preserves the tag reference across Shopify sign-in. The Worker verifies the app proxy signature and binds the redemption form to the signed-in customer. A unique constraint on the tag enforces one claim even when two buyers submit concurrently. [Claim tickets](app/tag-tickets.server.ts), [D1 writes](app/persistence.d1.server.ts)

**Fulfillment.** The Worker validates and encrypts the buyer’s confirmed mailing address with AES-256-GCM. D1 allows one mailing request per claim. Retrying the same submission returns the existing request, and staff mark requests complete from the embedded Admin queue. [Address encryption](app/claim-data.server.ts), [database schema](cloudflare/migrations/)
