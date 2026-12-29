import {test} from "node:test";
import assert from "node:assert/strict";
import {fetchQR,sendPair} from "../app/services/packing-qr.js";
const ok=()=>new Response("%PDF-example",{headers:{"Content-Type":"application/pdf"}});
test("wait five seconds twice, retrieve only the document for this session",async()=>{
 const events=[];
 const pdf=await fetchQR("session",n=>events.push(n),async(url,init)=>{
   assert.equal(url,"/packing-document");
   assert.equal(init.body.get("sessionId"),"session");
   return events.at(-1)===3?ok():new Response("",{status:503});
 },ms=>events.push(ms));
 assert.deepEqual(events,[1,5000,2,5000,3]);
 assert.equal(atob(pdf),"%PDF-example");
});
test("session changes abort immediately",async()=>{
 let count=0;
 await assert.rejects(fetchQR("id",()=>count++,async()=>new Response(null,{status:409})));
 assert.equal(count,1);
});
test("three missing documents end in manual review",async()=>{
 let count=0;
 await assert.rejects(fetchQR("id",()=>count++,async()=>new Response("<html>login"),()=>{}));
 assert.equal(count,3);
});

test("printer queue waits for the courier job and never retries a write",async()=>{
 const log=[];
 await sendPair(async()=>{await Promise.resolve();log.push("label")},async()=>log.push("QR"));
 await assert.rejects(sendPair(async()=>{throw Error("offline")},async()=>log.push("unexpected")));
 await sendPair(async()=>log.push("reprint"),null);
 assert.deepEqual(log,["label","QR","reprint"]);
});
