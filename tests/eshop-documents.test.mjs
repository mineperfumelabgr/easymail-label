import test from "node:test";
import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {goodsMovement} from "../app/services/eshop-documents.server.js";
const doc=await PDFDocument.create();doc.addPage();
const bytes=await doc.save();

function run(orderName,body=bytes,type="application/pdf"){
 return goodsMovement({orderName},async(url,init)=>{
   if(url.pathname.endsWith("/manager/"))return new Response("",{headers:{"set-cookie":"PHPSESSID=test; HttpOnly"}});
   assert.equal(init.headers.Cookie,"PHPSESSID=test");
   if(url.pathname.endsWith("login.php"))return new Response(null,{status:302});
   assert.equal(url.href,"https://mineperfumelab.eshopservices.gr/manager/goods_movement_label.php?ord_id="+orderName.split("-")[1]);
   return new Response(body,{headers:{"content-type":type}});
 },{ESHOP_SYSTEM:"a",ESHOP_USERNAME:"b",ESHOP_PASSWORD:"c"});
}
test("WB numbers resolve to the original PDF with or without #",async()=>{
 for(const name of ["WB-3392","#WB-3392","#WB-5644"])assert.deepEqual(await run(name),Buffer.from(bytes));
});
test("reject malformed or non-web references before authentication",async()=>{
 for(const name of ["3392","POS-3392","WB-0","#WB-3392-A","WB-3392&x=1",null])await assert.rejects(run(name),/invalid_order_name/);
});
test("login page and corrupt PDF blocked",async()=>{
 await assert.rejects(run("#WB-3392","login","text/html"),/document_unavailable/);
 await assert.rejects(run("#WB-3392","broken"),/invalid_pdf/);
});
