# Derver Editions

The Shopify theme at the repository root is for `derver-editions-dev.myshopify.com`. It opens with a full-width Editions banner and up to four featured products. Product pages use Shopify’s cart and checkout. The header wordmark links home, alongside Contact and the native Shopify Profile.

## Preview the storefront

Upload `derver-editions-theme.zip` from **Online Store → Themes → Import theme → Upload zip file** and open the imported theme’s preview. Run this command from the repository root to rebuild the ZIP.

```sh
python3 -m zipfile -c derver-editions-theme.zip assets config layout locales sections snippets templates
```

In the theme editor, **Editions banner** controls the image and copy. **Featured Editions** accepts up to four products. Its default uses published Online Store products. An empty store shows preview tiles without purchase links.

The banner’s **How Editions works** button opens the store-owner guide at `/?view=editions`. The header and guide link to **Claim** through the Editions app proxy. The guide’s sample QR opens a reusable walkthrough. In **Theme settings → Derver Editions**, paste the customer-facing **My collection** page URL once the app page is available. The collection link opens Shopify customer accounts until a direct URL is set.

For GitHub sync, connect the branch with the theme folders at its root in **Online Store → Themes → Add theme → Connect from GitHub**.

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

## Local app and claim demo

The local Shopify app in `editions-app/` records the Shopify variant and stockist selected for each new QR. It saves the claimed Blue Study edition to the buyer’s **My collection** and sends confirmed mailing requests to a private staff queue. Staff can mark a request as done and find it in **Mailing archive**. Start the dev-store app preview at step 6 in the local `SHOPIFY_DEV_SETUP.md`, then follow [the workflow tests](EDITIONS_WORKFLOW_TESTS.md).

Open the local `index.html` to simulate sign-in, collect Blue Study and request a printed card with fictional details. Address fields stay in memory. Run `python3 mockup/package_theme.py` to rebuild its separate `derver-collectibles.zip`.

The app, browser mockup, ZIP files, and dev-store guide are local companion files excluded from the theme branch. Earlier ALFIE work is preserved under `archive/`.

## Banner artwork

The [default banner](assets/editions-banner.webp) was made with the built-in ImageGen tool using this prompt.

> Editorial product still life for the image half of the Derver Editions Shopify homepage. Photograph a single vivid electric-cobalt collectible card, thick matte uncoated paper with a subtle abstract blue-on-blue printed study, resting at a slight diagonal on the folded chest pocket of a charcoal workwear jacket. Authentic twill seams, indigo fibers, natural hard side light, shadow and restrained film grain. Tight square crop, card near the center with the full silhouette and garment texture visible. Deep ink-blue tones and a luminous blue card, quiet high-end fashion lookbook. No people, lettering, QR codes, logos, borders or watermark.
