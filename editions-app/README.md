# Derver Editions app

The app runs on Cloudflare Workers with D1 (SQLite). It serves the embedded Shopify admin app, the storefront claim proxy, and the API for My collection. The Liquid storefront theme sits at the [repository root](../README.md).

The [D1 schema](cloudflare/migrations/0001_editions.sql) defines Shopify sessions, card editions, garment tags, claims, and mailing requests. It seeds the Blue Study edition. Unique constraints enforce one claim per tag and one mailing request per claim, and the app encrypts mailing addresses before storing them.

## Verify the app

Use Node 22.12 or later. Run these commands from `editions-app/`.

```sh
npm ci
npm run typecheck
npm test
```

The test builds the Worker and exercises QR issuance, claims, mailing requests, and archiving against a fresh D1 database in Miniflare using Shopify fixtures.

For local Worker development, apply the schema with `npx wrangler d1 migrations apply derver-editions-dev --local --config wrangler.jsonc` and start `npm run dev`. Use an ignored `.dev.vars` file for any local credentials.

## Release to the test store

Sign in to Wrangler and Shopify CLI. The published Worker needs `SHOPIFY_API_SECRET` and `DERVER_MAILING_KEY` in Cloudflare secret storage. Keep the mailing key across deployments so existing mailing requests can still be opened.

Set `APP_URL="https://derver-editions-dev.drvr-web.workers.dev"` in the ignored `.env.cloudflare` file. Shopify reads it while compiling the extension.

Apply the D1 schema and build and release the app from `editions-app/`.

```sh
npx wrangler d1 migrations apply derver-editions-dev --remote --config wrangler.jsonc
npm run build
npx wrangler deploy
npm run shopify -- app build --config cloudflare --no-input
rg -l -F 'https://derver-editions-dev.drvr-web.workers.dev' extensions/my-collection/dist/derver-my-collection.js &&
  npm run shopify -- app deploy --config cloudflare --no-build --allow-updates --no-input
```

Open the embedded app in the dev store after the first deployment to establish the store session. Issue a new QR tag, claim it from a buyer account, submit a fictional mailing address, and mark the request done in Admin. Check that the same request appears in the archive and the buyer sees **Mailing completed**.
