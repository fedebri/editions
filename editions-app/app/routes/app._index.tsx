import { randomUUID } from "node:crypto";
import { useAppBridge } from "@shopify/app-bridge-react";
import { useState } from "react";
import { data, Link, useFetcher, useLoaderData, type ActionFunctionArgs, type LoaderFunctionArgs } from "react-router";
import QRCode from "qrcode";
import * as v from "valibot";
import { listStockists, stockistIdSchema, tagCatalogSelection, variantIdSchema } from "../catalog.server";
import { ClaimError, issueTag, mailingQueue, markMailingDone, tagCounts } from "../editions.server";
import { authenticate } from "../shopify.server";
import { skuSelection } from "../sku-selection";
import { formattedAddress } from "../../shared/collection";

const privateHeaders = { "Cache-Control": "private, no-store" };
const uuid = v.pipe(v.string(), v.uuid());
const tagInput = v.object({ issueId: uuid, variantId: variantIdSchema, stockistId: stockistIdSchema });

async function authenticateStaff(request: Request) {
  const context = await authenticate.admin(request);
  if (!/^[1-9]\d*$/.test(context.sessionToken.sub)) {
    throw new Response("Staff access required.", { status: 403, headers: privateHeaders });
  }
  return context;
}

export async function loader({ request }: LoaderFunctionArgs) {
  const { admin, session } = await authenticateStaff(request);
  const params = new URL(request.url).searchParams;
  const index = Number(params.get("page") || "0");
  if (!Number.isInteger(index) || index < 0 || index > 1000000) throw new Response(null, { status: 400 });
  const archive = params.get("mailing") === "archive";

  const [counts, queue, catalog] = await Promise.all([
    tagCounts(session.shop),
    mailingQueue(session.shop, index, archive),
    listStockists(admin).then(stockists => ({ stockists, stockistError: null })).catch((error: unknown) => {
      if (!(error instanceof ClaimError)) throw error;
      return { stockists: [], stockistError: error.message };
    }),
  ]);

  return data({ issueId: randomUUID(), index, archive, counts, ...queue, ...catalog }, { headers: privateHeaders });
}

type AdminResult =
  | { error: string }
  | { completed: true }
  | { tag: { url: string; image: string; sku: string; stockist: string } };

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
    const code = await issueTag(session.shop, issueId, garment, stockist);
    const url = `https://${session.shop}/apps/derver-cards/t/${code}`;
    return respond({ tag: {
      url, image: await QRCode.toDataURL(url, { width: 360, margin: 4 }),
      sku: garment.sku, stockist: stockist.displayName,
    } });
  } catch (error) {
    if (error instanceof ClaimError) return respond({ error: error.message }, error.status);
    throw error;
  }
}

export default function EditionsAdmin() {
  const { issueId, items, hasNext, index, archive, counts, stockists, stockistError } = useLoaderData<typeof loader>();
  const issuer = useFetcher<typeof action>();
  const mailing = useFetcher<typeof action>();
  const shopify = useAppBridge();
  const [selected, setSelected] = useState<{ productId: string; id: string; label: string }>();
  const [pickerError, setPickerError] = useState("");
  const tag = issuer.data && "tag" in issuer.data ? issuer.data.tag : undefined;
  const pageLink = (page: number) => `?mailing=${archive ? "archive" : "pending"}&page=${page}`;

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
    </s-section>
    <s-section heading="Issue a Blue Study tag">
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
          {stockists.length === 0 && <p>Add an Editions stockist entry in Shopify Admin under Content → Metaobjects, then reload this page.</p>}
          <button type="submit" disabled={!selected || stockists.length === 0 || issuer.state !== "idle"}>
            Generate garment tag
          </button>
        </s-stack>
      </issuer.Form>
      {issuer.data && "error" in issuer.data && <p role="alert">{issuer.data.error}</p>}
      {tag && <div>
        <p>{tag.sku} · {tag.stockist}</p>
        <img src={tag.image} width="240" height="240" alt={`Blue Study claim QR for ${tag.sku}`} />
        <p><a download="derver-blue-study.png" href={tag.image}>Download QR</a> · <a target="_blank" rel="noreferrer" href={tag.url}>Open claim page</a></p>
      </div>}
    </s-section>
    <s-section heading={archive ? "Mailing archive" : "Mailing requests"}>
      <nav aria-label="Mailing views">
        <Link to="?mailing=pending" aria-current={archive ? undefined : "page"}>Pending requests</Link>
        {" · "}
        <Link to="?mailing=archive" aria-current={archive ? "page" : undefined}>Mailing archive</Link>
      </nav>
      {mailing.data && ("error" in mailing.data
        ? <p role="alert">{mailing.data.error}</p>
        : <p role="status">Mailing request archived.</p>)}
      {items.length === 0 && <p>{archive ? "No archived requests on this page." : "No pending requests on this page."}</p>}
      {items.map(item => <article key={item.id}>
        <h3>{item.cardSku} × 1</h3>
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
