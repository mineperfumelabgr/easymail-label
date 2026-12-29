import test from "node:test";
import assert from "node:assert/strict";
import {confirmPickup} from "../app/services/pickup-confirmation.js";
const status=displayFulfillmentStatus=>({displayFulfillmentStatus});
test("wait for Shopify updating pickup status",async()=>{
 const waits=[]; let reads=0;
 assert.equal(await confirmPickup(()=>status(++reads===4?"READY_FOR_PICKUP":"UNFULFILLED"),ms=>waits.push(ms)),true);
 assert.deepEqual(waits,[1000,2000,3000]);
});
test("keep review when Shopify never confirms",async()=>{
 let reads=0;
 assert.equal(await confirmPickup(()=>{reads++;return status("UNFULFILLED")},()=>{}),false);
 assert.equal(reads,5);
});
test("cancelled orders cannot complete, transient read errors are retried",async()=>{
 assert.equal(await confirmPickup(()=>({...status("FULFILLED"),cancelledAt:"now"})),false);
 let n=0;
 assert.equal(await confirmPickup(()=>{if(!n++)throw Error();return status("READY_FOR_PICKUP")},()=>{}),true);
});
test("pickup action confirms readiness when the order summary lags",async()=>{
 const group={status:"IN_PROGRESS",deliveryMethod:{methodType:"PICK_UP"},supportedActions:[{action:"MARK_AS_PICKED_UP"}]};
 const check=(nodes,hasNextPage=false)=>confirmPickup(()=>({...status("IN_PROGRESS"),fulfillmentOrders:{nodes,pageInfo:{hasNextPage}}}),()=>{});
 assert.equal(await check([group]),true);
 assert.equal(await check([]),false);
 assert.equal(await check([group],true),false);
 assert.equal(await check([group,{...group,status:"OPEN"}]),false);
 assert.equal(await check([group,{...group,deliveryMethod:{methodType:"SHIPPING"}}]),false);
 assert.equal(await check([{...group,supportedActions:[]}]),false);
});
