import { test } from "node:test";
import assert from "node:assert/strict";
import {
  initial,
  retailList,
  compareRetailNames,
  catalog,
  category,
  change,
  rows,
  sales,
} from "../app/services/retail.js";
import { build } from "esbuild";
import { parse } from "graphql";
const first = "2026-12-19T10:00:00Z";
const variant = (title = "50 ml", name = "Perfume") => ({
  id: "v",
  title,
  product: { title: name, tags: [], status: "ACTIVE" },
  barcode: "abc",
  inventoryQuantity: 10,
  inventoryItem: { tracked: true },
});
function prep(n = 2) {
  const s = initial();
  catalog(s, [variant()]);
  change(s, { op: "count", counts: { v: n } }, false, first);
  return s;
}
const sale = (id, quantity, patch = {}) => ({
  id,
  name: "#1",
  sourceName: "pos",
  processedAt: "2026-12-19T10:01:00Z",
  displayFinancialStatus: "PAID",
  lineItems: {
    pageInfo: { hasNextPage: false },
    nodes: [{ id, quantity, variant: { id: "v" } }],
  },
  ...patch,
});
test("retail variant defaults and exclusions", () => {
  for (const size of [20, 50, 100])
    assert.equal(category(variant(size + "ml")), size + " ml");
  assert.equal(category(variant("2 ml")), null);
  assert.equal(category(variant("50 ml", "Tester Vesevo")), null);
  assert.equal(category(variant("100 ml", "Body Oil")), "Body");
  assert.equal(
    category(variant("10 x 2 ml", "Sample Set Best Seller")),
    "Sample Set",
  );
  assert.equal(initial().groups["Sample Set"], 5);
});
test("initial shelf count sets cutoff and eliminates double counting", () => {
  const s = prep();
  for (const p of [
    { processedAt: first },
    { sourceName: "web" },
    { test: true },
    { cancelledAt: first },
    { displayFinancialStatus: "PENDING" },
  ])
    assert.deepEqual(sales(s, [sale("x", 1, p)]), []);
  const orders = [sale("a", 1), sale("b", 1), sale("c", 1)];
  assert.deepEqual(
    sales(s, orders).map((e) => e.upstairs),
    [0, 0, 1],
  );
  assert.equal(rows(s)[0].prepare, 2);
  assert.deepEqual(sales(s, orders), []);
  change(s, { op: "count", counts: { v: 2 } }, false, "2026-12-19T11:00:00Z");
  sales(s, orders);
  assert.equal(s.items.v.shelf, 2);
});
test("no preparation before count, insufficient stock and online shelf withdrawal", () => {
  const s = initial();
  catalog(s, [variant()]);
  assert.equal(rows(s)[0].prepare, 0);
  assert.throws(() => change(s, { op: "count", counts: {} }, false, first));
  change(s, { op: "count", counts: { v: 2 } }, false, first);
  change(s, { op: "take", qty: 1, id: "v" }, false);
  catalog(s, [{ ...variant(), inventoryQuantity: 1 }]);
  assert.equal(rows(s)[0].waiting, 1);
  assert.equal(rows(s)[0].prepare, 0);
  catalog(s, [variant()]);
  assert.equal(rows(s)[0].prepare, 1);
});
test("partial preparation, wrong code, overfill, undo, all transferred once", () => {
  const s = prep(0);
  const move = (op, qty = 1, codes = ["abc"]) =>
    change(s, { op, id: "v", qty, codes }, false);
  assert.throws(() => move("prepare", 1, ["bad"]), /barcode/);
  assert.throws(() => move("prepare", 3), /stock/);
  move("prepare");
  assert.equal(rows(s)[0].prepare, 1);
  move("unpack");
  move("prepare", 2, ["abc", "abc"]);
  move("transfer");
  assert.equal(rows(s)[0].prepare, 0);
  assert.equal(rows(s)[0].shelf, 1);
  move("transferAll");
  assert.equal(rows(s)[0].shelf, 2);
  assert.throws(() => move("transferAll"));
  assert.equal(s.items.v.available, 10);
});
test("admin only configuration and adjustment, category override retained", () => {
  const s = prep(),
    target = { op: "target", id: "v", qty: 4 };
  assert.throws(() => change(s, target, false));
  assert.throws(() => change(s, { op: "correct", id: "v", qty: 1 }, false));
  change(s, target, true);
  change(s, { op: "group", id: "50 ml", qty: 1 }, true);
  catalog(s, [variant()]);
  assert.equal(rows(s)[0].target, 4);
  change(s, { ...target, qty: null }, true);
  assert.equal(rows(s)[0].target, 1);
});
const bundle = await build({
  entryPoints: ["app/services/retail.server.js"],
  write: false,
  bundle: true,
  platform: "node",
  format: "esm",
  plugins: [
    {
      name: "db",
      setup(b) {
        b.onResolve({ filter: /\/db\.server$/ }, () => ({
          path: "db",
          namespace: "mock",
        }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, () => ({
          contents:
            "export default new Proxy({},{get:(_,key)=>globalThis.retailMock[key]})",
        }));
      },
    },
  ],
});
const api = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
test("isolated shop, disabled by default, version guard, audit and only Shopify reads", async () => {
  const shops = {},
    events = [];
  const db = (globalThis.retailMock = {
    retailVisibility: { updateMany: async () => ({ count: 0 }) },
    retailStock: {
      findUnique: async ({ where }) => structuredClone(shops[where.shop]),
      create: async ({ data }) => (shops[data.shop] = data),
      updateMany: async ({ data, where }) => {
        assert.equal(shops[where.shop].revision, where.revision);
        Object.assign(shops[where.shop], data);
        return { count: 1 };
      },
    },
    retailEvent: {
      findMany: async () => events,
      create: async ({ data }) => events.push(data),
    },
    $transaction: async (f) => f(db),
  });
  let calls = 0;
  const admin = {
    graphql: async (query) => {
      const def = parse(query).definitions[0];
      assert.equal(def.operation, "query");
      calls++;
      const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
      return {
        json: async () => ({
          data: {
            productVariants: page([variant()]),
            orders: page([
              sale("pos", 1, { processedAt: "2099-01-01T10:00:00Z" }),
            ]),
            productVariant: variant(),
          },
        }),
      };
    },
  };
  const run = (input, manager = false) =>
    api.retail(admin, "shop", "staff", input, manager);
  assert.equal((await api.badge("shop")).enabled, false);
  await assert.rejects(run({ op: "sync" }), /disabled/);
  assert.equal(calls, 0);
  await run({ op: "enable", enabled: true, revision: 0 }, true);
  const a = await run({ op: "sync" });
  await run({ op: "count", counts: { v: 2 }, revision: a.revision });
  await assert.rejects(
    run({ op: "count", counts: { v: 0 }, revision: a.revision }),
    /stale/,
  );
  await run({ op: "sync" });
  const b = await run({ op: "sync" });
  assert.equal(b.items[0].prepare, 1);
  assert.equal(b.history.length, 0);
  const c = await run({
    op: "prepare",
    id: "v",
    qty: 1,
    codes: ["abc"],
    revision: b.revision,
  });
  assert.equal(c.items[0].ready, 1);
  assert.equal(events.at(-1).actor, "staff");
  assert.equal((await api.badge("other")).enabled, false);
  await run({ op: "enable", enabled: false, revision: c.revision }, true);
  await assert.rejects(
    run({ op: "transferAll", revision: c.revision + 1 }),
    /disabled/,
  );
});
test("manual preparation only when barcode unavailable, with audit marker", () => {
  const s = prep(0),
    input = { op: "prepare", qty: 1, codes: [null], id: "v", manual: true };
  assert.throws(() => change(s, input, false), /barcode/);
  s.items.v.codes = [];
  assert.throws(() => change(s, { ...input, manual: false }, false), /barcode/);
  assert.equal(change(s, input, false).manual, true);
  assert.equal(s.items.v.ready, 1);
});
test("shelf filters show physical units only, while counts retain empty targets", () => {
  const items = [
    {
      title: "Lime",
      variantTitle: "20ml",
      group: "20 ml",
      target: 2,
      shelf: 0,
      codes: ["123"],
    },
    {
      title: "Lime",
      variantTitle: "50ml",
      group: "50 ml",
      target: 2,
      shelf: 1,
      codes: ["456"],
    },
    { title: "Bag", group: "Other", target: 0, shelf: 1, codes: [] },
  ];
  assert.deepEqual(retailList(items, "shelf"), items.slice(1));
  assert.deepEqual(retailList(items, "shelf", "50 ml", " LIME "), [items[1]]);
  assert.deepEqual(retailList(items, "shelf", "20 ml"), []);
  assert.deepEqual(retailList(items, "count"), items.slice(0, 2));
  assert.deepEqual(retailList(items, "settings", "Other"), [items[2]]);
});
test("a missing pair with one available unit splits across prepare and waiting", () => {
  const state = prep(0);
  state.items.v.available = 1;
  const before = rows(state);
  for (const key of ["prepare", "waiting"])
    assert.equal(retailList(before, key, "50 ml", "abc")[0][key], 1);
  change(
    state,
    { op: "prepare", id: "v", qty: 1, codes: ["abc"] },
    false,
    first,
  );
  assert.equal(rows(state)[0].ready, 1);
  assert.equal(retailList(rows(state), "shelf").length, 0);
  change(state, { op: "transfer", id: "v", qty: 1 }, false, first);
  assert.equal(rows(state)[0].shelf, 1);
  assert.equal(rows(state)[0].waiting, 1);
});
test("shelf corrections sort by name and numeric format regardless of shelf quantity", () => {
  const items = [
    { title: "Vesevo", shelf: 0 },
    { title: "AMBRE CAFÈ", variantTitle: "100ml", shelf: 0 },
    { title: "Ambre Café", variantTitle: "50ml", shelf: 1 },
    { title: "Ambre Café", variantTitle: "20ml", shelf: 2 },
  ];
  assert.deepEqual([...items].sort(compareRetailNames), [...items].reverse());
});
test("mixed retail confirmation validates scans and records only manual units", () => {
  const state = prep(0);
  const input = {
    op: "prepare",
    id: "v",
    qty: 2,
    codes: ["abc", null],
    manual: true,
    manualReason: "missing-or-unreadable",
  };
  assert.throws(
    () => change(state, { ...input, codes: ["bad", null] }, false),
    /barcode/,
  );
  assert.throws(
    () => change(state, { ...input, manual: false }, false),
    /barcode/,
  );
  const result = change(state, input, false);
  assert.equal(result.manualQty, 1);
  assert.equal(result.ready, 2);
  assert.equal(state.items.v.shelf, 0);
  assert.throws(() => change(state, input, false), /stock/);
});
