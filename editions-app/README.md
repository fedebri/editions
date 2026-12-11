# Derver Editions app

Derver Editions is a single-merchant Shopify app that connects a garment sold through a stockist to a collectible in the buyer’s Shopify account. Staff issue a QR code for a product variant and stockist. The buyer scans it, signs in, and claims the edition. The claim appears in **My collection**, where the buyer can request a printed card. Staff fulfill those requests through a queue in Shopify Admin. [Storefront demo and product overview](../README.md)

## Architecture

A Cloudflare Worker runs the TypeScript and React Router app, including the embedded Admin interface, the storefront claim routes, and the collection API. D1 provides SQLite storage for app records and Shopify sessions. Shopify supplies the product catalog, staff and buyer identity, and the surfaces where the app appears.

| Surface | Implementation | Entry point |
| --- | --- | --- |
| Shopify Admin | React, App Bridge, and Shopify Admin GraphQL. Staff select a variant and stockist, download tags, see issuance and redemption counts, and manage the mailing queue. | [Admin route](app/routes/app._index.tsx), [catalog queries](app/catalog.server.ts) |
| Storefront claim | Shopify forwards requests under the app proxy to the Worker. The Worker returns markup that Shopify renders in the store’s Liquid theme. | [QR redirect](app/routes/t.%24code.ts), [proxy route](app/routes/proxy.%24.tsx) |
| Customer account | A Preact full-page UI extension presents a buyer’s claim history and mailing status. It calls the Worker with a Shopify session token. | [My collection extension](extensions/my-collection/), [collection API](app/routes/api.collection.ts) |
| Storage | D1 prepared statements handle queries and writes. SQL migrations define the schema, constraints, and indexes. | [Persistence](app/persistence.d1.server.ts), [migrations](cloudflare/migrations/) |

## How issuance and redemption work

1. **Issue a tag.** The server looks up the selected variant and stockist through Shopify GraphQL. It requires a SKU on the variant and a stockist from the app’s Shopify metaobject definition. Each tag stores their Shopify IDs along with display details for the claim page. Retrying the same issuance ID with the same selection returns the same QR code. The PNG download returns the same signed image shown in Admin. [Issuance and QR generation](app/editions.server.ts), [PNG response](app/routes/qr-download.ts)
2. **Resolve the scan.** A new QR encodes `TAG_ORIGIN/t/<code>`. The Worker hashes the code, looks up the issuing shop in D1, and redirects to the shop’s app proxy at `/apps/derver-cards/t/<code>` in the demo configuration. The Worker checks Shopify’s proxy signature before using the forwarded shop or customer identity. A signed-in buyer sees the garment and its edition, with a product image when available. [QR redirect](app/routes/t.%24code.ts), [proxy route](app/routes/proxy.%24.tsx)
3. **Sign in and claim.** The sign-in link carries a short-lived resume ticket in Shopify’s `return_to` parameter. The claim form uses a separate ticket bound to the signed-in customer. Redemption is an explicit `POST`. D1’s unique constraint on the tag allows one claim to win when two buyers submit concurrently. A retry by the winning buyer resolves to their existing claim. [Tickets](app/tag-tickets.server.ts), [claim write](app/persistence.d1.server.ts)
4. **Read the collection.** `GET /api/collection` verifies the Shopify token and derives the shop and buyer from its claims. It returns all redeemed cards for that account, newest first, with their garment details and mailing states. The Shopify editor renders a preview without requesting buyer data. [Collection API](app/routes/api.collection.ts), [extension UI](extensions/my-collection/src/Collection.tsx)

The printed link uses a stable Worker origin so the storefront proxy can be configured independently. The printed code is derived from the Shopify app secret and the issuance ID. D1 stores a SHA-256 digest of the code. These are separate from the expiring tickets used during sign-in and redemption. [Code and ticket generation](app/tag-tickets.server.ts)

## Data model and fulfillment

| Record | Purpose |
| --- | --- |
| `Session` | Stores Shopify session payloads and when they were last written. The uninstall handler uses that timestamp to avoid clearing sessions created after a delayed uninstall event. |
| `CardEdition` | Defines the collectible and its fulfillment SKU. The current schema seeds Blue Study, Edition 01, which is the edition used for newly issued tags. |
| `GarmentTag` | Associates a printable QR with a shop, product variant, stockist, and edition. |
| `Claim` | Associates a garment tag with its buyer. Each tag can have one claim. |
| `MailingRequest` | Stores the encrypted mailing address and completion timestamp. Each claim can have one request. |

The extension can prefill the buyer’s default address from Shopify. The buyer reviews the destination before submission. The extension and Worker use the same Valibot address rules, and the Worker validates every submission. The Worker encrypts addresses with AES-256-GCM using a separate mailing key and authenticates each record against its claim ID. A retry with the same normalized address returns the original request. A different address produces a `409` and preserves the confirmed destination. [Address rules](shared/collection.ts), [address encryption](app/claim-data.server.ts)

The merchant queue decrypts addresses for authenticated staff and separates pending and completed requests using `completedAt`. Marking a request done records that timestamp, moves it into the archive, and updates the state returned to the buyer. [Queue and completion](app/persistence.d1.server.ts)

## Build and verify locally

Use Node.js 22.19.0 or later and run these commands from `editions-app/`.

```sh
npm ci
npm run typecheck
npm test
```

`npm test` builds the Worker, applies the D1 migrations to a disposable database in Miniflare, and exercises the app with Shopify fixtures. Coverage includes QR generation and download, sign-in return URLs, concurrent claims, multiple redemptions per buyer, cross-shop isolation, mailing retries, and archive pagination. The tests run without a Shopify store or Cloudflare credentials. [Worker integration suite](tests/cloudflare.test.ts)

For browser-level fixture tests, run the following from the repository root after installing the app dependencies. These exercise the Liquid storefront and the My collection UI. [Storefront tests](../tests/theme.test.cjs), [extension tests](../tests/collection.test.cjs)

```sh
qa_dir=$(mktemp -d)
npm install --prefix "$qa_dir" liquidjs@10.31.0 playwright@1.62.1
"$qa_dir/node_modules/.bin/playwright" install chromium
NODE_PATH="$qa_dir/node_modules" node --test tests/theme.test.cjs tests/collection.test.cjs
```

A live integration check uses a Shopify development store with the app installed, a customer-account page added to the active accounts layout and menu, and a buyer account. This is where the Shopify-hosted sign-in and account navigation can be exercised end to end. [Workflow test plan](../EDITIONS_WORKFLOW_TESTS.md)

## Deployment boundaries

- **Cloudflare Worker and D1.** Build with `npm run build`. `npm run deploy` applies pending migrations to the configured remote `DB` binding before deploying the Worker. The deployed Worker receives `SHOPIFY_API_SECRET` and `DERVER_MAILING_KEY` through Cloudflare secret storage. Existing mailing records depend on the key used to encrypt them. [Worker configuration](wrangler.jsonc)
- **Shopify app and account extension.** A Shopify app release publishes the app proxy configuration, stockist metaobject definition, and extension bundle. The extension’s build-time `APP_URL` points to the Worker. The exact Worker origin is declared in the Shopify app config and the extension declares its network capability. [Shopify app configuration](shopify.app.cloudflare.toml), [extension configuration](extensions/my-collection/shopify.extension.toml)
- **Shopify theme.** The Liquid theme at the repository root is released through Shopify’s theme tooling. It supplies the storefront layout, claim styling, and a reusable sample claim flow. Shopify configures the customer account layout separately. [Storefront theme](../README.md)
