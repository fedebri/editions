const assert = require("node:assert/strict");
const { existsSync, readFileSync } = require("node:fs");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { Liquid } = require("liquidjs");
const { chromium } = require("playwright");

const theme = path.resolve(__dirname, "..");
const host = "https://derver.test";
const engine = new Liquid({ root: path.join(theme, "snippets"), extname: ".liquid" });
const read = file => readFileSync(path.join(theme, file), "utf8");

const money = cents => (Number(cents) / 100).toLocaleString("en-US", {
  style: "currency",
  currency: "USD",
});
engine.registerFilter("money", money);
engine.registerFilter("money_with_currency", cents => money(cents) + " USD");
engine.registerFilter("asset_url", asset => "/assets/" + asset);
engine.registerFilter("stylesheet_tag", url => '<link rel="stylesheet" href="' + url + '">');
engine.registerFilter("image_url", image => image.src);
engine.registerFilter("image_tag", (src, ...attributes) => {
  const { widths, sizes, ...html } = Object.fromEntries(attributes);
  const props = Object.entries(html).map(([key, value]) => key + '="' + value + '"').join(" ");
  return '<img src="' + src + '" width="160" height="160" ' + props + '>';
});
engine.registerFilter("placeholder_svg_tag", name => '<svg data-placeholder="' + name + '" viewBox="0 0 1 1"></svg>');
engine.registerFilter("default_errors", errors => errors ?? "");

// Simulate the Shopify-owned forms and their response data in the local fixture.
engine.registerTag("form", {
  parse(token, tokens) {
    this.kind = token.args.match(/^'([^']+)'/)[1];
    this.contents = [];
    const stream = this.liquid.parser.parseStream(tokens);
    stream.on("template", template => this.contents.push(template));
    stream.on("tag:endform", () => stream.stop());
    stream.start();
  },
  *render(context, emitter) {
    const action = { product: "/cart/add", storefront_password: "/password" }[this.kind];
    emitter.write('<form method="post" action="' + action + '">');
    context.push({ form: {} });
    yield this.liquid.renderer.renderTemplates(this.contents, context, emitter);
    context.pop();
    emitter.write("</form>");
  },
});

const image = { src: "/assets/editions-banner.webp", alt: "Cobalt edition artwork" };
const alternateImage = { src: "/assets/derver-editions-mark.png", alt: "Derver mark" };
const variants = [
  { id: 401, title: "Ink / S", price: 18000, available: true, featured_image: image },
  { id: 402, title: "Ink / M", price: 16000, compare_at_price: 18000, available: true, featured_image: alternateImage },
  { id: 403, title: "Ink / L", price: 18000, available: false },
];
const products = ["Canvas jacket", "Work shirt", "Cotton knit", "Relaxed trousers", "Canvas cap"].map((title, index) => ({
  title, url: "/products/" + title.toLowerCase().replaceAll(" ", "-"),
  price_min: 16000, price_varies: index === 0, available: index !== 3,
}));
const jacket = {
  ...products[0],
  description: "<p>Heavy cotton canvas.</p>",
  variants,
  first_available_variant: variants[0],
  selected_or_first_available_variant: variants[0],
};
const base = {
  request: { locale: { iso_code: "en" }, page_type: "index" },
  template: { name: "index" },
  page_title: "Derver Editions",
  canonical_url: host + "/",
  routes: {
    root_url: "/",
    cart_url: "/cart",
    account_url: "/account",
    account_profile_url: "/account/profile",
  },
  settings: { collection_url: "/account/my-collection" },
  pages: { contact: { url: "/pages/contact" } },
  collections: { all: { products } },
};

async function renderPage(name, data = {}) {
  const context = {
    ...base,
    request: { ...base.request, page_type: name.split(".")[0] },
    template: { name: name.split(".")[0], suffix: name.split(".")[1] },
    ...data,
  };
  const shopifyObjects = { globals: context };
  if (name === "index") {
    const { sections, order } = JSON.parse(read("templates/index.json"));
    const html = await Promise.all(order.map(async id => {
      const file = read("sections/" + sections[id].type + ".liquid");
      const [source, schema] = file.split("{% schema %}");
      const settings = Object.fromEntries(
        JSON.parse(schema.split("{% endschema %}")[0]).settings.map(item => [item.id, item.default])
      );
      return engine.parseAndRender(source, {
        ...context,
        section: { id, settings: { ...settings, ...data.sections?.[id] } },
      }, shopifyObjects);
    }));
    context.content_for_layout = html.join("");
  } else {
    context.content_for_layout = await engine.parseAndRender(
      read("templates/" + name + ".liquid").replace("{% layout 'theme' %}", ""),
      context,
      shopifyObjects
    );
  }
  return engine.parseAndRender(read("layout/theme.liquid"), context, shopifyObjects);
}

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});
after(async () => { await browser?.close(); });

