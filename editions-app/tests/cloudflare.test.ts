import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { glob, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { SignJWT } from "jose";
import { convertV4MiniflareOptions, Miniflare, Response as WorkerResponse } from "miniflare";
import { skuSelection } from "../app/sku-selection";

const shop = "editions-fixture.myshopify.com";
const otherShop = "second-fixture.myshopify.com";
const appUrl = "https://editions.example.invalid";
const appKey = "fixture-client";
const secret = randomBytes(32).toString("hex");
const userAgent = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const scopes = "read_products,write_app_proxy,customer_read_customers";
const stockist = { id: "gid://shopify/Metaobject/901", displayName: "Fixture Stockist" };
const variant = {
  id: "gid://shopify/ProductVariant/701", sku: "TEST-JACKET", title: "Ink / M",
  media: { nodes: [] },
  product: { title: "Fixture jacket", hasOnlyDefaultVariant: false, featuredMedia: null },
};
const address = { recipient: "Test Recipient", street: "1 Example Street", apartment: "",
  city: "Paris", region: "", postalCode: "75001", countryCode: "FR" };

test("the product picker selects one SKU and labels products with a default variant", () => {
  const product = {
    id: "gid://shopify/Product/70", title: "Fixture jacket", hasOnlyDefaultVariant: true,
    variants: [{ id: variant.id, sku: variant.sku, title: "Default Title" }],
  };
  assert.deepEqual(skuSelection([product]), {
    selection: { productId: product.id, id: variant.id, label: "TEST-JACKET · Fixture jacket" },
  });
  const options = { ...product, hasOnlyDefaultVariant: false, variants: [variant] };
  assert.equal(skuSelection([options])?.selection?.label, "TEST-JACKET · Fixture jacket · Ink / M");
  assert.equal(skuSelection(undefined), undefined);
  assert.ok(skuSelection([{ ...options, variants: [...options.variants, { ...variant, id: "gid://shopify/ProductVariant/702" }] }])?.error);
  assert.ok(skuSelection([{ ...product, variants: [{ ...product.variants[0], sku: "" }] }])?.error);
});

test("Shopify QR claims and mailing run on Workers and D1", async t => {
  const { configPath } = JSON.parse(await readFile(".wrangler/deploy/config.json", "utf8")) as { configPath: string };
  const renderedConfigPath = resolve(".wrangler/deploy", configPath);
  const config = JSON.parse(await readFile(renderedConfigPath, "utf8")) as { main: string; compatibility_date: string };
  const modulesRoot = dirname(renderedConfigPath);
  const modules = [{ type: "ESModule" as const, path: resolve(modulesRoot, config.main) }];
  for await (const path of glob("assets/**/*.js", { cwd: modulesRoot })) {
    modules.push({ type: "ESModule", path: resolve(modulesRoot, path) });
  }
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules,
    modulesRoot,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: { DB: "fixture" },
    bindings: {
      SHOPIFY_APP_URL: appUrl, SHOPIFY_API_KEY: appKey, SHOPIFY_API_SECRET: secret,
      DERVER_MAILING_KEY: randomBytes(32).toString("base64"), SCOPES: scopes,
    },
    async outboundService(request) {
      assert.match(request.url, /https:\/\/(?:editions-fixture|second-fixture)\.myshopify\.com\/admin\/api\/2026-10\/graphql\.json$/);
      const { query } = await request.json() as { query: string };
      assert.match(query, /query EditionsTagSelection|query EditionsStockists/);
      return WorkerResponse.json({ data: {
        productVariant: variant, metaobjects: { nodes: [stockist], pageInfo: { hasNextPage: false, endCursor: null } },
      } });
    },
  }));
  t.after(() => worker.dispose());
  const db = await worker.getD1Database("DB");
  const migration = await readFile("cloudflare/migrations/0001_editions.sql", "utf8");
  await db.batch(migration.split(";").filter(statement => statement.trim()).map(statement => db.prepare(statement)));
  await db.batch([shop, otherShop].map(tenant => {
    const id = "offline_" + tenant;
    return db.prepare("INSERT INTO Session (id, shop, payload) VALUES (?, ?, ?)").bind(id, tenant, JSON.stringify({
      id, shop: tenant, state: "fixture", isOnline: false, accessToken: "fixture-only",
      scope: scopes, expires: new Date(Date.now() + 3600000).toISOString(),
    }));
  }));

  const jwt = (dest: string, subject: string, issuer?: string) => {
    const token = new SignJWT({ dest }).setProtectedHeader({ alg: "HS256" }).setAudience(appKey)
      .setSubject(subject).setIssuedAt().setExpirationTime("5m");
    if (issuer) token.setIssuer(issuer);
    return token.sign(Buffer.from(secret));
  };

  async function staff(form?: Record<string, string>, tenant = shop, archive = false) {
    const token = await jwt("https://" + tenant, "301", "https://" + tenant + "/admin");
    return worker.dispatchFetch(appUrl + "/app.data" + (form ? "?index" : archive ? "?mailing=archive" : ""), {
      redirect: "manual", method: form ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "User-Agent": userAgent }, body: form && new URLSearchParams(form),
    });
  }

  function proxy(path: string, buyer = "", ticket?: string) {
    const params = new URLSearchParams({ shop, logged_in_customer_id: buyer,
      path_prefix: "/apps/derver-cards", timestamp: String(Math.floor(Date.now() / 1000)) });
    params.sort();
    const fields = Array.from(params, ([key, value]) => key + "=" + value).join("");
    params.set("signature", createHmac("sha256", secret).update(fields).digest("hex"));
    return worker.dispatchFetch(appUrl + "/proxy/" + path + "?" + params, ticket === undefined ? {} :
      { method: "POST", body: new URLSearchParams({ ticket }) });
  }

  async function account(buyer: string, body?: unknown, tenant = shop) {
    const token = await jwt(tenant, "gid://shopify/Customer/" + buyer);
    return worker.dispatchFetch(appUrl + "/api/collection", {
      method: body === undefined ? "GET" : "POST", headers: { Origin: "null", Authorization: "Bearer " + token, "User-Agent": userAgent,
        "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const login = await worker.dispatchFetch(appUrl + "/auth/login", { headers: { "User-Agent": userAgent } });
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Shop domain/);

  const issueId = randomUUID();
  const issueForm = { issueId, variantId: variant.id, stockistId: stockist.id };
  const [issued, reissued] = await Promise.all([staff(issueForm), staff(issueForm)]);
  assert.equal(issued.status, 200);
  assert.equal(reissued.status, 200);
  const issuedBody = await issued.text();
  const qrPath = /\/apps\/derver-cards\/(t\/[\w-]{43})/.exec(issuedBody)?.[1];
  assert.ok(qrPath);
  assert.match(issuedBody, /data:image\/png;base64,/);
  assert.ok((await reissued.text()).includes(qrPath));
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM GarmentTag").first("count"), 1);

  const firstScan = await proxy(qrPath);
  assert.equal(firstScan.status, 200);
  assert.match(await firstScan.text(), /Sign in to collect Blue Study/);
  const contenders = ["101", "102"];
  const tickets = await Promise.all(contenders.map(async buyer => {
    const response = await proxy(qrPath, buyer);
    const page = await response.text();
    assert.equal(response.status, 200);
    assert.match(page, /Fixture jacket/);
    const ticket = /name="ticket" value="([^"]+)"/.exec(page)?.[1];
    assert.ok(ticket);
    return ticket;
  }));
  const claims = await Promise.all(contenders.map((buyer, i) => proxy("claim", buyer, tickets[i])));
  assert.deepEqual(claims.map(response => response.status).sort(), [200, 409]);
  const winner = contenders[claims.findIndex(response => response.status === 200)];
  const loser = contenders.find(buyer => buyer !== winner)!;
  assert.match(await (await proxy(qrPath, winner)).text(), /In your collection/);

  const buyerCollection = await account(winner);
  assert.equal(buyerCollection.status, 200);
  const collection = await buyerCollection.json() as { cards: Array<{ id: string; mailingRequested: boolean }> };
  assert.equal(collection.cards.length, 1);
  assert.equal(collection.cards[0].mailingRequested, false);
  assert.deepEqual(await (await account(loser)).json(), { cards: [] });
  const claimId = collection.cards[0].id;
  assert.equal((await account(loser, { claimId, address })).status, 404);
  assert.equal((await account(winner, { claimId, address }, otherShop)).status, 404);

  const mailing = await Promise.all([account(winner, { claimId, address }), account(winner, { claimId, address })]);
  assert.deepEqual(mailing.map(response => response.status), [200, 200]);
  const [first, retried] = await Promise.all(mailing.map(async response => await response.json() as { id: string }));
  assert.deepEqual(first, retried);
  assert.deepEqual(await (await account(winner, { claimId, address: { ...address, city: "Changed City" } })).json(), first);
  const requests = await db.prepare("SELECT addressBox FROM MailingRequest").all<{ addressBox: string }>();
  assert.equal(requests.results.length, 1);
  assert.ok(!requests.results[0].addressBox.includes(address.street));
  assert.match(await (await staff()).text(), /1 Example Street/);

  const completion = { intent: "complete-mailing", requestId: first.id };
  assert.equal((await staff(completion, otherShop)).status, 404);
  assert.equal((await staff(completion)).status, 200);
  const timestamp = await db.prepare("SELECT completedAt FROM MailingRequest WHERE id = ?").bind(first.id).first("completedAt");
  assert.ok(timestamp);
  assert.equal((await staff(completion)).status, 200);
  assert.equal(await db.prepare("SELECT completedAt FROM MailingRequest WHERE id = ?").bind(first.id).first("completedAt"), timestamp);
  assert.doesNotMatch(await (await staff()).text(), /1 Example Street/);
  const archive = await staff(undefined, shop, true);
  assert.equal(archive.status, 200);
  assert.match(await archive.text(), /1 Example Street/);
  assert.match(await (await account(winner)).text(), /"mailingCompleted":true/);
});
