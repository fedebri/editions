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

## Preview the storefront

Upload `derver-editions-theme.zip` from **Online Store → Themes → Import theme → Upload zip file** and open the imported theme’s preview. Run this command from the repository root to rebuild the ZIP.

```sh
python3 -m zipfile -c derver-editions-theme.zip assets config layout locales sections snippets templates
```

In the theme editor, **Editions banner** controls the image and copy. **Featured Editions** accepts up to four products. Its default uses published Online Store products. An empty store shows preview tiles without purchase links.

The banner’s **How Editions works** button opens the store-owner guide at `/?view=editions`. The header and guide link to **Claim** through the Editions app proxy. The guide’s sample QR opens a reusable walkthrough. In **Theme settings → Derver Editions**, paste the customer-facing **My collection** page URL once the app page is available. The collection link opens Shopify customer accounts until a direct URL is set.

For GitHub sync, connect the branch with the theme folders at its root in **Online Store → Themes → Add theme → Connect from GitHub**.

For the app, connect the same GitHub repo to **Workers & Pages → derver-editions-dev → Settings → Builds**. Once connected, open **Build configuration** and set the root directory to `editions-app`, the build command to `npm run build`, and the deploy command to `npx wrangler deploy`. Under **Build watch paths**, replace the default include path `*` with `editions-app/*` to trigger builds only for app changes. See the [app setup](#release-to-the-test-store) for the D1 schema and Shopify extension release.

## Brand Shopify customer accounts

Open **Settings → Checkout → Configurations → Edit** and select **Profile** in the page selector. In the account **Header**, upload [the square Derver mark](../assets/derver-editions-mark.png). Set the account **Main** background to `#F8F8F5` and accent to `#1643C9`. Preview Profile and My collection together and save the account configuration. The theme ZIP styles the online store, while Shopify saves account styles in this editor. [Shopify account branding](https://help.shopify.com/en/manual/customers/customer-accounts/customize-customer-accounts/customize)

## Local checks

Run Shopify Theme Check on the theme directories, or extract the ZIP into a temporary directory and run `shopify theme check --path <extracted-directory> --fail-level warning`. The browser fixtures use Node’s test runner with LiquidJS and Playwright installed in a temporary directory.

```sh
qa_dir=$(mktemp -d)
npm install --prefix "$qa_dir" liquidjs@10.31.0 playwright@1.62.1
"$qa_dir/node_modules/.bin/playwright" install chromium
NODE_PATH="$qa_dir/node_modules" node --test tests/theme.test.cjs
```

## Banner artwork

The [default banner](../assets/editions-banner.webp) was made with the built-in ImageGen tool using this prompt.

> Editorial product still life for the image half of the Derver Editions Shopify homepage. Photograph a single vivid electric-cobalt collectible card, thick matte uncoated paper with a subtle abstract blue-on-blue printed study, resting at a slight diagonal on the folded chest pocket of a charcoal workwear jacket. Authentic twill seams, indigo fibers, natural hard side light, shadow and restrained film grain. Tight square crop, card near the center with the full silhouette and garment texture visible. Deep ink-blue tones and a luminous blue card, quiet high-end fashion lookbook. No people, lettering, QR codes, logos, borders or watermark.
