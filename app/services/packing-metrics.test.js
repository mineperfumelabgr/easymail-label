import {test} from "node:test";
import assert from "node:assert/strict";
import {metrics,summarize,pickupCode} from "./packing-metrics.js";
test("Order codes preserve digits and cannot inject printer syntax",()=>{
  assert.equal(pickupCode("gid://shopify/Order/123456789"),"P123456789");
  assert.throws(()=>pickupCode('123"'));
});
test("Separate skips, rework, pickup, pieces and legacy totals",()=>{
  const entry=(details,action="completed")=>({employeeId:"1",employeeName:"A",action,details});
  const [r]=summarize([entry({}),entry({units:2,pieces:3,activeMs:2000,scanErrors:1}),entry({rework:true,units:2}),entry({pickup:true,activeMs:4000}),entry({scanErrors:2},"skip")]);
  assert.deepEqual([r.orders,r.parcels,r.skips,r.multi,r.rework,r.pickup,r.ms/r.timed,r.errors],[4,6,1,1,1,1,3000,3]);
});
test("Bound tablet measurements",()=>{
 assert.deepEqual(metrics(new URLSearchParams("activeMs=-100&packedUnits=2&scanErrors=x")),{activeMs:0,units:2,scanErrors:0});
});