async function fixturePage(t, viewport) {
  const page = await browser.newPage({ viewport });
  t.after(() => page.close());
  await page.route(host + "/assets/*", async route => {
    const asset = path.basename(new URL(route.request().url()).pathname);
    await route.fulfill({ path: path.join(theme, "assets", asset) });
  });
  return page;
}

async function show(page, requestPath, template, data) {
  await page.route(host + requestPath, async route => {
    await route.fulfill({ contentType: "text/html", body: await renderPage(template, data) });
  });
  await page.goto(host + requestPath);
}

test("Home shows an edge-to-edge Editions banner, four products and simplified navigation", async t => {
  for (const width of [1440, 390, 320]) {
    const page = await fixturePage(t, { width, height: 900 });
    const errors = [];
    page.on("pageerror", error => errors.push(error.message));
    await show(page, "/", "index");
    assert.equal(await page.getByRole("heading", { name: "Derver Editions" }).count(), 1);
    assert.match(await page.locator(".banner").innerText(), /hidden QR.*printed copy/s);
    assert.equal(await page.getByRole("link", { name: "How Editions works" }).getAttribute("href"), "/?view=editions");
    const nav = page.getByRole("navigation", { name: "Main navigation" });
    assert.deepEqual(await nav.getByRole("link").evaluateAll(links =>
      links.map(link => link.getAttribute("aria-label") ?? link.textContent.trim())), ["Contact", "Profile", "Cart"]);
    const wordmark = page.getByRole("link", { name: "Derver Editions" });
    assert.equal(await wordmark.getAttribute("href"), "/");
    assert.equal(await wordmark.getAttribute("aria-current"), "page");
    assert.equal(await nav.getByRole("link", { name: "Contact" }).getAttribute("href"), "/pages/contact");
    assert.equal(await nav.getByRole("link", { name: "Profile" }).getAttribute("href"), "/account/profile");
    const cart = nav.getByRole("link", { name: "Cart", exact: true });
    assert.equal(await cart.getAttribute("href"), "/cart");
    const cartBox = await cart.boundingBox();
    assert.ok(cartBox.width >= 44 && cartBox.height >= 44);
    assert.equal(await page.locator(".product-card").count(), 4);
    assert.equal(await page.getByRole("link", { name: /Relaxed trousers.*Sold out/s }).count(), 1);
    assert.match(await page.locator("footer").innerText(), /^© \d{4} Derver$/);
    assert.equal(await page.locator("form").count(), 0);
    assert.ok(await page.locator(".banner img").evaluate(img => img.naturalWidth > 0));
    const banner = await page.locator(".banner").boundingBox();
    assert.equal(banner.x, 0);
    assert.equal(banner.width, width);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    assert.deepEqual(errors, []);
    if (process.env.THEME_SCREENSHOT_DIR && width !== 320) {
      assert.ok(existsSync(process.env.THEME_SCREENSHOT_DIR));
      await page.screenshot({
        path: path.join(process.env.THEME_SCREENSHOT_DIR, "derver-preview-" + width + ".png"),
        fullPage: true,
      });
    }
  }
});

test("The banner opens the merchant guide and collectors can access their account from it", async t => {
  for (const width of [1440, 390]) {
    const page = await fixturePage(t, { width, height: 900 });
    const guidePath = "/?view=editions";
    await page.route(host + guidePath, async route => {
      await route.fulfill({ contentType: "text/html", body: await renderPage("index.editions") });
    });
    await show(page, "/", "index");
    await page.getByRole("link", { name: "How Editions works" }).click();
    assert.equal(page.url(), host + guidePath);
    assert.equal(await page.title(), "How Editions works · Derver Editions");
    assert.equal(await page.locator('link[rel="canonical"]').getAttribute("href"), host + guidePath);
    assert.equal(await page.getByRole("heading", { name: "From garment tag to collectible" }).count(), 1);
    assert.doesNotMatch(await page.getByText(/^A claim links/).innerText(), /Sales totals and attribution/);
    assert.ok(await page.getByText(/return to their account or create one on your website/).isVisible());
    assert.ok(await page.getByText(/try collecting Editions Volume 01/).isVisible());
    assert.equal(await page.getByRole("link", { name: "My collection" }).getAttribute("href"), "/account/my-collection");
    assert.equal(await page.locator('a[href="/apps/derver-cards"]').count(), 0);
    assert.equal(await page.getByRole("link", { name: "Open sample claim" }).getAttribute("href"), "/apps/derver-cards/sample");
    const tagImages = page.getByRole("img", { name: /QR code from/ });
    assert.equal(await tagImages.count(), 2);
    for (const [label, asset] of [
      ["Begonia argyrostigma QR code from Rinascente", "begonia-argyrostigma-001-rinascente.png"],
      ["Dischidia nummularia QR code from Oberpollinger", "dischidia-nummularia-001-oberpollinger.png"],
    ]) {
      const code = page.getByRole("img", { name: label });
      assert.equal(await code.getAttribute("src"), "/assets/" + asset);
      await code.scrollIntoViewIfNeeded();
      assert.equal(await code.evaluate(async image => {
        await image.decode();
        return image.naturalWidth;
      }), 360);
    }
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    if (process.env.THEME_SCREENSHOT_DIR) {
      await page.screenshot({
        path: path.join(process.env.THEME_SCREENSHOT_DIR, "editions-guide-" + width + ".png"),
        fullPage: true,
      });
    }
  }
});

