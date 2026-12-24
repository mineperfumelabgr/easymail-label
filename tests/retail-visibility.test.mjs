import test from "node:test";
import assert from "node:assert/strict";
import { build } from "esbuild";
const mocks = {
  "order-shelf.server": "export const orderShelf=()=>({})",
  "db.server":
    "export default new Proxy({},{get:(_,key)=>globalThis.vis.db[key]})",
  "packing-access.server": `export const deviceFor=()=>globalThis.vis.device,packingIdentity=()=>globalThis.vis.identity,checkOrigin=()=>{},noStoreHeaders=()=>({}),checkPackingPin=()=>({employee:globalThis.vis.employee}),packingAdmin=()=>({})`,
  "station-admin.server": `export const isManager=i=>i.employee?.id==='owner'`,
  "retail.server": `export const badge=()=>({enabled:true}),retail=(_a,_s,_n,_i,manager)=>({enabled:true,manager}),retailError=()=>({error:'sync'})`,
};
const bundle = await build({
  stdin: {
    contents:
      "export {action as toggle} from './app/routes/packing-visibility.js';export {action,loader} from './app/routes/packing-retail.js'",
    resolveDir: process.cwd(),
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  plugins: [
    {
      name: "mock",
      setup(b) {
        b.onResolve({ filter: /\.server$/ }, (a) => ({
          path: a.path.split("/").pop(),
          namespace: "mock",
        }));
        b.onLoad({ filter: /.*/, namespace: "mock" }, (a) => ({
          contents: mocks[a.path],
        }));
      },
    },
  ],
});
const api = await import(
  "data:text/javascript;base64," +
    Buffer.from(bundle.outputFiles[0].contents).toString("base64")
);
function reset() {
  const s = (globalThis.vis = {
    device: { id: "d", shop: "x" },
    employee: { id: "owner" },
    events: [],
  });
  const match = (w) =>
    s.row &&
    Object.entries(w).every(([k, v]) =>
      k === "expires" ? s.row.expires > v.gt : v === s.row[k],
    );
  s.db = {
    retailVisibility: {
      upsert: ({ create, update }) =>
        (s.row = s.row
          ? { ...s.row, ...update }
          : { visible: false, ...create }),
      findFirst: ({ where }) => (match(where) ? s.row : null),
      updateMany: ({ where, data }) => {
        if (!match(where)) return { count: 0 };
        Object.assign(s.row, data);
        return { count: 1 };
      },
    },
    employee: { findFirst: () => s.employee },
    retailEvent: { create: ({ data }) => s.events.push(data) },
    retailStock: { upsert: () => (s.on = true) },
    $transaction: (f) => f(s.db),
  };
  return s;
}
const call = (body, fn = api.toggle) => fn({ request: { json: () => body } });
test("visibility requires paired logged-out tablet and manager PIN", async () => {
  const s = reset();
  s.employee = { id: "staff" };
  assert.equal((await call({ op: "unlock" })).status, 403);
  s.employee.id = "owner";
  s.identity = {};
  assert.equal((await call({ op: "unlock" })).status, 403);
  s.identity = null;
  s.device = null;
  assert.equal((await call({ op: "unlock" })).status, 403);
  assert.equal(s.row, undefined);
});
test("hidden by default, device-scoped switch, expires, no replay, hidden API blocked", async () => {
  const s = reset();
  const unlock = async () => await (await call({ op: "unlock" })).json();
  const a = await unlock();
  assert.equal(a.visible, false);
  const show = { op: "set", visible: true, permit: a.permit };
  s.device.id = "other";
  assert.equal((await call(show)).status, 403);
  s.device.id = "d";
  assert.equal((await call(show)).status, 200);
  assert.equal((await call(show)).status, 403);
  s.identity = { shop: "x", deviceId: "d", employee: { id: "staff" } };
  assert.equal((await (await call({}, api.loader)).json()).enabled, true);
  s.identity = null;
  const b = await unlock();
  assert.equal(b.visible, true);
  s.row.expires = new Date(0);
  assert.equal(
    (await call({ op: "set", visible: false, permit: b.permit })).status,
    403,
  );
  assert.equal(
    (await call({ op: "set", visible: false, permit: (await unlock()).permit }))
      .status,
    200,
  );
  assert.equal(s.events.length, 2);
  s.identity = { shop: "x", deviceId: "d", employee: { id: "staff" } };
  assert.equal(
    (await call({ op: "sync", employee: "staff" }, api.action)).status,
    403,
  );
  assert.equal((await (await call({}, api.loader)).json()).enabled, false);
});
test("tablet grants manager privileges only for owner shelf targets", async () => {
  const s = reset();
  s.row = { shop: "x", deviceId: "d", visible: true };
  for (const id of ["owner", "staff"]) {
    s.identity = { shop: "x", deviceId: "d", employee: { id } };
    for (const op of [
      "group",
      "target",
      "enable",
      "correct",
      "prepare",
      "count",
    ]) {
      const result = await (
        await call({ op, employee: id, manager: true }, api.action)
      ).json();
      assert.equal(
        result.manager,
        id === "owner" && ["group", "target"].includes(op),
      );
    }
  }
});
