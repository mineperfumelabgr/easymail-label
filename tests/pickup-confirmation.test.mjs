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
import {acceptedPickupReview,assertPickupAccepted} from "../app/services/pickup-confirmation.js";
test("preparation requires an explicit successful Shopify response",()=>{
 const response=userErrors=>({fulfillmentOrderLineItemsPreparedForPickup:{userErrors}});
 assert.doesNotThrow(()=>assertPickupAccepted(response([])));
 for(const value of [null,{},response(null),response([{message:"invalid"}])])
   assert.throws(()=>assertPickupAccepted(value));
});
test("recover legacy accepted pickup with restricted actions only for the matching verified session",async()=>{
 const pending={id:"s",orderId:"o",state:"review",message:"Shopify has not yet confirmed Ready for pickup."};
 const check={sessionId:"s",orderId:"o",details:{pickup:true}};
 const group={status:"IN_PROGRESS",deliveryMethod:{methodType:"PICK_UP"},supportedActions:[]};
 const read=(g=group)=>({...status("UNFULFILLED"),fulfillmentOrders:{nodes:[g],pageInfo:{hasNextPage:false}}});
 const recover=(p,c,g)=>confirmPickup(()=>read(g),()=>{},acceptedPickupReview(p,c));
 assert.equal(await recover(pending,check),true);
 assert.equal(await recover(pending,{...check,sessionId:"other"}),false);
 assert.equal(await recover(pending,{...check,orderId:"other"}),false);
 assert.equal(await recover(pending,null),false);
 assert.equal(await recover(pending,check,{...group,status:"OPEN"}),false);
 assert.equal(await recover(pending,check,{...group,deliveryMethod:{methodType:"SHIPPING"}}),false);
 const uncertain={...pending,message:"Timeout"};
 assert.equal(await recover(uncertain,check),false);
 assert.equal(await recover(uncertain,{...check,details:{pickup:true,pickupAccepted:true}}),true);
});