test("The sample claim follows a customized app proxy", async t => {
  const page = await fixturePage(t);
  await show(page, "/?view=editions", "index.editions", { settings: { claim_proxy_path: "/tools/editions/" } });
  assert.equal(await page.locator('a[href="/tools/editions"]').count(), 0);
  assert.equal(await page.getByRole("link", { name: "Open sample claim" }).getAttribute("href"), "/tools/editions/sample");
});

test("The homepage accepts a selected assortment and a merchant banner image", async t => {
  const page = await fixturePage(t);
  await show(page, "/", "index", {
    sections: {
      banner: { image: alternateImage },
      products: { products: [products[4], products[1]] },
    },
  });
  assert.equal(await page.locator(".banner img").getAttribute("src"), alternateImage.src);
  assert.deepEqual(await page.locator(".product-card__title").allTextContents(), ["Canvas cap", "Work shirt"]);
});

test("An empty store offers contact and account links and previews four empty product slots", async t => {
  const page = await fixturePage(t);
  await show(page, "/", "index", { pages: {}, settings: {}, collections: { all: { products: [] } } });
  assert.equal(await page.locator(".product-card").count(), 0);
  assert.equal(await page.locator(".product-grid [data-placeholder]").count(), 4);
  await page.route(host + "/?view=contact", async route => {
    await route.fulfill({ contentType: "text/html", body: await renderPage("index.contact", { pages: {} }) });
  });
  await page.getByRole("link", { name: "Contact" }).click();
  assert.equal(await page.getByRole("heading", { name: "Contact" }).count(), 1);
  assert.equal(await page.getByRole("link", { name: "info@derver.studio" }).getAttribute("href"), "mailto:info@derver.studio");
  assert.equal(await page.locator("form").count(), 0);
});

test("The guide points to Shopify accounts when a collection page URL is absent", async t => {
  const page = await fixturePage(t);
  await show(page, "/?view=editions", "index.editions", { settings: {} });
  assert.equal(await page.getByRole("link", { name: "My collection" }).getAttribute("href"), "/account");
});

test("Both published contact templates display the Editions invitation and email link", async t => {
  const page = await fixturePage(t);
  for (const [handle, template] of [["contact", "page"], ["contact-editions", "page.contact"]]) {
    const url = "/pages/" + handle;
    await show(page, url, template, { page: { handle, title: "Contact", url } });
    assert.ok(await page.getByText("Interested in bringing Editions to your Shopify store?", { exact: false }).isVisible());
    assert.equal(await page.getByRole("link", { name: "info@derver.studio" }).getAttribute("href"), "mailto:info@derver.studio");
    assert.equal(await page.locator("form").count(), 0);
  }
});

test("Product options update price and media and submit the selected variant to Shopify’s cart route", async t => {
  const page = await fixturePage(t);
  await show(page, jacket.url, "product", { product: jacket });
  const select = page.getByLabel("Variant");
  assert.equal(await select.inputValue(), "401");
  assert.equal(await select.locator('option[value="403"]').isDisabled(), true);
  await select.selectOption("402");
  assert.equal(await page.locator("#ProductPrice").innerText(), "$160.00");
  assert.equal(await page.locator("#ProductComparePrice").innerText(), "$180.00");
  assert.equal(await page.locator("#ProductImage").getAttribute("src"), alternateImage.src);
  await page.getByLabel("Quantity").fill("2");
  await page.route(host + "/cart/add", route => route.fulfill({ body: "Cart fixture" }));
  const posted = page.waitForRequest(host + "/cart/add");
  await page.getByRole("button", { name: "Add to cart" }).click();
  const values = new URLSearchParams((await posted).postData());
  assert.equal(values.get("id"), "402");
  assert.equal(values.get("quantity"), "2");
});

