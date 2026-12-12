const assert = require("node:assert/strict");
const { createRequire } = require("node:module");
const path = require("node:path");
const { after, before, test } = require("node:test");
const { chromium } = require("playwright");

const app = path.resolve(__dirname, "../editions-app");
const { build } = createRequire(path.join(app, "package.json"))("vite");
const service = "https://editions.example.invalid";
let browser;
let bundle;

before(async () => {
  const [result] = await build({
    root: app, configFile: false, envFile: false, logLevel: "error",
    define: { "process.env.APP_URL": JSON.stringify(service) },
    esbuild: { jsx: "automatic", jsxImportSource: "preact" },
    build: {
      write: false,
      lib: { entry: "extensions/my-collection/src/Collection.tsx", name: "mountCollection", formats: ["iife"] },
    },
  });
  bundle = result.output[0].code;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});
after(async () => browser?.close());

async function openCollection(t, status) {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.evaluate(({ service, status }) => {
    // Simulate the Shopify host's field value property and account APIs.
    customElements.define("s-text-field", class extends HTMLElement { value = ""; });
    window.shopify = { sessionToken: { get: async () => "fixture" } };
    window.submissions = [];
    window.fetch = async (url, options) => {
      if (url === "shopify://customer-account/api/2026-10/graphql.json") {
        return Response.json({ data: { customer: { defaultAddress: {
          name: "Example Buyer", address1: "Example Street", city: "Zurich", countryCode: "CH", zip: "",
        } } } });
      }
      if (url !== service + "/api/collection" || options.headers.Authorization !== "Bearer fixture") {
        throw new Error("Unexpected collection request");
      }
      if (options.method === "GET") {
        return Response.json({ cards: [{ id: "card-1", title: "Editions Volume 01", editionNumber: "01", mailingRequested: false }] });
      }
      window.submissions.push(JSON.parse(options.body));
      return Response.json(status === 200 ? { id: "request-1" } : { error: "Conflict" }, { status });
    };
  }, { service, status });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mountCollection());
  await page.locator('s-section[heading="Editions Volume 01"]').waitFor();
  await page.getByText("Request printed card").click();
  await page.getByText("Review mailing address").click();
  await page.getByText("Enter the postal code for this destination.").waitFor();
  await page.locator('s-text-field[label="Postal code"]').evaluate(field => {
    field.value = "8001";
    field.dispatchEvent(new Event("input", { bubbles: true }));
  });
  await page.getByText("Review mailing address").click();
  await page.getByText("8001 Zurich").waitFor();
  assert.equal(await page.getByText("Editions Volume 01", { exact: true }).count(), 1);
  await page.getByText("Confirm mailing request").click();
  await page.getByText("Mailing requested", { exact: true }).waitFor();
  return page;
}

test("Buyers review the corrected saved address before submitting a single mailing", async t => {
  const page = await openCollection(t, 200);
  assert.deepEqual(await page.evaluate(() => window.submissions), [{
    claimId: "card-1",
    address: { recipient: "Example Buyer", street: "Example Street", apartment: "", city: "Zurich",
      countryCode: "CH", postalCode: "8001", region: "" },
  }]);
  assert.equal(await page.locator("s-banner").count(), 0);
});

test("A conflicting confirmation tells the buyer the original address was kept", async t => {
  const page = await openCollection(t, 409);
  assert.match(await page.locator("s-banner").innerText(), /already confirmed for a different address/);
  assert.equal(await page.getByText("Confirm mailing request").count(), 0);
});

test("The accounts editor preview does not load a buyer's collection", async t => {
  const page = await browser.newPage();
  t.after(() => page.close());
  page.setDefaultTimeout(5000);
  await page.evaluate(() => {
    window.previewTokenRequests = 0;
    window.shopify = {
      extension: { editor: { type: "checkout" } },
      sessionToken: { get: async () => { window.previewTokenRequests++; throw new Error("No buyer session"); } },
    };
  });
  await page.addScriptTag({ content: bundle });
  await page.evaluate(() => window.mountCollection());
  await page.getByText("Customers can view their redeemed Editions here after signing in.").waitFor();
  assert.equal(await page.evaluate(() => window.previewTokenRequests), 0);
  assert.equal(await page.locator("s-banner").count(), 0);
});
