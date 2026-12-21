import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { priorLabel, matchesChoice } from "../app/services/reopened-order.js";
const order = {
  id: "gid://shopify/Order/1",
  name: "#1",
  displayFulfillmentStatus: "UNFULFILLED",
  shippingAddress: { countryCodeV2: "GR" },
};
const old = {
  orderId: order.id,
  id: "shipment",
  voucher: "123",
  carrier: "Geniki",
  status: "Ready for pickup",
  codAmount: 0,
  pickupDate: "2026-12-01",
};
const returned = {
  ...old,
  status: "RETURN TO SENDER",
  completedAt: new Date(),
};
test("Returned labels allow a fresh voucher only", () => {
  const label = priorLabel(order, returned);
  assert.equal(matchesChoice({ ...label, mode: "reuse" }, label), false);
  assert.equal(matchesChoice({ ...label, mode: "new" }, label), true);
});
test("Changes and pending requests cannot reuse an earlier decision", () => {
  const label = priorLabel(order, old);
  assert.ok(matchesChoice({ ...label, mode: "reuse" }, label));
  for (const patch of [
    { id: "other" },
    { voucher: "456" },
    { status: "Packing verification pending" },
    { orderId: "other" },
  ]) {
    assert.ok(
      !matchesChoice(
        { ...label, mode: "new" },
        priorLabel(order, { ...old, ...patch }),
      ),
    );
  }
  const acs = { ...old, carrier: "ACS", trackingState: "IN_TRANSIT" };
  assert.equal(
    priorLabel({ ...order, acs: { value: "123" } }, acs).canReuse,
    false,
  );
  assert.equal(priorLabel(order, acs), null);
});
test("Batch is kept intact until every conflict is answered. Assignment never issues labels", async () => {
  const source = readFileSync("app/services/packing-station.server.js", "utf8");
  const rows = [];
  const db = {
    employee: { findFirst: () => ({ name: "operator" }) },
    packingStationPending: {
      findFirst: () => null,
      createMany: ({ data }) => rows.push(...data),
    },
    packingAudit: { create() {} },
    $transaction: (fn) => fn(db),
  };
  const lookup = (_, id) => ({ ...order, id });
  const ctx = {
    db,
    String,
    URLSearchParams,
    priorLabel,
    matchesChoice,
    PICKUP: "Pickup",
    packingOrderSummary: lookup,
    packingOrder: lookup,
    packingDelivery: () => "shipping",
    isStorePickup: () => false,
    shipmentFor: (_, o) => (o.id === order.id ? returned : null),
    rulesFor: () => ({ GR: "ACS" }),
    matchesFulfillmentScope: () => true,
    batchPickupDate: () => "2026-12-21",
    packingToday: () => "2026-12-21",
  };
  runInNewContext(
    source
      .slice(source.indexOf("export async function packingAction"))
      .replace("export ", ""),
    ctx,
  );
  const data = new FormData();
  data.set("intent", "assign");
  data.set("employee", "op");
  data.append("orderIds", order.id + "2");
  data.append("orderIds", order.id);
  const assign = () => ctx.packingAction({}, "shop", data, { defer: true });
  assert.equal((await assign()).conflicts.length, 1);
  data.set("shipment:" + order.id, old.id);
  data.set("voucher:" + order.id, old.voucher);
  data.set("mode:" + order.id, "reuse");
  assert.equal((await assign()).conflicts[0].canReuse, false);
  assert.equal(rows.length, 0);
  data.set("mode:" + order.id, "new");
  assert.ok((await assign()).assigned);
  assert.equal(rows.length, 2);
  assert.equal(rows[0].voucherChoice, undefined);
  assert.equal(rows[1].voucherChoice.mode, "new");
  assert.equal(rows[1].carrier, "Geniki");
});
for (const carrier of ["Geniki", "ACS"])
  for (const mode of ["new", "reuse"])
    test(
      carrier + " " + mode + " at print waits for barcode confirmation",
      async () => {
        const source = readFileSync(
          "app/services/courier-workspace.server.js",
          "utf8",
        );
        const active = {
          ...order,
          acs: carrier === "ACS" ? { value: "123" } : null,
          fulfillmentOrders: {
            pageInfo: {},
            nodes: [
              {
                id: "group",
                status: "OPEN",
                lineItems: {
                  pageInfo: {},
                  nodes: [{ id: "line", remainingQuantity: 2 }],
                },
              },
            ],
          },
        };
        const previous = { ...old, carrier, fulfillmentId: "cancelled" };
        let row = previous,
          issues = 0;
        const db = {
          packingStationPending: {
            findUnique: () => ({ id: "s", state: "issuing" }),
          },
          courierShipment: {
            findUnique: () => row,
            updateMany: ({ data }) => {
              Object.assign(row, data);
              return { count: 1 };
            },
            create: ({ data }) => (row = { ...data, id: "new" }),
            update: ({ data }) => Object.assign(row, data),
          },
          $transaction: (fn) => fn(db),
        };
        const api = {
          authenticate: () => "key",
          create: async () => {
            issues++;
            return { Voucher: "456", JobId: "job" };
          },
        };
        const ctx = {
          db,
          priorLabel,
          matchesChoice,
          isPosOrder: () => false,
          withOrderContacts: () => ({ data: { order: active } }),
          isCourierTestShop: () => false,
          genikiLive: api,
          genikiParcelNumbers: (v) => [v],
          collectionAmount: () => 0,
          orderIdentity: () => ({}),
          randomUUID: () => "ref",
          WAIT: "Packing verification pending",
          createOrReuseAcsLabel: async (opts) => {
            assert.equal(opts.forceNew, true);
            assert.equal(opts.expectedVoucher, "123");
            assert.equal(opts.deferPacking, true);
            issues++;
            return { voucherNumber: "456", shipmentNumbers: ["456"] };
          },
        };
        runInNewContext(
          source
            .slice(source.indexOf("export async function issue"))
            .replace("export ", ""),
          ctx,
        );
        const options = {
          pickupDate: "2026-12-21",
          employeeName: "operator",
          packingSessionId: "s",
          defer: true,
          voucherChoice: { ...priorLabel(active, previous), mode },
        };
        const result = await ctx.issue(
          {},
          "shop",
          order.id,
          carrier,
          1,
          options,
        );
        assert.equal(issues, mode === "new" ? 1 : 0);
        assert.equal(result.voucher, mode === "new" ? "456" : "123");
        assert.equal(result.status, "Packing verification pending");
        assert.ok(!result.fulfillmentId);
        assert.equal(
          result.fulfillmentPlan[0].fulfillmentOrderLineItems[0].quantity,
          2,
        );
        assert.equal(previous.voucher, "123");
        if (mode === "new") assert.equal(previous.sourceOrderId, order.id);
        await assert.rejects(
          ctx.issue({}, "shop", order.id, carrier, 1, options),
          /Voucher changed/,
        );
        assert.equal(issues, mode === "new" ? 1 : 0);
      },
    );

