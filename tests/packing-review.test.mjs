import test from "node:test";
import assert from "node:assert/strict";
import {moveReview,reviewOwner,canPark} from "../app/services/packing-review.js";

function fixture(state="review"){
 const row={shop:"store",employeeId:"packer",id:"s",orderId:"o",position:0,state,
   labels:["a","b"],verified:["a"],message:"Shopify has not yet confirmed Ready for pickup.",updatedAt:new Date()};
 const rows=[row];
 const audit={id:"check",details:{early:true,packed:true,samples:2,giftNames:["One","Two"]}};
 const find=where=>rows.find(r=>Object.entries(where).every(([k,v])=>r[k]===v));
 const tx={packingStationPending:{
   findFirst:async({where})=>find(where),
   updateMany:async({where,data})=>{const found=find(where);if(!found)return {count:0};Object.assign(found,data);return {count:1}}
 },packingAudit:{findFirst:async()=>state==="label"?audit:null,update:async({data})=>Object.assign(audit,data)}};
 const move=(resume=false,employee="packer",id="s")=>moveReview(tx,"store",employee,id,resume,
   {qr:"sent",wishes:true,flyer:true,samples:2,giftNames:["One","Two"]});
 return {rows,row,audit,move};
}
test("pickup review retains its session, recovery message and reservation",async()=>{
 const {row,move,rows}=fixture();
 const original={...row};
 await move();
 assert.equal(row.employeeId,reviewOwner("packer"));
 assert.equal(rows.length,1);
 await assert.rejects(move(true,"other"));
 await assert.rejects(move(false));
 await move(true);
 assert.deepEqual(row,original);
 await assert.rejects(move(true));
});
test("courier preserves verified labels and checklist, next order stays active",async()=>{
 const {row,rows,move,audit}=fixture("label");
 rows.push({...row,id:"next",position:1,state:"queued"});
 await move();
 assert.equal(rows.find(r=>r.employeeId==="packer").id,"next");
 await assert.rejects(move(true));
 rows.pop();
 await move(true);
 assert.deepEqual(row.verified,["a"]);
 assert.deepEqual(row.labels,["a","b"]);
 assert.equal(audit.details.reviewProgress.qr,"sent");
 assert.equal(audit.details.reviewProgress.wishes,true);
 assert.deepEqual(audit.details.giftNames,["One","Two"]);
});
test("cannot move stale sessions, ordinary queued rows, active issuing or rework",async()=>{
 await assert.rejects(fixture().move(false,"packer","obsolete"));
 for(const state of ["queued","issuing","rework"])await assert.rejects(fixture(state).move());
 assert.equal(canPark({state:"label",message:"ADMIN_REWORK"}),false);
 assert.equal(canPark({state:"issuing",updatedAt:new Date(1)},120001),true);
});
