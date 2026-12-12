import test from "node:test";
import assert from "node:assert/strict";
import {scanCode,scanProduct,allVerified,verifyScans,scanLabel,giftSampleCount,remainingLines,nextPackingLine,scanGuidedProduct,packingChecklist} from "../app/services/packing-station.js";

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