test("label scan submits only the new fulfillment group and keeps changed quantities blocked",async()=>{
 const {currentGroups}=await import("../app/services/packing-station.js");
 const source=readFileSync("app/services/packing-fulfillment.server.js","utf8");
 const group=(id,status)=>({id,status,lineItems:{pageInfo:{},nodes:[{id:id+"item",remainingQuantity:1}]}});
 const order={fulfillments:[{status:"CANCELLED",trackingInfo:[{number:"123"}]}],fulfillmentOrders:{pageInfo:{},nodes:[group("old","CLOSED"),group("new","OPEN")]}};
 const row={status:"Packing verification pending",carrier:"Geniki",voucher:"456",fulfillmentPlan:[{fulfillmentOrderId:"new",fulfillmentOrderLineItems:[{id:"newitem",quantity:1}]}]};
 let sent;
 const ctx={currentGroups,db:{courierShipment:{updateMany:()=>({count:1})}},adminGraphql:async(a,b,{input})=>{sent=input;return {data:{fulfillmentCreate:{fulfillment:{id:"ok"}}}}}};
 runInNewContext(source.slice(source.indexOf("export const WAIT")).replaceAll("export ",""),ctx);
 await ctx.finishShipment({},row,order,["456"]);
 assert.deepEqual(sent.lineItemsByFulfillmentOrder,row.fulfillmentPlan);
 assert.deepEqual(sent.trackingInfo.numbers,["456"]);
 order.fulfillmentOrders.nodes[1].lineItems.nodes[0].remainingQuantity=2;
 await assert.rejects(ctx.finishShipment({},row,order,["456"]),/Order or voucher changed/);
});

test("Only a reopened parcel in the matching session can print without opening it",async()=>{
 const {acceptsPackedParcel,packedContents}=await import("../app/services/reopened-order.js");
 const lines=[{id:"v",quantity:1}];
 const pending={id:"session",orderId:order.id,carrier:"Geniki",state:"queued",voucherChoice:{...priorLabel(order,returned),mode:"new"}};
 const form=new URLSearchParams({intent:"complete",orderId:order.id,employee:"op",carrier:"Geniki",pieces:"1",weight:"1",cod:"auto",checks:"[]",alreadyPacked:"yes",packedSession:pending.id,packedContents:packedContents(lines)});
 for(const patch of [{voucherChoice:null},{id:"stale"},{state:"label"},{carrier:"Pickup"}]){
   assert.throws(()=>acceptsPackedParcel(form,{...pending,...patch},true),/session/);
 }
 assert.throws(()=>acceptsPackedParcel(form,pending,false),/session/);
 const source=readFileSync("app/services/packing-station.server.js","utf8");
 let audit,issued=0;
 const db={employee:{findFirst:()=>({name:"operator"})},packingStationPending:{findFirst:()=>pending,updateMany:()=>({count:1})},packingAudit:{create:({data})=>audit=data},packingHandoverLock:{findFirst:()=>null},$transaction:fn=>fn(db)};
 const ctx={db,URLSearchParams,priorLabel,matchesChoice,acceptsPackedParcel,packedContents,PICKUP:"Pickup",packingOrder:()=>order,shipmentFor:()=>returned,packingLines:()=>lines,batchPickupDate:()=>"2026-12-21",packingToday:()=>"2026-12-21",orderTag:async()=>{},issue:async()=>{issued++;return {}},readyToPrint:async()=>({printSession:pending.id})};
 runInNewContext(source.slice(source.indexOf("export async function packingAction")).replace("export ",""),ctx);
 const send=()=>ctx.packingAction({},"shop",form,{defer:true});
 lines[0].quantity=2;
 await assert.rejects(send(),/contents changed/);
 assert.equal(issued,0);
 lines[0].quantity=1;
 assert.equal((await send()).printSession,"session");
 assert.equal(issued,1);
 assert.equal(audit.details.alreadyPacked,true);
 assert.equal(audit.details.scanned,0);
 assert.equal(audit.details.wishesConfirmed,false);
});
