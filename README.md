# Derver Editions

Derver Editions connects garments sold by third-party stockists to a branded Shopify experience. Staff issue a QR tag for a specific product variant and stockist. Buyers scan the tag, sign in with Shopify, and claim a collectible in **My collection**. Buyers can request a printed card, and staff track those requests in a mailing queue.

The [Shopify test storefront](https://derver-editions-dev.myshopify.com/) uses the Liquid theme at the repository root. The [Editions app](editions-app/README.md) runs on Cloudflare Workers with D1, Cloudflare’s SQLite database. It serves the embedded Shopify admin app, the storefront claim proxy, and the API for the My Collection customer-account extension.

## What the app handles

- **Tag issuance.** Staff choose an existing Shopify variant and an Editions stockist, download its QR tag, and see generated and redeemed counts.
- **Collecting.** Each tag can be claimed once. The buyer sees the garment associated with the tag and can revisit the collectible from their Shopify account.
- **Mailing.** The app stores the confirmed mailing address encrypted. Staff can mark a request as done and find it in the mailing archive.

The storefront’s [How Editions works](https://derver-editions-dev.myshopify.com/?view=editions) page includes a sample QR. For the staff and buyer flow, see the [workflow tests](EDITIONS_WORKFLOW_TESTS.md).

## Preview the storefront

Upload `derver-editions-theme.zip` from **Online Store → Themes → Import theme → Upload zip file** and open the imported theme’s preview. Run this command from the repository root to rebuild the ZIP.

```sh
python3 -m zipfile -c derver-editions-theme.zip assets config layout locales sections snippets templates
```

In the theme editor, **Editions banner** controls the image and copy. **Featured Editions** accepts up to four products. Its default uses published Online Store products. An empty store shows preview tiles without purchase links.

The banner’s **How Editions works** button opens the store-owner guide at `/?view=editions`. The header and guide link to **Claim** through the Editions app proxy. The guide’s sample QR opens a reusable walkthrough. In **Theme settings → Derver Editions**, paste the customer-facing **My collection** page URL once the app page is available. The collection link opens Shopify customer accounts until a direct URL is set.

For GitHub sync, connect the branch with the theme folders at its root in **Online Store → Themes → Add theme → Connect from GitHub**.

For the app, connect the same GitHub repo to **Workers & Pages → derver-editions-dev → Settings → Builds**. Once connected, open **Build configuration** and set the root directory to `editions-app`, the build command to `npm run build`, and the deploy command to `npx wrangler deploy`. Under **Build watch paths**, replace the default include path `*` with `editions-app/*` to trigger builds only for app changes. See the [app setup](editions-app/README.md) for the D1 schema and Shopify extension release.

## Brand Shopify customer accounts

Open **Settings → Checkout → Configurations → Edit** and select **Profile** in the page selector. In the account **Header**, upload [the square Derver mark](assets/derver-editions-mark.png). Set the account **Main** background to `#F8F8F5` and accent to `#1643C9`. Preview Profile and My collection together and save the account configuration. The theme ZIP styles the online store, while Shopify saves account styles in this editor. [Shopify account branding](https://help.shopify.com/en/manual/customers/customer-accounts/customize-customer-accounts/customize)

## Local checks

Run Shopify Theme Check on the theme directories, or extract the ZIP into a temporary directory and run `shopify theme check --path <extracted-directory> --fail-level warning`. The browser fixtures use Node’s test runner with LiquidJS and Playwright installed in a temporary directory.

```sh
qa_dir=$(mktemp -d)
npm install --prefix "$qa_dir" liquidjs@10.31.0 playwright@1.62.1
"$qa_dir/node_modules/.bin/playwright" install chromium
NODE_PATH="$qa_dir/node_modules" node --test tests/theme.test.cjs
```

Run `npm run typecheck` and `npm test` from `editions-app/` for the Worker and D1 integration checks. The integration test covers tag issuance, competing claims, mailing retries, and archiving using Shopify fixtures.

## Banner artwork

The [default banner](assets/editions-banner.webp) was made with the built-in ImageGen tool using this prompt.

> Editorial product still life for the image half of the Derver Editions Shopify homepage. Photograph a single vivid electric-cobalt collectible card, thick matte uncoated paper with a subtle abstract blue-on-blue printed study, resting at a slight diagonal on the folded chest pocket of a charcoal workwear jacket. Authentic twill seams, indigo fibers, natural hard side light, shadow and restrained film grain. Tight square crop, card near the center with the full silhouette and garment texture visible. Deep ink-blue tones and a luminous blue card, quiet high-end fashion lookbook. No people, lettering, QR codes, logos, borders or watermark.
