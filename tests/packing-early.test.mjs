import {test} from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync("app/services/packing-station.server.js","utf8");
const ready=source.slice(source.indexOf("async function readyToPrint"),source.indexOf("export async function packingQueue"));
function simulate({status="pending",strict=true,early=true}={}){
 const calls=[];
 const db={packingAudit:{findFirst:async()=>({details:{early}})},packingStationPending:{updateMany:async()=>{calls.push("label-state");return {count:1}}}};
 const confirm=async(a,b,c,verify)=>{
   if(verify&&!strict)throw Error("missing tracking");
   return {row:{id:"shipment",environment:"live"},labels:["v"],order:!verify&&status==="pending"?{}:undefined};
 };
 const run=new Function("db","confirmedShipment","finishShipment","labelPdf",ready+";return readyToPrint")(db,confirm,async()=>calls.push("fulfill"),async()=>calls.push("pdf"));
 return {calls,result:run({},"shop",{id:"s"})};
}
test("early fulfillment waits for tracking and does not print",async()=>{
 const {calls,result}=simulate();
 assert.deepEqual(await result,{prepared:true});
 assert.deepEqual(calls,["fulfill","label-state"]);
});
test("recovery after confirmed fulfillment does not submit again",async()=>{
 const {calls,result}=simulate({status:"fulfilled"});
 await result;
 assert.deepEqual(calls,["label-state"]);
});
test("tracking mismatch blocks the print stage",async()=>{
 const {calls,result}=simulate({strict:false});
 await assert.rejects(result,/missing tracking/);
 assert.deepEqual(calls,["fulfill"]);
});
test("classic flow still returns the voucher without early fulfillment",async()=>{
 const {calls,result}=simulate({early:false});
 await result;
 assert.deepEqual(calls,["label-state","pdf"]);
});
