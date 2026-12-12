import { randomUUID } from "node:crypto";
import { useAppBridge } from "@shopify/app-bridge-react";
import { useState } from "react";
import { data, Link, useFetcher, useLoaderData, useRouteLoaderData, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import * as v from "valibot";
import { stockistIdSchema, tagCatalogSelection, variantIdSchema } from "../catalog.server";
import { ClaimError } from "../claim-data.server";
import { issueTag, tagUrl } from "../editions.server";
import { garmentTags, mailingQueue, markMailingDone } from "../persistence.d1.server";
import { authenticateStaff } from "../shopify.server";
import type { loader as appLoader } from "./app";
import { skuSelection } from "../sku-selection";
import { codeHash, printCode } from "../tag-tickets.server";
import { formattedAddress } from "../../shared/collection";

const privateHeaders = { "Cache-Control": "private, no-store" };
const uuid = v.pipe(v.string(), v.uuid());
const tagInput = v.object({ issueId: uuid, variantId: variantIdSchema, stockistId: stockistIdSchema });

export async function loader({ request }: LoaderFunctionArgs) {
  const { session } = await authenticateStaff(request);
  const params = new URL(request.url).searchParams;
  const index = Number(params.get("page") || "0");
  const tagPage = Number(params.get("tags") || "0");
  if ([index, tagPage].some(page => !Number.isInteger(page) || page < 0 || page > 1000000)) {
    throw new Response(null, { status: 400 });
  }
  const archive = params.get("mailing") === "archive";

  const [queue, { tags, hasMoreTags }] = await Promise.all([
    mailingQueue(session.shop, index, archive),
    garmentTags(session.shop, tagPage),
  ]);
  const history = tags.map(({ codeHash: digest, ...tag }) => {
    const code = printCode(session.shop, tag.id);
    return { ...tag, url: codeHash(code) === digest ? tagUrl(code) : null };
  });
  return data({ issueId: randomUUID(), index, archive, ...queue, tagPage, history, hasMoreTags }, { headers: privateHeaders });
}

type AdminResult =
  | { error: string }
  | { completed: true }
  | { tag: { url: string; image: string; proof: string; sku: string; stockist: string } };

export async function action({ request }: ActionFunctionArgs) {
  const { admin, session } = await authenticateStaff(request);
  const respond = (body: AdminResult, status = 200) => data(body, { status, headers: privateHeaders });
  if (request.method !== "POST") return respond({ error: "Unsupported method." }, 405);
  const form = await request.formData();

  try {
    if (form.get("intent") === "complete-mailing") {
      const id = form.get("requestId");
      if (!v.is(uuid, id)) return respond({ error: "Select a mailing request." }, 422);
      await markMailingDone(session.shop, id);
      return respond({ completed: true });
    }

    const selection = v.safeParse(tagInput, {
      issueId: form.get("issueId"),
      variantId: form.get("variantId"),
      stockistId: form.get("stockistId"),
    });
    if (!selection.success) return respond({ error: "Choose a garment SKU and an Editions stockist." }, 422);

    const { issueId, variantId, stockistId } = selection.output;
    const { garment, stockist } = await tagCatalogSelection(admin, variantId, stockistId);
    const tag = await issueTag(session.shop, issueId, garment, stockist);
    return respond({ tag: { ...tag, sku: garment.sku, stockist: stockist.displayName } });
  } catch (error) {
    if (error instanceof ClaimError) return respond({ error: error.message }, error.status);
    throw error;
  }
}

function TagActions({ url }: { url: string }) {
  return <s-stack direction="inline" gap="base" alignItems="center">
    <form method="post" action="/qr-download" target="_blank" rel="noopener noreferrer">
      <input type="hidden" name="claimUrl" value={url} />
      <button type="submit">Download QR</button>
    </form>
    <a target="_blank" rel="noreferrer" href={url}>Open claim page</a>
  </s-stack>;
}

export default function EditionsAdmin() {
  const { counts, stockists, stockistError } = useRouteLoaderData<typeof appLoader>("routes/app")!;
  const { issueId, items, hasNext, index, archive, history, hasMoreTags, tagPage } = useLoaderData<typeof loader>();
  const issuer = useFetcher<typeof action>();
  const mailing = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [selected, setSelected] = useState<{ productId: string; id: string; label: string }>();
  const [pickerError, setPickerError] = useState("");
  const tag = issuer.data && "tag" in issuer.data ? issuer.data.tag : undefined;
  const pageLink = (page: number, tags = tagPage, view = archive ? "archive" : "pending") =>
    `?mailing=${view}&page=${page}&tags=${tags}`;

  async function chooseVariant() {
    setPickerError("");
    try {
      const products = await shopify.resourcePicker({
        type: "product", action: "select", multiple: false, filter: { variants: true, query: "sku:*" },
        selectionIds: selected ? [{ id: selected.productId, variants: [{ id: selected.id }] }] : [],
      });
      const result = skuSelection(products);
      if (!result) return;
      if (result.error) {
        setSelected(undefined);
        setPickerError(result.error);
        return;
      }
      setSelected(result.selection);
    } catch {
      setPickerError("The Shopify product picker could not open. Reload the app and try again.");
    }
  }

  return <s-page heading="Derver editions">
    <s-section heading="Garment tags">
      <s-stack direction="inline" gap="large">
        <s-text>Generated <strong>{counts.generated}</strong></s-text>
        <s-text>Redeemed <strong>{counts.redeemed}</strong></s-text>
      </s-stack>
      {counts.unassigned > 0 && <p>Tags without an assigned stockist: {counts.unassigned}</p>}
      <h3>Issue an Editions Volume 01 tag</h3>
      <issuer.Form method="post">
        <s-stack gap="base">
          <input type="hidden" name="issueId" value={issueId} />
          <input type="hidden" name="variantId" value={selected?.id ?? ""} />
          <div>
            <button type="button" onClick={chooseVariant}>{selected ? "Change SKU" : "Choose SKU"}</button>
            {selected && <p aria-live="polite">{selected.label}</p>}
          </div>
          {pickerError && <p role="alert">{pickerError}</p>}
          <label>
            Stockist{" "}
            <select name="stockistId" required defaultValue="" disabled={stockists.length === 0}>
              <option value="" disabled>Choose a stockist</option>
              {stockists.map(stockist => <option key={stockist.id} value={stockist.id}>{stockist.displayName}</option>)}
            </select>
          </label>
          {stockistError && <p role="alert">{stockistError}</p>}
          {!stockistError && stockists.length === 0 && <p>Add an Editions stockist entry in Shopify Admin under Content → Metaobjects, then reload this page.</p>}
          <button type="submit" disabled={!selected || stockists.length === 0 || issuer.state !== "idle"}>
            Generate garment tag
          </button>
        </s-stack>
      </issuer.Form>
      {issuer.data && "error" in issuer.data && <p role="alert">{issuer.data.error}</p>}
      {tag && <div>
        <p>{tag.sku} · {tag.stockist}</p>
        <img src={tag.image} width="240" height="240" alt={`Claim QR for ${tag.sku}`} />
        <TagActions url={tag.url} />
      </div>}
      <h3>Issued tags</h3>
      {history.length === 0 && <p>No garment tags on this page.</p>}
      {history.map(tag => <article key={tag.id}>
        <h4>{tag.sku} · {tag.stockistName ?? "Unassigned stockist"}</h4>
        <p>Tag {tag.id.slice(0, 8)} · {tag.redeemed ? "Redeemed" : "Unredeemed"}</p>
        {tag.url ? <TagActions url={tag.url} /> : <p>The QR for this tag cannot be regenerated.</p>}
      </article>)}
      {tagPage > 0 && <Link to={pageLink(index, tagPage - 1)}>Previous tags</Link>}
      {tagPage > 0 && hasMoreTags && " · "}
      {hasMoreTags && <Link to={pageLink(index, tagPage + 1)}>More tags</Link>}
    </s-section>
    <s-section heading={archive ? "Mailing archive" : "Mailing requests"}>
      <nav aria-label="Mailing views">
        <Link to={pageLink(0, tagPage, "pending")} aria-current={archive ? undefined : "page"}>Pending requests</Link>
        {" · "}
        <Link to={pageLink(0, tagPage, "archive")} aria-current={archive ? "page" : undefined}>Mailing archive</Link>
      </nav>
      {mailing.data && ("error" in mailing.data
        ? <p role="alert">{mailing.data.error}</p>
        : <p role="status">Mailing request archived.</p>)}
      {items.length === 0 && <p>{archive ? "No archived requests on this page." : "No pending requests on this page."}</p>}
      {items.map(item => <article key={item.id}>
        <h3>{item.editionTitle} × 1</h3>
        <p>Card SKU · {item.cardSku}</p>
        <p>Request {item.id} · {item.createdAt.slice(0, 10)}</p>
        <p>{item.sku}{item.stockistName && " · " + item.stockistName}</p>
        <address>{formattedAddress(item.address).map((line, i) => <div key={i}>{line}</div>)}</address>
        {item.completedAt ? <p>Completed {item.completedAt.slice(0, 10)}</p> :
          <mailing.Form method="post">
            <input type="hidden" name="intent" value="complete-mailing" />
            <input type="hidden" name="requestId" value={item.id} />
            <button type="submit" disabled={mailing.state !== "idle"}>Mark as done</button>
          </mailing.Form>}
      </article>)}
      {index > 0 && <Link to={pageLink(index - 1)}>Previous requests</Link>}
      {index > 0 && hasNext && " · "}
      {hasNext && <Link to={pageLink(index + 1)}>More requests</Link>}
    </s-section>
  </s-page>;
}

export const headers = () => privateHeaders;
