import type { HeadersFunction, LoaderFunctionArgs, ShouldRevalidateFunction } from "react-router";
import { data, Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";

import { listStockists } from "../catalog.server";
import { ClaimError } from "../claim-data.server";
import { tagCounts } from "../persistence.d1.server";
import { authenticateStaff } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { admin, session } = await authenticateStaff(request);
  const [counts, catalog] = await Promise.all([
    tagCounts(session.shop),
    listStockists(admin, session.shop)
      .then(stockists => ({ stockists, stockistError: null }))
      .catch((error: unknown) => {
        if (!(error instanceof ClaimError)) throw error;
        return { stockists: [], stockistError: error.message };
      }),
  ]);
  return data({ apiKey: process.env.SHOPIFY_API_KEY || "", counts, ...catalog }, {
    headers: { "Cache-Control": "private, no-store" },
  });
};

export const shouldRevalidate: ShouldRevalidateFunction = ({
  currentUrl, nextUrl, formData, formMethod, defaultShouldRevalidate,
}) => {
  if (formData?.get("intent") === "complete-mailing") return false;
  const paging = !formMethod && currentUrl.pathname === nextUrl.pathname &&
    currentUrl.search !== nextUrl.search && [...nextUrl.searchParams.keys()].every(key => ["mailing", "page", "tags"].includes(key));
  return paging ? false : defaultShouldRevalidate;
};

export default function App() {
  const { apiKey } = useLoaderData<typeof loader>();

  return (
    <AppProvider apiKey={apiKey}>
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs React Router to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
