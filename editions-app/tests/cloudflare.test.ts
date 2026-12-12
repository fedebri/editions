import assert from "node:assert/strict";
import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { glob, readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { test } from "node:test";
import { SignJWT } from "jose";
import { convertV4MiniflareOptions, Miniflare, Response as WorkerResponse } from "miniflare";
import { UNSAFE_decodeViaTurboStream as decodeStream } from "react-router";
import * as v from "valibot";
import { stockistIdSchema } from "../app/catalog.server";
import { seal } from "../app/claim-data.server";
import { skuSelection } from "../app/sku-selection";
import { addressSchema, mailingConflictMessage, storedAddressSchema } from "../shared/collection";

const shop = "editions-fixture.myshopify.com";
const otherShop = "second-fixture.myshopify.com";
const legacyShop = "legacy-fixture.myshopify.com";
const appUrl = "https://editions.example.invalid";
const tagOrigin = "https://tags.example.invalid";
const proxyPrefix = "/tools/editions";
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

test("the catalog and address rules work outside the Worker runtime", () => {
  assert.ok(v.is(stockistIdSchema, stockist.id));
  assert.ok(!v.is(stockistIdSchema, variant.id));
  for (const countryCode of ["EU", "UN", "EZ", "ZZ", "XX"]) {
    assert.ok(!v.is(addressSchema, { ...address, countryCode }));
  }
  for (const countryCode of ["ES", "CH", "NL", "FR", "CA"]) {
    const incomplete = { ...address, countryCode, postalCode: "", region: "Example" };
    assert.ok(!v.is(addressSchema, incomplete));
    assert.ok(v.is(storedAddressSchema, incomplete));
  }
  assert.ok(!v.is(addressSchema, { ...address, countryCode: "US" }));
  assert.ok(v.is(addressSchema, { ...address, countryCode: "AE", postalCode: "", region: "Dubai" }));
  assert.equal(v.parse(addressSchema, { ...address, countryCode: " ch ", postalCode: "8001" }).countryCode, "CH");
});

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
  const mailingKey = randomBytes(32).toString("base64");
  let stockistQueries = 0;
  const worker = new Miniflare(convertV4MiniflareOptions({
    modules,
    modulesRoot,
    compatibilityDate: config.compatibility_date,
    compatibilityFlags: ["nodejs_compat"],
    d1Databases: { DB: "fixture" },
    bindings: {
      SHOPIFY_APP_URL: appUrl, SHOPIFY_API_KEY: appKey, SHOPIFY_API_SECRET: secret,
      DERVER_MAILING_KEY: mailingKey, SCOPES: scopes,
      TAG_ORIGIN: tagOrigin, SHOPIFY_APP_PROXY_PATH: proxyPrefix,
    },
    async outboundService(request) {
      assert.match(request.url, /https:\/\/(?:editions-fixture|second-fixture)\.myshopify\.com\/admin\/api\/2026-10\/graphql\.json$/);
      const { query } = await request.json() as { query: string };
      assert.match(query, /query EditionsTagSelection|query EditionsStockists/);
      if (query.includes("query EditionsStockists")) stockistQueries++;
      return WorkerResponse.json({ data: {
        productVariant: variant, metaobjects: { nodes: [stockist], pageInfo: { hasNextPage: false, endCursor: null } },
      } });
    },
  }));
  t.after(() => worker.dispose());
  const db = await worker.getD1Database("DB");
  const migrations = (await readdir("cloudflare/migrations")).filter(name => name.endsWith(".sql")).sort();
  for (const name of migrations) {
    const migration = await readFile("cloudflare/migrations/" + name, "utf8");
    await db.batch(migration.split(";").filter(statement => statement.trim()).map(statement => db.prepare(statement)));
    if (name === "0001_editions.sql") {
      await db.batch([
        db.prepare("INSERT INTO Session (id, shop, payload) VALUES ('legacy', 'legacy', '{}')"),
        db.prepare(`INSERT INTO GarmentTag (id, shop, codeHash, variantId, sku, editionId)
                    VALUES ('legacy-tag', ?, 'legacy-hash', ?, ?, 'blue-study')`).bind(legacyShop, variant.id, variant.sku),
        db.prepare(`INSERT INTO Claim (id, shop, customerId, tagId, createdAt)
                    VALUES ('legacy-claim', ?, 'gid://shopify/Customer/101', 'legacy-tag', '2026-01-01T00:00:00.000Z')`).bind(legacyShop),
      ]);
    }
  }
  assert.equal(await db.prepare("SELECT storedAt FROM Session WHERE id = 'legacy'").first("storedAt"), 0);
  assert.equal(await db.prepare("SELECT fulfillmentSku FROM CardEdition WHERE id = 'blue-study'").first("fulfillmentSku"),
    "BLUE-STUDY-01");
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

  async function staff(form?: Record<string, string>, tenant = shop, archive = false, page = 0, tagPage = 0) {
    const token = await jwt("https://" + tenant, "301", "https://" + tenant + "/admin");
    const params = new URLSearchParams({ mailing: archive ? "archive" : "pending", page: String(page), tags: String(tagPage) });
    return worker.dispatchFetch(appUrl + "/app.data?" + (form ? "index" : params), {
      redirect: "manual", method: form ? "POST" : "GET",
      headers: { Authorization: "Bearer " + token, "User-Agent": userAgent }, body: form && new URLSearchParams(form),
    });
  }

  // React Router serializes references separately from their display order.
  async function staffData(response: Awaited<ReturnType<typeof staff>>) {
    const stream = new Response(await response.arrayBuffer()).body!;
    return (await decodeStream(stream, globalThis)).value;
  }

  async function tagHistory(tenant = shop, page = 0) {
    const response = await staff(undefined, tenant, false, 0, page);
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const routes = await staffData(response) as { "routes/app._index": { data: {
      history: { id: string; sku: string; stockistName: string | null; redeemed: 0 | 1; url: string | null }[];
      hasMoreTags: boolean;
    } } };
    const { history, hasMoreTags } = routes["routes/app._index"].data;
    return { history, hasMoreTags };
  }

  function proxy(path: string, buyer = "", ticket?: string) {
    const params = new URLSearchParams({ shop, logged_in_customer_id: buyer,
      path_prefix: proxyPrefix, timestamp: String(Math.floor(Date.now() / 1000)) });
    params.sort();
    const fields = Array.from(params, ([key, value]) => key + "=" + value).join("");
    params.set("signature", createHmac("sha256", secret).update(fields).digest("hex"));
    return worker.dispatchFetch(appUrl + "/proxy/" + path + "?" + params, {
      redirect: "manual",
      ...(ticket === undefined ? {} : { method: "POST", body: new URLSearchParams({ ticket }) }),
    });
  }

  async function account(buyer: string, body?: unknown, tenant = shop) {
    const token = await jwt(tenant, "gid://shopify/Customer/" + buyer);
    return worker.dispatchFetch(appUrl + "/api/collection", {
      method: body === undefined ? "GET" : "POST", headers: { Origin: "null", Authorization: "Bearer " + token, "User-Agent": userAgent,
        "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body),
    });
  }

  const legacyCollection = await account("101", undefined, legacyShop);
  assert.equal(legacyCollection.status, 200);
  assert.deepEqual(await legacyCollection.json(), { cards: [{
    id: "legacy-claim", title: "Editions Volume 01", editionNumber: "01", mailingRequested: false,
  }] });
  const oldClaimPage = await proxy("");
  assert.equal(oldClaimPage.status, 302);
  assert.equal(oldClaimPage.headers.get("location"), "/?view=editions");
  assert.match(await (await proxy("sample")).text(), /Try adding Editions Volume 01/);
  assert.match(await (await proxy("sample/collected")).text(), /Back to How Editions works/);

  const login = await worker.dispatchFetch(appUrl + "/auth/login", { headers: { "User-Agent": userAgent } });
  assert.equal(login.status, 200);
  assert.match(await login.text(), /Shop domain/);
  for (const [domain, expected] of [
    ["", "Please enter your shop domain to log in"],
    ["invalid.example", "Please enter a valid shop domain to log in"],
  ]) {
    const response = await worker.dispatchFetch(appUrl + "/auth/login", {
      method: "POST", headers: { "User-Agent": userAgent }, body: new URLSearchParams({ shop: domain }),
    });
    assert.equal(response.status, 200);
    assert.ok((await response.text()).includes(expected));
  }

  const issueId = randomUUID();
  const issueForm = { issueId, variantId: variant.id, stockistId: stockist.id };
  const [issued, reissued] = await Promise.all([staff(issueForm), staff(issueForm)]);
  assert.equal(issued.status, 200);
  assert.equal(reissued.status, 200);
  const { data: { tag } } = await staffData(issued) as {
    data: { tag: { url: string; image: string; proof: string } };
  };
  const printedUrl = new URL(tag.url);
  assert.equal(printedUrl.origin, tagOrigin);
  const qrPath = printedUrl.pathname.slice(1);
  assert.match(qrPath, /^t\/[\w-]{43}$/);
  const scan = await worker.dispatchFetch(printedUrl.href, { redirect: "manual" });
  assert.equal(scan.status, 302);
  assert.equal(scan.headers.get("location"), `https://${shop}${proxyPrefix}/${qrPath}`);
  assert.match(scan.headers.get("cache-control") ?? "", /no-store/);
  assert.equal((await worker.dispatchFetch(tagOrigin + "/t/unknown")).status, 404);
  const preview = /^data:image\/png;base64,([A-Za-z0-9+/=]+)$/.exec(tag.image)?.[1];
  assert.ok(preview);
  assert.ok((await reissued.text()).includes(qrPath));
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM GarmentTag WHERE shop = ?").bind(shop).first("count"), 1);

  const { image, proof } = tag;
  const download = (fields: Record<string, string>) => worker.dispatchFetch(appUrl + "/qr-download", {
    method: "POST", body: new URLSearchParams(fields),
  });
  const png = await download({ claimUrl: tag.url });
  assert.equal(png.status, 200);
  assert.equal(png.headers.get("content-type"), "image/png");
  assert.equal(png.headers.get("content-disposition"), 'attachment; filename="test-jacket-fixture-stockist.png"');
  assert.match(png.headers.get("cache-control") ?? "", /no-store/);
  assert.deepEqual(Buffer.from(await png.arrayBuffer()), Buffer.from(preview, "base64"));
  assert.equal((await download({ image, proof })).status, 200);
  assert.equal((await download({ image: image + "x", proof })).status, 404);
  assert.equal((await download({ claimUrl: `https://${shop}/apps/derver-cards/${qrPath}` })).status, 200);
  assert.equal((await download({ claimUrl: `https://${otherShop}/apps/derver-cards/${qrPath}` })).status, 404);
  assert.equal((await download({ claimUrl: "https://example.invalid/" })).status, 404);
  assert.equal((await staff(undefined, shop, false, 0, -1)).status, 400);

  const firstScan = await proxy(qrPath);
  assert.equal(firstScan.status, 200);
  const signInPage = await firstScan.text();
  assert.match(signInPage, /Sign in to collect Editions Volume 01/);
  const signInHref = /href="([^"]*\/customer_authentication\/login[^"]*)"/.exec(signInPage)?.[1];
  assert.ok(signInHref);
  const signIn = new URL(signInHref, `https://${shop}`);
  assert.equal(signIn.origin, `https://${shop}`);
  assert.equal(signIn.pathname, "/customer_authentication/login");
  const returnTo = signIn.searchParams.get("return_to");
  assert.ok(returnTo);
  assert.ok(returnTo.startsWith(`${proxyPrefix}/resume/`));
  const resumePath = returnTo.slice(proxyPrefix.length + 1);
  assert.doesNotMatch(returnTo, new RegExp(qrPath));
  const contenders = ["101", "102"];
  const tickets = await Promise.all(contenders.map(async buyer => {
    const response = await proxy(resumePath, buyer);
    const page = await response.text();
    assert.equal(response.status, 200);
    assert.match(page, /Fixture jacket/);
    assert.ok(page.includes(`action="${proxyPrefix}/claim/"`));
    const ticket = /name="ticket" value="([^"]+)"/.exec(page)?.[1];
    assert.ok(ticket);
    return ticket;
  }));
  const claims = await Promise.all(contenders.map((buyer, i) => proxy("claim/", buyer, tickets[i])));
  assert.deepEqual(claims.map(response => response.status).sort(), [200, 409]);
  const winner = contenders[claims.findIndex(response => response.status === 200)];
  const loser = contenders.find(buyer => buyer !== winner)!;
  assert.match(await (await proxy(qrPath, winner)).text(), /In your collection/);

  const issuedTags = await tagHistory();
  assert.deepEqual(issuedTags, { history: [{
    id: issueId, sku: variant.sku, stockistName: stockist.displayName, redeemed: 1, url: tag.url,
  }], hasMoreTags: false });
  const downloadedAgain = await download({ claimUrl: issuedTags.history[0].url! });
  assert.equal(downloadedAgain.headers.get("content-disposition"), png.headers.get("content-disposition"));
  assert.deepEqual(Buffer.from(await downloadedAgain.arrayBuffer()), Buffer.from(preview, "base64"));
  assert.equal(await db.prepare("SELECT COUNT(*) AS count FROM GarmentTag WHERE shop = ?").bind(shop).first("count"), 1);

  const buyerCollection = await account(winner);
  assert.equal(buyerCollection.status, 200);
  const collection = await buyerCollection.json() as { cards: Array<{ id: string; mailingRequested: boolean }> };
  assert.equal(collection.cards.length, 1);
  assert.equal(collection.cards[0].mailingRequested, false);
  assert.deepEqual(await (await account(loser)).json(), { cards: [] });
  const claimId = collection.cards[0].id;

  // Give the existing claim a fixed earlier timestamp to assert ordering deterministically.
  await db.prepare("UPDATE Claim SET createdAt = ? WHERE id = ?").bind("2026-01-01T00:00:00.000Z", claimId).run();
  const secondIssue = await staff({ ...issueForm, issueId: randomUUID() });
  assert.equal(secondIssue.status, 200);
  const { data: { tag: nextTag } } = await staffData(secondIssue) as { data: { tag: { url: string } } };
  const signedInScan = await proxy(new URL(nextTag.url).pathname.slice(1), winner);
  assert.equal(signedInScan.status, 200);
  const signedInPage = await signedInScan.text();
  assert.match(signedInPage, /Add to my collection/);
  const nextTicket = /name="ticket" value="([^"]+)"/.exec(signedInPage)?.[1];
  assert.ok(nextTicket);
  assert.equal((await proxy("claim/", winner, nextTicket)).status, 200);
  const history = await (await account(winner)).json() as typeof collection;
  assert.equal(history.cards.length, 2);
  assert.notEqual(history.cards[0].id, claimId);
  assert.equal(history.cards[1].id, claimId);
  assert.deepEqual(await (await account(loser)).json(), { cards: [] });
  assert.deepEqual(await (await account(winner, undefined, otherShop)).json(), { cards: [] });

  assert.equal((await account(loser, { claimId, address })).status, 404);
  assert.equal((await account(winner, { claimId, address }, otherShop)).status, 404);
  assert.equal((await account(winner, { claimId, address: { ...address, countryCode: "EU" } })).status, 422);
  assert.equal((await account(winner, { claimId, address: { ...address, countryCode: "CH", postalCode: "" } })).status, 422);

  const mailing = await Promise.all([account(winner, { claimId, address }), account(winner, { claimId, address })]);
  assert.deepEqual(mailing.map(response => response.status), [200, 200]);
  const [first, retried] = await Promise.all(mailing.map(async response => await response.json() as { id: string }));
  assert.deepEqual(first, retried);
  assert.deepEqual(Object.keys(first), ["id"]);
  const normalized = await account(winner, { claimId, address: { ...address, city: " Paris ", countryCode: "fr" } });
  assert.deepEqual(await normalized.json(), first);
  const changed = await account(winner, { claimId, address: { ...address, city: "Changed City" } });
  assert.equal(changed.status, 409);
  assert.deepEqual(await changed.json(), { error: mailingConflictMessage });
  const requests = await db.prepare("SELECT addressBox FROM MailingRequest").all<{ addressBox: string }>();
  assert.equal(requests.results.length, 1);
  assert.ok(!requests.results[0].addressBox.includes(address.street));
  const pending = await (await staff()).text();
  assert.match(pending, /Editions Volume 01/);
  assert.match(pending, /1 Example Street/);
  assert.match(pending, /Paris/);
  assert.doesNotMatch(pending, /Changed City/);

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
  assert.equal(stockistQueries, 1);
  await staff(undefined, otherShop);
  assert.equal(stockistQueries, 2);

  await t.test("mailing pages filter by shop before pagination and read earlier addresses", async () => {
    const originalKey = process.env.DERVER_MAILING_KEY;
    process.env.DERVER_MAILING_KEY = mailingKey;
    try {
      const stamp = "2026-01-01T00:00:00.000Z";
      const rows = Array.from({ length: 22 }, (_, i) => {
        const id = "row-" + String(i).padStart(2, "0");
        const tenant = i === 0 ? otherShop : shop;
        const box = seal({ ...address, recipient: "Recipient " + id, countryCode: "CH", postalCode: "" }, id);
        return [
          db.prepare(`INSERT INTO GarmentTag (id, shop, codeHash, variantId, sku, editionId)
                      VALUES (?, ?, ?, ?, ?, 'blue-study')`).bind(id, tenant, id, variant.id, variant.sku),
          db.prepare("INSERT INTO Claim (id, shop, customerId, tagId, createdAt) VALUES (?, ?, ?, ?, ?)")
            .bind(id, tenant, "fixture", id, stamp),
          db.prepare("INSERT INTO MailingRequest (id, claimId, addressBox, createdAt) VALUES (?, ?, ?, ?)")
            .bind(id, id, box, stamp),
        ];
      });
      await db.batch(rows.flat());
    } finally {
      if (originalKey === undefined) delete process.env.DERVER_MAILING_KEY;
      else process.env.DERVER_MAILING_KEY = originalKey;
    }
    async function queuePage(page: number) {
      const routes = await staffData(await staff(undefined, shop, false, page)) as {
        "routes/app._index": { data: { hasNext: boolean; items: { address: { recipient: string } }[] } };
      };
      return routes["routes/app._index"].data;
    }
    const firstPage = await queuePage(0);
    const secondPage = await queuePage(1);
    assert.equal(firstPage.hasNext, true);
    assert.equal(secondPage.hasNext, false);
    assert.deepEqual(firstPage.items.map(item => item.address.recipient),
      Array.from({ length: 20 }, (_, i) => "Recipient row-" + String(i + 1).padStart(2, "0")));
    assert.deepEqual(secondPage.items.map(item => item.address.recipient), ["Recipient row-21"]);
  });

  await t.test("issued tags paginate by shop and older codes stay downloadable", async () => {
    const firstPage = await tagHistory();
    const secondPage = await tagHistory(shop, 1);
    assert.equal(firstPage.history.length, 20);
    assert.equal(firstPage.hasMoreTags, true);
    assert.equal(secondPage.hasMoreTags, false);
    assert.equal(secondPage.history.length, 3);
    assert.deepEqual(await tagHistory(otherShop), { history: [{
      id: "row-00", sku: variant.sku, stockistName: null, redeemed: 1, url: null,
    }], hasMoreTags: false });
    const original = secondPage.history.find(row => row.id === issueId);
    assert.equal(original?.url, tag.url);

    await db.prepare("UPDATE GarmentTag SET stockistName = ? WHERE id = ?").bind('Galerie «Été» / Paris', issueId).run();
    const renamed = await download({ claimUrl: original!.url! });
    assert.equal(renamed.headers.get("content-disposition"),
      `attachment; filename="test-jacket-galerie-ete-paris.png"; filename*=UTF-8''test-jacket-galerie-%C3%A9t%C3%A9-paris.png`);

    await db.prepare("UPDATE GarmentTag SET stockistName = NULL WHERE id = ?").bind(issueId).run();
    const unassigned = await download({ claimUrl: original!.url! });
    assert.equal(unassigned.headers.get("content-disposition"), 'attachment; filename="test-jacket-unassigned-stockist.png"');
  });

  await t.test("uninstall retries preserve a newer installation and other shops", async () => {
    const eventTime = Date.now() - 60000;
    const body = JSON.stringify({ myshopify_domain: shop });
    const headers = {
      "X-Shopify-Topic": "app/uninstalled", "X-Shopify-Shop-Domain": shop,
      "X-Shopify-API-Version": "2026-10", "X-Shopify-Webhook-Id": randomUUID(),
      "X-Shopify-Triggered-At": new Date(eventTime).toISOString(),
      "X-Shopify-Hmac-Sha256": createHmac("sha256", secret).update(body).digest("base64"),
    };
    const deliver = () => worker.dispatchFetch(appUrl + "/webhooks/app/uninstalled", { method: "POST", body, headers });
    const saved = await db.prepare("SELECT payload FROM Session WHERE shop = ?").bind(shop).first<string>("payload");
    assert.ok(saved);
    assert.equal((await deliver()).status, 200);
    const active = (tenant: string) => db.prepare("SELECT id FROM Session WHERE shop = ?").bind(tenant).first("id");
    assert.equal(await active(shop), null);
    await db.prepare("INSERT INTO Session (id, shop, payload, storedAt) VALUES (?, ?, ?, ?)")
      .bind("offline_" + shop, shop, saved, eventTime + 1).run();
    assert.equal((await deliver()).status, 200);
    assert.ok(await active(shop));
    assert.ok(await active(otherShop));
    headers["X-Shopify-Triggered-At"] = "invalid";
    assert.equal((await deliver()).status, 400);
    assert.ok(await active(shop));
  });
});
