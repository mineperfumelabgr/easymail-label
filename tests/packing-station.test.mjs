import test from "node:test";
import assert from "node:assert/strict";
import {scanCode,scanProduct,allVerified,verifyScans,scanLabel,giftSampleCount,remainingLines,nextPackingLine,scanGuidedProduct,packingChecklist,manualProduct,verifyPackingChecks,nextPickupDay,packingDelivery,readyPickupGroups,orderThumbnails,PICKUP} from "../app/services/packing-station.js";

const items=[
  {id:"50",codes:["00123"],quantity:2,variantTitle:"50ml",productType:"EAU DE PARFUM"},
  {id:"100",codes:["00456"],quantity:1,variantTitle:"100 ml",productType:"BODY COLLECTION"},
];
test("preserves leading zeroes and requires exact variant barcode",()=>{
  assert.equal(scanCode(" 00123\r\n"),"00123");
  assert.ok(scanProduct(items,{},"123").error);
  assert.equal(scanProduct(items,{},"00456").id,"100");
});
test("rejects incomplete, wrong or excessive quantities",()=>{
  assert.throws(()=>verifyScans(items,["00123"]),/all required/);
  assert.throws(()=>verifyScans(items,["00123","00123","00123"]),/already complete/);
  assert.throws(()=>verifyScans(items,["999"]),/Wrong product/);
  assert.equal(allVerified(items,verifyScans(items,["00123","00456","00123"])),true);
});
test("rejects ambiguous or absent barcode",()=>{
  assert.ok(scanProduct([...items,{id:"other",codes:["00123"],quantity:1}],{},"00123").error);
  assert.equal(allVerified([{id:"missing",codes:[],quantity:1}],{missing:1}),false);
});
test("requires every parcel label and rejects wrong or duplicate label",()=>{
  const expected=["001000","001001"];
  assert.ok(scanLabel(expected,[],"1000").error);
  const a=scanLabel(expected,[],"001000");
  assert.equal(a.complete,false);
  assert.ok(scanLabel(expected,a.verified,"001000").error);
  assert.equal(scanLabel(expected,a.verified,"001001").complete,true);
});
test("requires complimentary samples only for eligible perfume formats",()=>{
  assert.equal(giftSampleCount(items),2);
  assert.equal(giftSampleCount([items[1]]),0);
  assert.equal(giftSampleCount([{...items[0],variantTitle:"20ml"}]),0);
  assert.equal(giftSampleCount([{...items[0],productType:"EXTRAIT DE PARFUM",variantTitle:"100 ml"}]),2);
});
const line=(id,quantity,variantId="v1")=>({id,remainingQuantity:quantity,lineItem:{id,title:"Perfume",variantTitle:"50 ml",variant:{id:variantId,barcodes:{nodes:[{value:"00123"}]}}}});
const order=nodes=>({sourceName:"web",fulfillmentOrders:{pageInfo:{hasNextPage:false},nodes}});
const group=(nodes,extra={})=>({status:"OPEN",deliveryMethod:{methodType:"SHIPPING"},assignedLocation:{location:{id:"loc"}},lineItems:{pageInfo:{hasNextPage:false},nodes},...extra});
test("uses outstanding quantities and combines identical variants",()=>{
  const result=remainingLines(order([group([line("l1",1),line("l2",2),line("l3",0)])]));
  assert.equal(result.length,1);
  assert.equal(result[0].quantity,3);
  assert.deepEqual(result[0].codes,["00123"]);
});
test("rejects held, pickup and incomplete fulfillment groups",()=>{
  assert.throws(()=>remainingLines(order([group([line("l1",1)],{status:"ON_HOLD"})])),/Review fulfillment/);
  assert.throws(()=>remainingLines(order([group([line("l1",1)],{deliveryMethod:{methodType:"PICK_UP"}})])),/Review fulfillment/);
  assert.throws(()=>remainingLines(order([group([line("l1",1)],{lineItems:{pageInfo:{hasNextPage:true},nodes:[line("l1",1)]}})])),/Review fulfillment/);
});

test("guided scan accepts only the current variant and advances after the full quantity",()=>{
  assert.equal(nextPackingLine(items,{}).id,"50");
  assert.ok(scanGuidedProduct(items,{},"00456").error);
  const a=scanGuidedProduct(items,{},"00123");
  assert.equal(nextPackingLine(items,a.counts).id,"50");
  const b=scanGuidedProduct(items,a.counts,"00123");
  assert.equal(nextPackingLine(items,b.counts).id,"100");
  const c=scanGuidedProduct(items,b.counts,"00456");
  assert.equal(nextPackingLine(items,c.counts),null);
  assert.equal(allVerified(items,c.counts),true);
  assert.ok(scanGuidedProduct(items,c.counts,"00456").error);
});
test("guided scan preserves exact barcode and ambiguity checks",()=>{
  assert.ok(scanGuidedProduct(items,{},"123").error);
  assert.ok(scanGuidedProduct([...items,{id:"other",codes:["00123"],quantity:1}],{},"00123").error);
});
test("packing checklist requires wishes after products, notes and samples",()=>{
  const ready={productsComplete:true,noteConfirmed:true,samplesConfirmed:true,wishesConfirmed:true};
  assert.equal(packingChecklist({...ready,productsComplete:false}),"products");
  assert.equal(packingChecklist({...ready,noteConfirmed:false}),"notes");
  assert.equal(packingChecklist({...ready,samplesConfirmed:false}),"samples");
  assert.equal(packingChecklist({...ready,wishesConfirmed:false}),"wishes");
  assert.equal(packingChecklist(ready),"shipping");
});

