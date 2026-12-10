import { Liquid } from "liquidjs";
import { authenticate } from "../shopify.server";
import template from "../templates/gift-exchange.liquid?raw";

const liquid = new Liquid();
const dateInAthens = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/Athens",
  day: "2-digit",
  month: "2-digit",
  year: "numeric",
});

const giftExchangeOrder = `#graphql
  query GiftExchangeOrder($id: ID!, $after: String) {
    order(id: $id) {
      name
      createdAt
      shippingAddress { countryCodeV2 }
      billingAddress { countryCodeV2 }
      lineItems(first: 250, after: $after) {
        nodes { title quantity }
        pageInfo { hasNextPage endCursor }
      }
    }
  }
`;

export async function loader({ request }) {
  const { admin, cors } = await authenticate.admin(request);
  const orderId = new URL(request.url).searchParams.get("orderId") ?? "";
  const numericId = /^(?:gid:\/\/shopify\/Order\/)?(\d+)$/.exec(orderId)?.[1];
  if (!numericId) {
    return cors(new Response("Invalid order", { status: 400 }));
  }

  const id = `gid://shopify/Order/${numericId}`;
  const lineItems = [];
  let order;
  let after = null;
  do {
    const response = await admin.graphql(giftExchangeOrder, { variables: { id, after } });
    const { data, errors } = await response.json();
    if (errors?.length || !response.ok) {
      return cors(new Response("Unable to load order", { status: 502 }));
    }
    order = data?.order;
    if (!order) {
      return cors(new Response("Order not found", { status: 404 }));
    }
    lineItems.push(...order.lineItems.nodes);
    const { hasNextPage, endCursor } = order.lineItems.pageInfo;
    after = hasNextPage ? endCursor : null;
  } while (after);

  const receipt = await liquid.parseAndRender(template, {
    order: {
      name: order.name,
      local_date: dateInAthens.format(new Date(order.createdAt)),
      shipping_address: { country_code: order.shippingAddress?.countryCodeV2 },
      billing_address: { country_code: order.billingAddress?.countryCodeV2 },
      line_items: lineItems,
    },
  });

  return cors(new Response(`<!doctype html>
<html>
<head>
<meta charset="utf-8">
<title>Gift Exchange</title>
<style>@page { margin: 0; } body { margin: 0; }</style>
</head>
<body>${receipt}</body>
</html>`, {
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "private, no-store",
    },
  }));
}
