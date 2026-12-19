import '../styles/admin-tablet.css';
import {BackToHome} from "../components/BackToHome";
import { Link, Outlet, useLoaderData, useRouteError } from "react-router";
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
        <s-link href="/app/retail">Retail Stock</s-link>
        <s-link href="/app?view=daily">Daily Labels</s-link>
        <s-link href="/app/acs-operations">ACS Operations</s-link>
        <s-link href="/app/geniki-operations">Geniki Operations</s-link>
        <s-link href="/app/vouchers">EasyMail Daily Labels</s-link>
        <s-link href="/app/employees">Employees and tablets</s-link>
        <s-link href="/app/voice">Voice Management</s-link>
        <s-link href="/app/performance">Performance</s-link>
        <s-link href="/app/packing-history">Packing History</s-link>
        <s-link href="/app?view=tracking">Courier Tracking</s-link>
      </s-app-nav>
      <details className="admin-tablet-nav"><summary>Courier admin navigation</summary><nav aria-label="Courier admin pages">{[['/app?view=daily','Daily labels'],['/app?view=tracking','Tracking'],['/app/retail','Retail Stock'],['/app/employees','Employees and tablets'],['/app/acs-operations','ACS operations'],['/app/geniki-operations','Geniki operations'],['/app/performance','Performance'],['/app/packing-history','Packing history']].map(([to,label])=><Link key={to} to={to}>{label}</Link>)}</nav></details>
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

