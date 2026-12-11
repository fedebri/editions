import QRCode from "qrcode";
import type { ReactNode } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "react-router";
import { garmentDetailsByVariant, type GarmentDetails } from "../catalog.server";
import { claimTag, findTag } from "../persistence.d1.server";
import { ClaimError } from "../claim-data.server";
import { proxyPathPattern } from "../editions.server";
import { authenticate } from "../shopify.server";
import { codeHash, makeTicket, openTicket } from "../tag-tickets.server";

const privateHeaders = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };

type ProxyContext = Awaited<ReturnType<typeof proxyContext>>;
type TaggedGarment = GarmentDetails & { variantId: string; stockistName: string | null };

async function proxyContext(request: Request) {
  const { session, admin, liquid } = await authenticate.public.appProxy(request);
  const params = new URL(request.url).searchParams;
  if (!session || params.getAll("shop").length !== 1 || params.get("shop") !== session.shop ||
      params.getAll("logged_in_customer_id").length > 1 || params.getAll("path_prefix").length !== 1) {
    throw new Response("Store unavailable.", { status: 403, headers: privateHeaders });
  }
  const base = params.get("path_prefix")!;
  if (!proxyPathPattern.test(base)) throw new Response(null, { status: 400 });
  const id = params.get("logged_in_customer_id");
  if (id && !/^[1-9]\d*$/.test(id)) throw new Response(null, { status: 400 });
  return { base, shop: session.shop, admin, liquid, customerId: id ? "gid://shopify/Customer/" + id : undefined };
}

function accountLink() {
  const url = process.env.COLLECTION_PAGE_URL;
  if (!url) return <a className="button" href="/account">Open your account and select My collection</a>;
  if (new URL(url).protocol !== "https:") throw new Error("COLLECTION_PAGE_URL requires HTTPS.");
  return <a className="button" href={url}>My collection</a>;
}

async function claimGarment(admin: ProxyContext["admin"], tag: TaggedGarment): Promise<TaggedGarment> {
  if (tag.productTitle || !admin) return tag;
  try {
    const details = await garmentDetailsByVariant(admin, tag.variantId, tag.sku);
    return details ? { ...tag, ...details } : tag;
  } catch (error) {
    if (error instanceof ClaimError || error instanceof Response) return tag;
    throw error;
  }
}

function page(
  liquid: ProxyContext["liquid"], heading: string, content: ReactNode,
  { garment, status = 200 }: { garment?: TaggedGarment; status?: number } = {},
) {
  const markup = renderToStaticMarkup(
    <section className={garment ? "shell page-spacing claim-page claim-page--garment" : "shell page-spacing claim-page"}>
      <div className="claim-page__heading narrow"><h1>{heading}</h1></div>
      {garment && <section className="claim-garment" aria-labelledby="ClaimGarment">
        {garment.imageUrl && <img src={garment.imageUrl} alt="" width="720" height="540" referrerPolicy="no-referrer" />}
        <div className="claim-garment__details">
          <h2 id="ClaimGarment">{garment.productTitle ?? "Tagged garment"}</h2>
          {garment.variantTitle && <p>{garment.variantTitle}</p>}
          <p className="muted">{garment.sku}</p>
          {garment.stockistName && <p className="muted">Stockist · {garment.stockistName}</p>}
        </div>
      </section>}
      <div className="claim-page__actions narrow">{content}</div>
    </section>
  );
  // React escapes HTML. Encode braces before letting Shopify parse the markup as Liquid.
  return liquid(markup.replaceAll("{", "&#123;").replaceAll("}", "&#125;"), { status, headers: privateHeaders });
}

