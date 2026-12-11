import * as v from "valibot";

const line = v.pipe(v.string(), v.trim(), v.maxLength(160), v.regex(/^[^\p{Cc}]*$/u));
const requiredLine = v.pipe(line, v.nonEmpty("This field is required."));
// Destination codes and required postal (Z) and administrative (S) fields from
// Google's libaddressinput RegionDataConstants. ZZ is the unknown-region fallback.
const destinations = new Set((
  "AC AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ " +
  "CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR " +
  "GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP " +
  "KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS " +
  "MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU " +
  "RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TA TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ " +
  "UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS XK YE YT ZA ZM ZW"
).split(" "));
const postalRequired = new Set((
  "AS AT AU AX BE BL BR CA CH CN CZ DE DK EE ES FI FK FM FR GB GF GG GL GP GR GS GU HU IM IN IO IT JE JP KR LI LT LU LV " +
  "MF MH MP MQ MX MY NC NL NO NZ PF PL PM PN PR PT PW RE RO RU SE SG SH SJ SK SM TC TR TW UA US VI WF YT ZA"
).split(" "));
const regionRequired = new Set(
  "AE AS AU BR CA CN CO CR ES FM HK HN ID IN IQ IT JM JP KN KR KY MH MP MX NR PF PG PW RU SO SV TW UM US VE VI VN".split(" ")
);

// Earlier confirmations must remain readable as postal requirements change.
export const storedAddressSchema = v.strictObject({
  recipient: requiredLine,
  street: requiredLine,
  apartment: line,
  city: requiredLine,
  region: line,
  postalCode: line,
  countryCode: v.pipe(v.string(), v.trim(), v.toUpperCase(), v.regex(/^[A-Z]{2}$/)),
});

export const addressSchema = v.pipe(
  storedAddressSchema,
  v.check(a => destinations.has(a.countryCode), "Enter a valid two-letter destination code."),
  v.check(a => !postalRequired.has(a.countryCode) || Boolean(a.postalCode), "Enter the postal code for this destination."),
  v.check(a => !regionRequired.has(a.countryCode) || Boolean(a.region), "Enter the state or province for this destination."),
);

export type MailingAddress = v.InferOutput<typeof addressSchema>;
export const mailingConflictMessage = "A mailing was already confirmed for a different address. Contact the store for help.";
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
