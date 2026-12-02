# Derver collectible cards

The local Shopify app in `editions-app/` connects a concealed garment QR to the buyer’s Shopify account, saves Blue Study to **My collection**, and sends the buyer’s confirmed address to a private staff mailing queue. Start the dev-store preview at step 6 in the local `SHOPIFY_DEV_SETUP.md`.

Open the local `index.html` to preview a scanned tag, simulate sign-in, collect Blue Study and request a printed card using fictional details. The browser remembers the claim and mailing status. Address fields stay in memory.

The Derver development theme at the repository root opens in demo mode. The local theme ZIP (`derver-collectibles.zip`) is available for manual upload. Once the account page is available, enable **Theme settings → Derver collection → Use the connected collection** to show the account link on the storefront. Each garment has its own claim URL, generated from the embedded app. Rebuild the ZIP with `python3 mockup/package_theme.py`.

For GitHub sync, use the branch with the theme folders at its root. In the dev store, go to **Online Store → Themes → Add theme → Connect from GitHub** and select that branch. Edit the root theme files for GitHub sync. The ZIP builder packages the standalone mockup for manual upload.

The app, browser mockup, ZIP, and dev-store guide are local companion files excluded from the theme branch. Earlier ALFIE work is preserved under `archive/`.
