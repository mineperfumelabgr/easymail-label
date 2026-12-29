import test from "node:test";
import assert from "node:assert/strict";
import {PDFDocument} from "pdf-lib";
import {goodsMovement} from "../app/services/eshop-documents.server.js";
const doc=await PDFDocument.create();doc.addPage();
const bytes=await doc.save();

function run(orderName,body=bytes,type="application/pdf",resolveRows=async reference=>[{reference,id:987}]){
 return goodsMovement({orderName,resolveRows},async(url,init)=>{
   if(url.pathname.endsWith("/manager/"))return new Response("",{headers:{"set-cookie":"PHPSESSID=test; HttpOnly"}});
   assert.equal(init.headers.Cookie,"PHPSESSID=test");
   if(url.pathname.endsWith("login.php"))return new Response(null,{status:302});
   assert.equal(url.href,"https://mineperfumelab.eshopservices.gr/manager/goods_movement_label.php?ord_id=987");
   return new Response(body,{headers:{"content-type":type}});
 },{ESHOP_SYSTEM:"a",ESHOP_USERNAME:"b",ESHOP_PASSWORD:"c"});
}
test("Independent manager IDs resolve to the original PDF with or without #",async()=>{
 for(const name of ["WB-3392","#WB-3392","#WB-5644"])assert.deepEqual(await run(name),Buffer.from(bytes));
});
test("reject malformed or non-web references before authentication",async()=>{
 for(const name of ["3392","POS-3392","WB-0","#WB-3392-A","WB-3392&x=1",null])await assert.rejects(run(name),/invalid_order_name/);
});
test("login page and corrupt PDF blocked",async()=>{
 await assert.rejects(run("#WB-3392","login","text/html"),/document_unavailable/);
 await assert.rejects(run("#WB-3392","broken"),/invalid_pdf/);
});

test("no fallback to Shopify digits or ambiguous rows",async()=>{
 await assert.rejects(goodsMovement({orderName:"#WB-123"}),/mapping_unavailable/);
 const row={reference:"WB-123",id:987};
 for(const rows of [[],[row,row],[{...row,reference:"WB-1234"}],[{...row,id:-1}]]){
   await assert.rejects(run("#WB-123",bytes,"application/pdf",async()=>rows),/ambiguous_mapping/);
 }
});
import {managerRows} from "../app/services/eshop-documents.server.js";
const anchor=id=>'<a href="goods_movement_label.php?ord_id='+id+'">PDF</a>';
const read=(html,heading="Μέσω")=>managerRows("WB-123",async()=>new Response("<table><tr><th>"+heading+"</th><th>PDF</th></tr>"+html+"</table>",{headers:{"Content-Type":"text/html"}}));
test("manager lookup only accepts the corresponding row",async()=>{
 const html='<tr><td>WB-1234</td><td>'+anchor(111)+'</td></tr><tr><td>#WB-123</td><td>'+anchor(987)+'</td></tr>';
 assert.deepEqual(await read(html),[{reference:"WB-123",id:987}]);
 assert.deepEqual(await read("<script>"+html+"</script>"),[]);
});
test("reject links from adjacent rows and conflicting IDs",async()=>{
 await assert.rejects(read("<tr><td>WB-123</td><td></td></tr><tr><td>Other</td><td>"+anchor(111)+"</td></tr>"));
 await assert.rejects(read("<tr><td>WB-123</td><td>"+anchor(111)+anchor(222)+"</td></tr>"));
});
test("only Μέσω qualifies, even when a note contains the desired order",async()=>{
 const row="<tr><td>WB-444</td><td>WB-123 "+anchor(111)+"</td></tr>";
 assert.deepEqual(await read(row),[]);
 assert.deepEqual(await read(row.replace("444","123"),"Notes"),[]);
});
test("column moves, Greek accents and Shopify prefix",async()=>{
 const row="<tr><td>"+anchor(888)+"</td><td>Shopify <b>#WB-123</b></td></tr>";
 const result=await managerRows("WB-123",async()=>new Response("<table><tr><th>PDF</th><th>ΜΕΣΩ</th></tr>"+row+"</table>",{headers:{"Content-Type":"text/html"}}));
 assert.deepEqual(result,[{reference:"WB-123",id:888}]);
});
