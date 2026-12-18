import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
import { parse } from "graphql";
const bundle = await build({
  entryPoints: ["app/services/geniki-customer-return.server.js"],
  write: false,
  bundle: true,
  format: "esm",
  platform: "node",
  plugins: [
    {
      name: "mock",
      setup(b) {
        b.onResolve({ filter: /\/(db|geniki)\.server$/ }, (a) => ({
          path: a.path,
          namespace: "mock",
        }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents: a.path.includes("db.server")
            ? "export default {get courierShipment(){return globalThis.returns.db}}"
            : 'export const genikiLive={authenticate:async()=>1,createOrderReturn:async()=>{globalThis.returns.created++;return {ReturnSerial:"ABC"}},returnPdf:async()=>Buffer.from("%PDF-test")},genikiSandbox=genikiLive',
        }));
      },
    },
  ],
});
const { genikiCustomerReturn } = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
const connection = (...nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
function fixture() {
  const id = "gid://shopify/Order/1",
    row = {
      id: "s",
      shop: "x",
      carrier: "Geniki",
      orderId: id,
      fulfillmentId: "f",
      environment: "live",
      status: "Delivered",
      voucher: "out",
      returnSerial: null,
      returnTargetId: null,
      returnDeliveryId: null,
      returnSending: false,
      returnPending: false,
    };
  const target = { status: "OPEN", id: "r", reverseDeliveries: connection() };
  const order = {
    id,
    email: "a@example.org",
    returns: connection({
      status: "OPEN",
      reverseFulfillmentOrders: connection(target),
    }),
  };
  const s = (globalThis.returns = {
    row,
    order,
    target,
    created: 0,
    sent: 0,
    db: {
      findFirstOrThrow: async () => ({ ...row }),
      updateMany: async ({ where, data }) => {
        if (Object.entries(where).some(([k, v]) => row[k] !== v))
          return { count: 0 };
        Object.assign(row, data);
        return { count: 1 };
      },
      update: async ({ data }) => Object.assign(row, data),
    },
  });
  const admin = {
    graphql: async (q, { variables }) => {
      const op = parse(q).definitions[0].name.value;
      let data;
      if (op === "GenikiReturn") data = { order };
      if (op === "ReturnItems")
        data = {
          fulfillment: {
            order: { id },
            fulfillmentLineItems: connection({ id: "i" }),
          },
          reverseFulfillmentOrder: {
            lineItems: connection({
              fulfillmentLineItem: { id: s.wrong ? "other" : "i" },
            }),
          },
        };
      if (op === "StageReturn") {
        assert.equal(variables.input[0].resource, "RETURN_LABEL");
        data = {
          stagedUploadsCreate: {
            userErrors: [],
            stagedTargets: [
              {
                parameters: [],
                url: "https://example.org/stage",
                resourceUrl: "staged",
              },
            ],
          },
        };
      }
      if (op === "AttachReturn") {
        assert.match(q, /notifyCustomer:\s*true/);
        assert.deepEqual(variables, { id: "r", label: { fileUrl: "staged" } });
        s.sent++;
        if (s.timeout) throw Error("timeout");
        data = {
          reverseDeliveryCreateWithShipping: {
            userErrors: [],
            reverseDelivery: {
              id: "d",
              deliverable: { label: { publicFileUrl: "label" } },
            },
          },
        };
      }
      return { json: async () => ({ data }) };
    },
  };
  globalThis.fetch = async (url, { body }) => {
    assert.equal(await body.get("file").text(), "%PDF-test");
    return { ok: !s.fail };
  };
  const form = new FormData();
  for (const [k, v] of Object.entries({
    id: "s",
    days: "30",
    requested: "on",
    notifyCustomer: "yes",
  }))
    form.set(k, v);
  s.send = () => genikiCustomerReturn("x", form, admin);
  return s;
}
test("concurrent sends and repeated submission issue and notify only once", async () => {
  const s = fixture();
  await Promise.allSettled([s.send(), s.send()]);
  await s.send();
  assert.equal(s.row.returnDeliveryId, "d");
  assert.equal(s.created, 1);
  assert.equal(s.sent, 1);
});
test("no issue for missing email, absent or ambiguous return, existing delivery or wrong items", async () => {
  for (const change of [
    (s) => (s.order.email = ""),
    (s) => (s.order.returns = connection()),
    (s) => s.order.returns.nodes.push({ status: "OPEN" }),
    (s) => (s.target.reverseDeliveries = connection({ id: "other" })),
    (s) => (s.wrong = true),
  ]) {
    const s = fixture();
    change(s);
    await assert.rejects(s.send());
    assert.equal(s.created, 0);
    assert.equal(s.sent, 0);
  }
});
test("failed upload retries with saved serial", async () => {
  const s = fixture();
  s.fail = true;
  await assert.rejects(s.send(), /upload failed/);
  s.fail = false;
  await s.send();
  assert.equal(s.created, 1);
  assert.equal(s.sent, 1);
});
test("uncertain Shopify response prevents second notification", async () => {
  const s = fixture();
  s.timeout = true;
  await assert.rejects(s.send(), /unknown/);
  await assert.rejects(s.send(), /in progress/);
  assert.equal(s.sent, 1);
});