test("manual check handles missing labels one item at a time",()=>{
  const lines=[{id:"old",title:"Old perfume",variantTitle:"20 ml",codes:[],quantity:2},...items];
  assert.ok(manualProduct(lines,{},"50","missing").error);
  assert.ok(manualProduct(lines,{},"old","invented").error);
  const a=manualProduct(lines,{},"old","missing");
  assert.equal(a.counts.old,1);
  assert.equal(nextPackingLine(lines,a.counts).id,"old");
  assert.throws(()=>verifyPackingChecks(lines,[{type:"manual",id:"old",reason:"missing"}]),/all required/);
  const checks=[{type:"manual",id:"old",reason:"missing"},{type:"manual",id:"old",reason:"last_pieces"},{type:"scan",code:"00123"},{type:"manual",id:"50",reason:"damaged"},{type:"scan",code:"00456"}];
  const result=verifyPackingChecks(lines,checks);
  assert.equal(result.units,5);assert.equal(result.scanned,2);assert.equal(result.manual.length,3);
  assert.equal(result.manual[0].title,"Old perfume");
  assert.throws(()=>verifyPackingChecks(lines,[...checks,{type:"manual",id:"old",reason:"missing"}]),/highlighted/);
});
test("server replay rejects forged checks, wrong order and quantities",()=>{
  assert.throws(()=>verifyPackingChecks(items,[{type:"scan",code:"00456"}]),/highlighted/);
  assert.throws(()=>verifyPackingChecks(items,[{type:"manual",id:"50",reason:"anything"}]),/valid reason/);
  assert.throws(()=>verifyPackingChecks(items,[{type:"manual",id:"100",reason:"missing"}]),/highlighted/);
  assert.throws(()=>verifyPackingChecks(items,[{type:"manual",id:"50",reason:"damaged",quantity:2}]),/all required/);
});
test("next pickup day crosses month and year boundaries",()=>{
  assert.equal(nextPickupDay("2026-12-31"),"2027-01-01");
  assert.equal(nextPickupDay("2028-02-28"),"2028-02-29");
});

test("pickup orders use a separate delivery flow and preserve product checks",()=>{
  const p={...order([group([line("l1",1)],{id:"fo1",deliveryMethod:{methodType:"PICK_UP"}})]),displayFulfillmentStatus:"UNFULFILLED"};
  assert.equal(packingDelivery(p),PICKUP);
  assert.deepEqual(readyPickupGroups(p),[{fulfillmentOrderId:"fo1"}]);
  const lines=remainingLines(p,{pickup:true});
  assert.equal(verifyPackingChecks(lines,[{type:"scan",code:"00123"}]).units,1);
  assert.throws(()=>remainingLines(p),/Review fulfillment/);
});
test("reject already prepared, mixed, partial and held pickup orders",()=>{
  const p={...order([group([line("l1",1)],{id:"fo1",deliveryMethod:{methodType:"PICK_UP"}})]),displayFulfillmentStatus:"UNFULFILLED"};
  assert.throws(()=>readyPickupGroups({...p,displayFulfillmentStatus:"READY_FOR_PICKUP"}),/already ready/);
  const mixed={...p,fulfillmentOrders:{...p.fulfillmentOrders,nodes:[...p.fulfillmentOrders.nodes,group([line("l2",1)])]}};
  assert.equal(packingDelivery(mixed),null);
  assert.throws(()=>readyPickupGroups(mixed),/mixed/);
  assert.throws(()=>readyPickupGroups({...p,displayFulfillmentStatus:"PARTIALLY_FULFILLED"}),/partial/);
  const held={...p,fulfillmentOrders:{...p.fulfillmentOrders,nodes:[{...p.fulfillmentOrders.nodes[0],status:"ON_HOLD"}]}};
  assert.throws(()=>readyPickupGroups(held),/Review fulfillment/);
});
test("thumbnails show up to four order lines and a more indicator",()=>{
  const nodes=Array.from({length:5},(_,i)=>({title:"Perfume "+i,variantTitle:"20ml",quantity:1,image:{url:"https://cdn.example/"+i}}));
  assert.equal(orderThumbnails({lineItems:{nodes}}).items.length,4);
  assert.equal(orderThumbnails({lineItems:{nodes}}).more,true);
  assert.equal(orderThumbnails({lineItems:{nodes:nodes.slice(0,4)}}).more,false);
  assert.equal(orderThumbnails({lineItems:{nodes:nodes.slice(0,4),pageInfo:{hasNextPage:true}}}).more,true);
});

test("reopened shipment packs only the open group even when the closed copy still has a positive balance",()=>{
  const past=group([line("previous",1)],{status:"CLOSED"});
  const cancelled=group([line("cancelled",1)],{status:"CANCELLED"});
  const active=group([line("current",1)]);
  const result=remainingLines(order([past,cancelled,active]));
  assert.equal(result.length,1);
  assert.equal(result[0].quantity,1);
  assert.throws(()=>remainingLines(order([past,cancelled])),/Review fulfillment/);
  assert.throws(()=>remainingLines(order([past,active,group([line("held",1)],{status:"ON_HOLD"})])),/Review fulfillment/);
});
