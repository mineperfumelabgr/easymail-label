import {BackToHome} from "../components/BackToHome";
import { Outlet, useLoaderData, useRouteError } from "react-router";
import { boundary } from "@shopify/shopify-app-react-router/server";
import { AppProvider } from "@shopify/shopify-app-react-router/react";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }) => {
  await authenticate.admin(request);

  // eslint-disable-next-line no-undef
  return { apiKey: process.env.SHOPIFY_API_KEY || "" };
};

export default function App() {
  const { apiKey } = useLoaderData();

  return (
    <AppProvider embedded apiKey={apiKey}>
      <s-app-nav>
        <s-link href="/app">Home</s-link>
        <s-link href="/app/packing-station">Packing Station</s-link>
        <s-link href="/app?view=daily">Daily Labels</s-link>
        <s-link href="/app/acs-operations">ACS Operations</s-link>
        <s-link href="/app/geniki-operations">Geniki Operations</s-link>
        <s-link href="/app/vouchers">EasyMail Daily Labels</s-link>
        <s-link href="/app/employees">Dipendenti</s-link>
        <s-link href="/app?view=tracking">Courier Tracking</s-link>
      </s-app-nav>
      <BackToHome />
      <Outlet />
    </AppProvider>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers = (headersArgs) => {
  return boundary.headers(headersArgs);
};
