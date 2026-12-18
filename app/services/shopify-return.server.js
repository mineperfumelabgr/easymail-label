async function graphql(admin, query, variables) {
  const { data, errors } = await (
    await admin.graphql(query, { variables })
  ).json();
  if (errors?.length || !data)
    throw Error(errors?.[0]?.message || "Check Shopify returns access.");
  return data;
}

function complete(connection) {
  if (!connection || connection.pageInfo.hasNextPage)
    throw Error("Review this complex return in Shopify.");
  return connection.nodes;
}

export async function returnTarget(admin, id, fulfillmentId) {
  const { order } = await graphql(
    admin,
    `
      query GenikiReturn($id: ID!) {
        order(id: $id) {
          id
          email
          cancelledAt
          returns(first: 10) {
            pageInfo {
              hasNextPage
            }
            nodes {
              id
              status
              reverseFulfillmentOrders(first: 5) {
                pageInfo {
                  hasNextPage
                }
                nodes {
                  id
                  status
                  reverseDeliveries(first: 1) {
                    nodes {
                      id
                    }
                  }
                }
              }
            }
          }
        }
      }
    `,
    { id },
  );
  if (!order || order.id !== id || order.cancelledAt || !order.email?.trim())
    throw Error("An active order with an email address is required.");
  const open = complete(order.returns).filter((r) => r.status === "OPEN");
  if (open.length !== 1)
    throw Error(
      "Open or approve exactly one customer return in Shopify before sending a label.",
    );
  const targets = complete(open[0].reverseFulfillmentOrders).filter(
    (r) => r.status === "OPEN",
  );
  if (targets.length !== 1 || targets[0].reverseDeliveries.nodes.length)
    throw Error(
      "Check Shopify. A single open return shipment without an existing delivery is required.",
    );
  const target = targets[0].id;
  if (!fulfillmentId)
    throw Error(
      "Missing original fulfillment. Review the shipment in Shopify.",
    );
  const { fulfillment, reverseFulfillmentOrder } = await graphql(
    admin,
    `
      query ReturnItems($fid: ID!, $rid: ID!) {
        fulfillment: node(id: $fid) {
          ... on Fulfillment {
            order {
              id
            }
            fulfillmentLineItems(first: 100) {
              pageInfo {
                hasNextPage
              }
              nodes {
                id
              }
            }
          }
        }
        reverseFulfillmentOrder: node(id: $rid) {
          ... on ReverseFulfillmentOrder {
            lineItems(first: 100) {
              pageInfo {
                hasNextPage
              }
              nodes {
                fulfillmentLineItem {
                  id
                }
              }
            }
          }
        }
      }
    `,
    { fid: fulfillmentId, rid: target },
  );
  const original = new Set(
    complete(fulfillment?.fulfillmentLineItems).map((i) => i.id),
  );
  const items = complete(reverseFulfillmentOrder?.lineItems);
  if (
    fulfillment.order.id !== id ||
    !items.length ||
    items.some((i) => !original.has(i.fulfillmentLineItem?.id))
  )
    throw Error("Return items do not match the selected shipment.");
  return target;
}

export async function stageLabel(admin, pdf) {
  const { stagedUploadsCreate: upload } = await graphql(
    admin,
    `
      mutation StageReturn($input: [StagedUploadInput!]!) {
        stagedUploadsCreate(input: $input) {
          stagedTargets {
            url
            resourceUrl
            parameters {
              name
              value
            }
          }
          userErrors {
            message
          }
        }
      }
    `,
    {
      input: [
        {
          resource: "RETURN_LABEL",
          filename: "geniki-return.pdf",
          mimeType: "application/pdf",
          httpMethod: "POST",
          fileSize: String(pdf.length),
        },
      ],
    },
  );
  const target = upload.stagedTargets?.[0];
  if (
    upload.userErrors.length ||
    !target?.resourceUrl ||
    !target.url?.startsWith("https://")
  )
    throw Error(upload.userErrors[0]?.message || "Unable to stage return PDF.");
  const body = new FormData();
  for (const p of target.parameters) body.append(p.name, p.value);
  body.append(
    "file",
    new Blob([pdf], { type: "application/pdf" }),
    "geniki-return.pdf",
  );
  const response = await fetch(target.url, {
    method: "POST",
    body,
    redirect: "error",
    signal: AbortSignal.timeout(20000),
  });
  if (!response.ok)
    throw Error("PDF upload failed. Retry with the saved coupon.");
  return target.resourceUrl;
}

export async function sendLabel(admin, id, url) {
  const { reverseDeliveryCreateWithShipping: delivery } = await graphql(
    admin,
    `
      mutation AttachReturn($id: ID!, $label: ReverseDeliveryLabelInput!) {
        reverseDeliveryCreateWithShipping(
          reverseFulfillmentOrderId: $id
          reverseDeliveryLineItems: []
          labelInput: $label
          notifyCustomer: true
        ) {
          reverseDelivery {
            id
            deliverable {
              ... on ReverseDeliveryShippingDeliverable {
                label {
                  publicFileUrl
                }
              }
            }
          }
          userErrors {
            message
          }
        }
      }
    `,
    { id, label: { fileUrl: url } },
  );
  if (delivery.userErrors.length && !delivery.reverseDelivery)
    throw Object.assign(Error(delivery.userErrors[0].message), {
      rejectedByShopify: true,
    });
  if (!delivery.reverseDelivery?.deliverable?.label?.publicFileUrl)
    throw Error(
      delivery.userErrors[0]?.message ||
        "Check label and notification in Shopify before retrying.",
    );
  return delivery.reverseDelivery.id;
}
