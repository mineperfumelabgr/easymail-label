import {test} from "node:test";
import assert from "node:assert/strict";
import {fetchQR} from "../app/services/packing-qr.js";
const response=()=>new Response("%PDF-fixture",{headers:{"Content-Type":"application/pdf"}});
test("fetch courier PDF independently without submitting a print request",async()=>{
 const calls=[];
 await fetchQR("session",()=>{},async(url,init)=>{calls.push([url,init.body.get("kind"),init.body.get("sessionId")]);return response()},undefined,{kind:"voucher"});
 assert.deepEqual(calls,[["/packing-document","voucher","session"]]);
});
test("stale session cannot continue polling",async()=>{
 const c=new AbortController();
 let count=0;
 await assert.rejects(fetchQR("old",()=>count++,async()=>new Response("",{status:503}),async()=>c.abort(),{signal:c.signal,attempts:18}));
 assert.equal(count,1);
});
test("QR can become ready after the first three attempts",async()=>{
 let count=0;
 const value=await fetchQR("session",()=>count++,async()=>count===6?response():new Response("",{status:503}),async()=>{},{attempts:18});
 assert.equal(count,6);
 assert.equal(atob(value),"%PDF-fixture");
});