export async function loader({ request, params }: LoaderFunctionArgs) {
  const { base, shop, admin, customerId, liquid } = await proxyContext(request);
  const path = (params["*"] ?? "").replace(/\/$/, "");
  if (!path) {
    return page(liquid, "Claim your edition", <>
      <p>Scan the QR code inside your garment with your phone’s camera. Open the link and sign in to add the collectible to My collection.</p>
      <a className="button button--outline" href={base + "/sample"}>Try a sample claim</a>
    </>);
  }
  if (path === "sample-qr.png") {
    const image = await QRCode.toBuffer(`https://${shop}${base}/sample`, { width: 320, margin: 4 });
    return new Response(new Uint8Array(image), {
      headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=3600" },
    });
  }
  if (path === "sample") {
    return page(liquid, "Sample claim", <>
      <p>A garment tag opens a claim like this one. Try adding Blue Study, Edition 01.</p>
      <a className="button" href={base + "/sample/collected"}>Collect sample card</a>
    </>);
  }
  if (path === "sample/collected") {
    return page(liquid, "Sample card collected", <>
      <p>On a garment’s real claim page, your card is saved in My collection and you can request a printed copy.</p>
      <a className="button button--outline" href={base}>Back to Claim</a>
    </>);
  }

  const [kind, value, extra] = path.split("/");
  if (!value || extra !== undefined) throw new Response(null, { status: 404 });
  let tag;
  if (kind === "t" && /^[\w-]{43}$/.test(value)) {
    tag = await findTag(shop, { codeHash: codeHash(value) });
  } else if (kind === "resume" && value.length < 2048) {
    const id = await openTicket(value, shop);
    if (id) tag = await findTag(shop, { id });
  }
  if (!tag) return page(liquid, "Scan your garment tag", <p>This link is unavailable. Open the concealed QR again.</p>, { status: 404 });
  if (!customerId) {
    const resume = base + "/resume/" + await makeTicket(shop, tag.id);
    // The app proxy SDK appends slashes to relative links, including Shopify's login route.
    const signIn = new URL("/customer_authentication/login", "https://" + shop);
    signIn.searchParams.set("return_to", resume);
    return page(liquid, "Claim your card", <>
      <p>Sign in with your Shopify customer account to collect {tag.edition.title}, Edition {tag.edition.editionNumber}.</p>
      <a className="button" href={signIn.href}>
        Sign in to collect {tag.edition.title}
      </a>
    </>);
  }
  if (tag.claim && tag.claim.customerId !== customerId) {
    return page(liquid, "Tag already claimed", <p>This garment’s card has already been collected.</p>, { status: 409 });
  }
  const garment = await claimGarment(admin, tag);
  if (tag.claim) return page(liquid, "In your collection", accountLink(), { garment });

  return page(liquid, "Claim your card", <>
    <p>Add {tag.edition.title}, Edition {tag.edition.editionNumber}, for this garment to your collection.</p>
    <form method="post" action={base + "/claim"}>
      <input type="hidden" name="ticket" value={await makeTicket(shop, tag.id, customerId)} />
      <button className="button" type="submit">Add to my collection</button>
    </form>
  </>, { garment });
}

export async function action({ request, params }: ActionFunctionArgs) {
  const { admin, shop, customerId, liquid } = await proxyContext(request);
  if (request.method !== "POST" || (params["*"] ?? "").replace(/\/$/, "") !== "claim") {
    throw new Response(null, { status: 405 });
  }
  if (!customerId) return page(liquid, "Sign in to claim", <p>Scan the garment tag to continue.</p>, { status: 401 });
  if (!request.headers.get("content-type")?.startsWith("application/x-www-form-urlencoded")) throw new Response(null, { status: 415 });
  const ticket = (await request.formData()).get("ticket");
  const tagId = typeof ticket === "string" && ticket.length < 2048 && await openTicket(ticket, shop, customerId);
  if (!tagId) return page(liquid, "Scan your tag again", <p>The claim form has expired.</p>, { status: 403 });
  let garment: TaggedGarment | undefined;
  try {
    await claimTag({ shop, customerId }, tagId);
    const tag = await findTag(shop, { id: tagId });
    if (tag) garment = await claimGarment(admin, tag);
  } catch (error) {
    if (error instanceof ClaimError) return page(liquid, "Card unavailable", <p>{error.message}</p>, { status: error.status });
    throw error;
  }
  return page(liquid, "In your collection", accountLink(), { garment });
}