test("A sold-out deep link keeps the requested size until the buyer changes it", async t => {
  const page = await fixturePage(t);
  await show(page, jacket.url + "?variant=403", "product", {
    product: { ...jacket, featured_image: image, selected_or_first_available_variant: variants[2] },
  });
  const select = page.getByLabel("Variant");
  assert.equal(await select.inputValue(), "403");
  assert.ok(await page.getByRole("button", { name: "Sold out" }).isDisabled());
  await select.selectOption("402");
  assert.ok(await page.getByRole("button", { name: "Add to cart" }).isEnabled());
  assert.equal(await page.locator("#ProductPrice").innerText(), "$160.00");
  assert.equal(await page.locator("form").evaluate(form => new FormData(form).get("id")), "402");
});

test("Option links preserve variants beyond 250 and block unavailable combinations", async t => {
  const page = await fixturePage(t);
  const many = Array.from({ length: 251 }, (_, i) => ({ ...variants[0], id: i + 1 }));
  function product(color, size, selected) {
    return {
      ...jacket, variants_count: many.length, variants: many.slice(0, 250),
      selected_or_first_available_variant: selected,
      options_with_values: [
        { name: "Color", position: 1, values: [
          { id: 51, name: "Ink", selected: color === 51, available: true },
          { id: 52, name: "Sand", selected: color === 52, available: true },
        ] },
        { name: "Size", position: 2, values: [
          { id: 61, name: "S", selected: size === 61, available: true },
          { id: 62, name: "M", selected: size === 62, available: color === 51 },
        ] },
      ],
    };
  }
  const renderVariant = (ids, data) => page.route(host + jacket.url + "?option_values=" + ids, async route => {
    await route.fulfill({ contentType: "text/html", body: await renderPage("product", { product: data }) });
  });
  await renderVariant("52,62", product(52, 62, null));
  await renderVariant("52,61", product(52, 61, many[0]));
  await show(page, jacket.url + "?variant=251", "product", { product: product(51, 62, many[250]) });
  const id = page.locator('form input[name="id"]');
  assert.equal(await id.inputValue(), "251");
  assert.equal(await page.getByRole("link", { name: "Sand" }).getAttribute("href"), jacket.url + "?option_values=52,62");
  await page.getByRole("link", { name: "Sand" }).click();
  await page.waitForURL(host + jacket.url + "?option_values=52,62");
  assert.equal(await id.count(), 0);
  assert.ok(await page.getByRole("button", { name: "Unavailable" }).isDisabled());
  await page.getByRole("link", { name: "S", exact: true }).click();
  await page.waitForURL(host + jacket.url + "?option_values=52,61");
  assert.equal(await id.inputValue(), "1");
  assert.ok(await page.getByRole("button", { name: "Add to cart" }).isEnabled());
});

test("Single-variant products submit their hidden ID and sold-out products offer no purchase form", async t => {
  const page = await fixturePage(t);
  await show(page, "/products/single", "product", { product: { ...jacket, has_only_default_variant: true } });
  assert.equal(await page.locator('form input[name="id"]').getAttribute("value"), "401");
  await show(page, "/products/unavailable", "product", { product: { ...jacket, available: false } });
  assert.equal(await page.getByRole("button", { name: "Add to cart" }).count(), 0);
  assert.ok(await page.getByText("Sold out", { exact: true }).isVisible());
});

test("The header Cart link opens the cart with update, remove and checkout controls", async t => {
  const page = await fixturePage(t);
  const cartData = {
    cart: {
      "empty?": false,
      total_price: 32000,
      items: [{
        url: jacket.url, url_to_remove: "/cart/change?line=1&quantity=0",
        title: jacket.title + " - " + variants[1].title,
        product: jacket, variant: variants[1], quantity: 2, final_line_price: 32000,
      }],
    },
  };
  await page.route(host + "/cart", async route => {
    await route.fulfill({ contentType: "text/html", body: await renderPage("cart", cartData) });
  });
  await show(page, "/", "index");
  const cartLink = page.getByRole("link", { name: "Cart", exact: true });
  await cartLink.click();
  assert.equal(page.url(), host + "/cart");
  assert.equal(await page.getByLabel(/Quantity/).inputValue(), "2");
  assert.equal(await page.getByRole("link", { name: /Remove Canvas jacket/ }).count(), 1);
  assert.equal(await page.getByRole("button", { name: "Update cart" }).getAttribute("name"), "update");
  assert.equal(await page.getByRole("button", { name: "Check out" }).getAttribute("name"), "checkout");
  assert.equal(await cartLink.getAttribute("aria-current"), "page");
});
