import type { Api } from "@shopify/ui-extensions/customer-account.page.render";
import { mailingConflictMessage, type MailingAddress } from "../../../shared/collection";

declare const shopify: Api;
declare const process: { env: { APP_URL?: string } };

export class MailingConflict extends Error {}

export async function collectionApi<T>(body?: { claimId: string; address: MailingAddress }): Promise<T> {
  const appUrl = process.env.APP_URL;
  if (!appUrl || new URL(appUrl).protocol !== "https:" || new URL(appUrl).hostname === "example.com") {
    throw new Error("The collection service is unavailable.");
  }
  const token = await shopify.sessionToken.get();
  const response = await fetch(new URL("/api/collection", appUrl).href, {
    method: body ? "POST" : "GET",
    headers: { Authorization: "Bearer " + token, ...(body ? { "Content-Type": "application/json" } : {}) },
    body: body && JSON.stringify(body), signal: AbortSignal.timeout(12000),
  });
  if (response.status === 409 && body) {
    throw new MailingConflict(mailingConflictMessage);
  }
  if (!response.ok) throw new Error(response.status === 403 || response.status === 401
    ? "Sign in again to access your collection." : "The request could not be completed. Please try again.");
  return response.json();
}

export const emptyAddress: MailingAddress = {
  recipient: "", street: "", apartment: "", city: "", region: "", postalCode: "", countryCode: "",
};

export async function savedAddress(): Promise<MailingAddress> {
  const response = await fetch("shopify://customer-account/api/2026-10/graphql.json", {
    method: "POST", headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(8000),
    body: JSON.stringify({ query: `query CardDestination {
      customer { defaultAddress { name address1 address2 city province zip countryCode } }
    }` }),
  });
  if (!response.ok) throw new Error("Saved address unavailable.");
  const { data, errors } = await response.json();
  if (errors?.length) throw new Error("Saved address unavailable.");
  const a = data?.customer?.defaultAddress;
  return a ? { recipient: a.name ?? "", street: a.address1 ?? "", apartment: a.address2 ?? "",
    city: a.city ?? "", region: a.province ?? "", postalCode: a.zip ?? "", countryCode: a.countryCode ?? "" }
    : { ...emptyAddress };
}
