import { useState } from "react";
import { LoginErrorType } from "@shopify/shopify-app-react-router/server";
import type { LoaderFunctionArgs } from "react-router";
import { Form, useActionData, useLoaderData } from "react-router";

import { login } from "../../shopify.server";

export async function loader({ request }: LoaderFunctionArgs) {
  const { shop } = await login(request);
  const errors: { shop?: string } = {};
  if (shop === LoginErrorType.MissingShop) {
    errors.shop = "Please enter your shop domain to log in";
  } else if (shop === LoginErrorType.InvalidShop) {
    errors.shop = "Please enter a valid shop domain to log in";
  }
  return { errors };
}

export const action = loader;

export default function Auth() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const [shop, setShop] = useState("");
  const { errors } = actionData || loaderData;

  return (
    <>
      <script src="https://cdn.shopify.com/shopifycloud/polaris.js" />
      <s-page>
        <Form method="post">
        <s-section heading="Log in">
          <s-text-field
            name="shop"
            label="Shop domain"
            details="example.myshopify.com"
            value={shop}
            onChange={(e) => setShop(e.currentTarget.value ?? "")}
            autocomplete="on"
            error={errors.shop}
          ></s-text-field>
          <s-button type="submit">Log in</s-button>
        </s-section>
        </Form>
      </s-page>
    </>
  );
}
