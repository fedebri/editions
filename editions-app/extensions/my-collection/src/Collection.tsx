import "@shopify/ui-extensions/preact";
import type { Api } from "@shopify/ui-extensions/customer-account.page.render";
import { render } from "preact";
import { useEffect, useState } from "preact/hooks";
import { safeParse } from "valibot";
import { addressSchema, formattedAddress, type CollectionItem, type MailingAddress } from "../../../shared/collection";
import { collectionApi, emptyAddress, MailingConflict, savedAddress } from "./api";

declare const shopify: Api;

export default function mount() {
  render(shopify.extension?.editor ? (
    <s-page heading="My collection">
      <s-paragraph>Customers can view their redeemed Editions here after signing in.</s-paragraph>
    </s-page>
  ) : <Collection />, document.body);
}

const fields: [keyof MailingAddress, string][] = [
  ["recipient", "Recipient name"], ["street", "Street address"], ["apartment", "Apartment or unit (optional)"],
  ["city", "City"], ["region", "State, province or region"], ["postalCode", "Postal code"],
  ["countryCode", "Country code (e.g. FR)"],
];

function Collection() {
  const [cards, setCards] = useState<CollectionItem[]>();
  const [attempt, setAttempt] = useState(0);
  const [error, setError] = useState("");
  const [selected, setSelected] = useState<CollectionItem>();
  const [address, setAddress] = useState<MailingAddress>(emptyAddress);
  const [step, setStep] = useState<"list" | "loading" | "edit" | "review">("list");
  const [sending, setSending] = useState(false);

  useEffect(() => {
    let active = true;
    setError("");
    collectionApi<{ cards: CollectionItem[] }>()
      .then(result => { if (active) setCards(result.cards); })
      .catch(() => { if (active) setError("Your collection could not be loaded. Please try again."); });
    return () => { active = false; };
  }, [attempt]);

  async function edit(card: CollectionItem) {
    setError(""); setSelected(card); setStep("loading");
    try { setAddress(await savedAddress()); }
    catch {
      setAddress({ ...emptyAddress });
      setError("Your saved address is unavailable. You can enter a mailing address below.");
    }
    setStep("edit");
  }

  function review() {
    const checked = safeParse(addressSchema, address);
    if (!checked.success) {
      const field = checked.issues[0].path?.[0]?.key;
      const label = fields.find(([key]) => key === field)?.[1];
      setError(label ? `Check the ${label.toLowerCase()} field.` : checked.issues[0].message);
      return;
    }
    setAddress(checked.output); setError(""); setStep("review");
  }

  function backToCollection() {
    setSelected(undefined); setAddress({ ...emptyAddress }); setError(""); setStep("list");
  }

  async function confirm() {
    if (!selected || sending) return;
    setSending(true); setError("");
    let warning = "";
    try {
      await collectionApi({ claimId: selected.id, address });
    } catch (failure) {
      if (!(failure instanceof MailingConflict)) {
        setError(failure instanceof Error ? failure.message : "Please try again.");
        return;
      }
      warning = failure.message;
    } finally { setSending(false); }
    setCards(previous => previous?.map(card => card.id === selected.id ? { ...card, mailingRequested: true } : card));
    backToCollection();
    setError(warning);
  }

  return <s-page heading="My collection"><s-stack gap="base">
    {error && <s-banner tone="warning">{error}</s-banner>}
    {step === "list" && <>
      {!cards && (error ? <s-button onClick={() => setAttempt(n => n + 1)}>Try again</s-button> : <s-text>Loading collection…</s-text>)}
      {cards?.length === 0 && <s-paragraph>Scan the QR on your garment to collect your first card.</s-paragraph>}
      {cards?.map(card => <s-section key={card.id} heading={card.title}><s-stack gap="base">
        <s-text>Edition {card.editionNumber}</s-text>
        {card.garment && <s-text>{[card.garment.title, card.garment.variantTitle, card.garment.sku].filter(Boolean).join(" · ")}</s-text>}
        {card.mailingRequested ? <s-text>{card.mailingCompleted ? "Mailing completed" : "Mailing requested"}</s-text> :
          <s-button onClick={() => edit(card)}>Request printed card</s-button>}
      </s-stack></s-section>)}
    </>}
    {step === "loading" && <s-text>Loading mailing address…</s-text>}
    {step === "edit" && <s-section heading="Mailing address"><s-stack gap="base">
      {fields.map(([key, label]) => <s-text-field key={key} label={label} value={address[key]}
        onInput={event => {
          const value = (event.currentTarget as HTMLElementTagNameMap["s-text-field"]).value ?? "";
          setAddress(previous => ({ ...previous, [key]: value }));
        }} />)}
      <s-button variant="primary" onClick={review}>Review mailing address</s-button>
      <s-button onClick={backToCollection}>Back to collection</s-button>
    </s-stack></s-section>}
    {step === "review" && <s-section heading="Confirm mailing"><s-stack gap="base">
      <s-text>{selected?.title} · Edition {selected?.editionNumber}</s-text>
      {formattedAddress(address).map((line, i) => <s-text key={i}>{line}</s-text>)}
      <s-button variant="primary" loading={sending} disabled={sending} onClick={confirm}>Confirm mailing request</s-button>
      <s-button disabled={sending} onClick={() => { setError(""); setStep("edit"); }}>Edit address</s-button>
    </s-stack></s-section>}
  </s-stack></s-page>;
}
