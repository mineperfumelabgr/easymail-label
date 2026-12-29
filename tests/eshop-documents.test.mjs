import test from "node:test";
import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {goodsMovement} from "../app/services/eshop-documents.server.js";
const doc=await PDFDocument.create();doc.addPage();
const bytes=await doc.save();
const row={orderName:"#WB-123",id:987};
function run(rows,body=bytes,type="application/pdf"){
 return goodsMovement({orderName:row.orderName,resolveOrder:async()=>rows},async(url,init)=>{
   if(url.pathname.endsWith("/manager/"))return new Response("",{headers:{"set-cookie":"PHPSESSID=test; HttpOnly"}});
   assert.equal(init.headers.Cookie,"PHPSESSID=test");
   if(url.pathname.endsWith("login.php"))return new Response(null,{status:302});
   assert.equal(url.search,"?ord_id=987");
   return new Response(body,{headers:{"content-type":type}});
 },{ESHOP_SYSTEM:"a",ESHOP_USERNAME:"b",ESHOP_PASSWORD:"c"});
}
test("original bytes preserved",async()=>assert.deepEqual(await run([row]),Buffer.from(bytes)));
test("missing, wrong and duplicate matches blocked",async()=>{
 for(const rows of [[],[{...row,orderName:"#WB-1234"}],[row,row]])await assert.rejects(run(rows),/ambiguous_order/);
});
test("login page and corrupt PDF blocked",async()=>{
 await assert.rejects(run([row],"login","text/html"),/document_unavailable/);
 await assert.rejects(run([row],"broken"),/invalid_pdf/);
});
