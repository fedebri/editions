# Derver Editions app

The app runs on Cloudflare Workers with D1 (SQLite). It serves the embedded Shopify admin app, the storefront claim proxy, and the API for My collection. The Liquid storefront theme sits at the [repository root](../README.md).

The [D1 migrations](cloudflare/migrations/) define Shopify sessions, card editions, garment tags, claims, and mailing requests. They seed the Blue Study edition. Unique constraints enforce one claim per tag and one mailing request per claim. The app encrypts mailing addresses before storing them.

The extension and Worker use the same [destination rules](shared/collection.ts) for new requests. The country codes and required postal and region fields follow Google's [address metadata](https://github.com/google/libaddressinput/blob/master/common/src/main/java/com/google/i18n/addressinput/common/RegionDataConstants.java). Retrying the same address returns the original request. A different address produces a warning and leaves the confirmed destination intact.

## Verify the app

Use Node 22.19.0 or later. Run these commands from `editions-app/`.

```sh
npm ci
npm run typecheck
npm test
```

The tests build the Worker and exercise migrations, QR issuance and downloads, claims, mailing requests, archiving, and delayed uninstall events against a local D1 database in Miniflare using Shopify fixtures.

For local Worker development, apply the schema with `npx wrangler d1 migrations apply derver-editions-dev --local --config wrangler.jsonc` and start `npm run dev`. Use an ignored `.dev.vars` file for any local credentials.

## Release to the test store

Sign in to Wrangler and Shopify CLI. The published Worker needs `SHOPIFY_API_SECRET` and `DERVER_MAILING_KEY` in Cloudflare secret storage. Keep the mailing key across deployments so existing mailing requests can still be opened.

Set `APP_URL="https://derver-editions-dev.drvr-web.workers.dev"` in the ignored `.env.cloudflare` file. Shopify reads it while compiling the extension.

Run these commands from `editions-app/`. The deploy command applies pending D1 migrations to the `DB` binding and deploys the Worker only if the schema update succeeds.

```sh
npm run build
npm run deploy
npm run shopify -- app build --config cloudflare --no-input
rg -l -F 'https://derver-editions-dev.drvr-web.workers.dev' extensions/my-collection/dist/derver-my-collection.js &&
  npm run shopify -- app deploy --config cloudflare --no-build --allow-updates --no-input
```

Open the embedded app in the dev store after the first deployment to establish the store session. Issue a new QR tag, claim it from a buyer account, submit a fictional mailing address, and mark the request done in Admin. Check that the same request appears in the archive and the buyer sees **Mailing completed**.

## Keep printed tags working

New tags encode `TAG_ORIGIN/t/<code>`. Keep that HTTPS origin routed to the Worker for the lifetime of the printed tags. The Worker looks up the tag’s shop and redirects to its current [Shopify app proxy](https://shopify.dev/docs/apps/build/online-store/app-proxies). The downloaded PNG uses the same signed image as the preview.

If you change the proxy path in Shopify Admin, update `SHOPIFY_APP_PROXY_PATH` in [wrangler.jsonc](wrangler.jsonc) and **Theme settings → Derver Editions → Claim app proxy path** to match. Both default to `/apps/derver-cards`. Older tags link directly to that Shopify path. Keep it working for those tags or arrange forwarding before changing it.

The stockist picker caches a nonempty list for up to 30 seconds per Worker instance. Reload after that interval to see a new entry. The app checks the selected variant and stockist with Shopify each time you issue a tag.

## Preview the storefront

Upload `derver-editions-theme.zip` from **Online Store → Themes → Import theme → Upload zip file** and open the imported theme’s preview. Run this command from the repository root to rebuild the ZIP.

```sh
python3 -m zipfile -c derver-editions-theme.zip assets config layout locales sections snippets templates
```

In the theme editor, **Editions banner** controls the image and copy. **Featured Editions** accepts up to four products. Its default uses published Online Store products. An empty store shows preview tiles without purchase links.

The banner’s **How Editions works** button opens the store-owner guide at `/?view=editions`. The header and guide link to **Claim** through the Editions app proxy. The guide’s sample QR opens a reusable walkthrough. In **Theme settings → Derver Editions**, paste the customer-facing **My collection** page URL once the app page is available. The collection link opens Shopify customer accounts until a direct URL is set.

For GitHub sync, connect the branch with the theme folders at its root in **Online Store → Themes → Add theme → Connect from GitHub**.

For the app, connect the same GitHub repo to **Workers & Pages → derver-editions-dev → Settings → Builds**. Once connected, set the root directory to `editions-app` and the build command to `npm run build`. Set the production deploy command to `npm run deploy` once the connected branch contains that script. Select a dedicated build token with Worker deployment permissions and **D1 Edit** for the test account. The Cloudflare-generated token omits D1 Edit by default. Keep the migration command on the production branch so preview builds cannot apply changes to the test store database.

Under **Build watch paths**, replace the default include path `*` with `editions-app/*` to trigger builds only for app changes. See the [app setup](#release-to-the-test-store) for the Shopify extension release.

## Brand Shopify customer accounts

Open **Settings → Checkout → Configurations → Edit** and select **Profile** in the page selector. In the account **Header**, upload [the square Derver mark](../assets/derver-editions-mark.png). Set the account **Main** background to `#F8F8F5` and accent to `#1643C9`. Preview Profile and My collection together and save the account configuration. The theme ZIP styles the online store, while Shopify saves account styles in this editor. [Shopify account branding](https://help.shopify.com/en/manual/customers/customer-accounts/customize-customer-accounts/customize)

## Local checks

Run Shopify Theme Check on the theme directories, or extract the ZIP into a temporary directory and run `shopify theme check --path <extracted-directory> --fail-level warning`. After installing the app dependencies above, run these browser checks from the repository root. They render the Liquid storefront and the My collection extension in Chromium with local Shopify fixtures.

```sh
qa_dir=$(mktemp -d)
npm install --prefix "$qa_dir" liquidjs@10.31.0 playwright@1.62.1
"$qa_dir/node_modules/.bin/playwright" install chromium
NODE_PATH="$qa_dir/node_modules" node --test tests/theme.test.cjs tests/collection.test.cjs
```

## Banner artwork

The [default banner](../assets/editions-banner.webp) was made with the built-in ImageGen tool using this prompt.

> Editorial product still life for the image half of the Derver Editions Shopify homepage. Photograph a single vivid electric-cobalt collectible card, thick matte uncoated paper with a subtle abstract blue-on-blue printed study, resting at a slight diagonal on the folded chest pocket of a charcoal workwear jacket. Authentic twill seams, indigo fibers, natural hard side light, shadow and restrained film grain. Tight square crop, card near the center with the full silhouette and garment texture visible. Deep ink-blue tones and a luminous blue card, quiet high-end fashion lookbook. No people, lettering, QR codes, logos, borders or watermark.
