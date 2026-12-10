import * as v from "valibot";

const line = v.pipe(v.string(), v.trim(), v.maxLength(160), v.regex(/^[^\p{Cc}]*$/u));
const requiredLine = v.pipe(line, v.nonEmpty("This field is required."));
const regions = new Intl.DisplayNames(["en"], { type: "region", fallback: "none" });
const country = v.pipe(v.string(), v.trim(), v.toUpperCase(), v.regex(/^[A-Z]{2}$/),
  v.check(code => /^[A-Z]{2}$/.test(code) && code !== "ZZ" && Boolean(regions.of(code)),
    "Enter a two-letter country code."));

export const addressSchema = v.pipe(v.strictObject({
  recipient: requiredLine,
  street: requiredLine,
  apartment: line,
  city: requiredLine,
  region: line,
  postalCode: line,
  countryCode: country,
}), v.check(address => !["FR", "IT", "GB", "US", "CA", "DE"].includes(address.countryCode)
  || Boolean(address.postalCode), "Enter the postal code for this destination."),
v.check(address => !["US", "CA"].includes(address.countryCode) || Boolean(address.region),
  "Enter the state or province for this destination."));

export type MailingAddress = v.InferOutput<typeof addressSchema>;
export const mailingSchema = v.strictObject({
  claimId: v.pipe(v.string(), v.uuid()),
  address: addressSchema,
});

export interface CollectionItem {
  id: string;
  title: string;
  editionNumber: string;
  mailingRequested: boolean;
  mailingCompleted?: boolean;
  garment?: {
    title: string;
    variantTitle: string | null;
    sku: string;
  };
}

export function formattedAddress(a: MailingAddress): string[] {
  return [a.recipient, a.street, a.apartment, [a.postalCode, a.city, a.region].filter(Boolean).join(" "),
    a.countryCode].filter(Boolean);
}
