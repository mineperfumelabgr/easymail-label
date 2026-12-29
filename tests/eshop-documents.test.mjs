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
const read=(rows,header="<th>#</th><th>ID</th><th>Μέσω</th><th>PDF</th>")=>managerRows("WB-5637",async()=>new Response("<table><tr>"+header+"</tr>"+rows+"</table>",{headers:{"Content-Type":"text/html"}}));
const row=(source,id,action="")=>"<tr><td>1</td><td>"+id+"</td><td>"+source+"</td><td>"+action+"</td></tr>";
const source="MinePerfumeLab<br><small>#5637</small>";
const expected=[{reference:"WB-5637",id:3397}];
test("Shopify WB maps via Μέσω to independent ID even without href",async()=>{
 assert.deepEqual(await read(row(source,3397)+row("MinePerfumeLab #5621",3392)),expected);
 assert.deepEqual(await read(row(source,3397,anchor(3397))),expected);
});
test("reject unrelated store, notes and numeric prefix",async()=>{
 for(const value of ["MinePerfumeLab #56370","Other #5637","MinePerfumeLab #5621"])assert.deepEqual(await read(row(value,3392,source)),[]);
});
test("conflicting link or absent ID blocked",async()=>{
 await assert.rejects(read(row(source,3397,anchor(3392))));
 await assert.rejects(read(row(source,"")));
});
test("reordered columns and uppercase heading",async()=>{
 assert.deepEqual(await read("<tr><td>"+source+"</td><td>3397</td></tr>","<th>ΜΕΣΩ</th><th>ID</th>"),expected);
});

test("20-column manager with implicit header and cell endings",async()=>{
 const line=(tag,values)=>"<tr>"+Array.from({length:20},(_,i)=>"<"+tag+" class=x>"+(values[i]??"")).join("");
 const html="<table>"+line("th",{1:"ID",6:"Μέσω"})+
   line("td",{1:3398,6:"MinePerfumeLab<br>#5635",18:anchor(3398)})+"</td></tr>"+
   line("td",{1:3397,6:"MinePerfumeLab #5637",18:anchor(3397)})+"</table>";
 const rows=await managerRows("WB-5635",async()=>new Response(html,{headers:{"Content-Type":"text/html"}}));
 assert.deepEqual(rows,[{reference:"WB-5635",id:3398}]);
});
test("implicit endings cannot borrow an ID or link from the next row",async()=>{
 const header="<th>#<th>ID<th>Μέσω<th>PDF";
 await assert.rejects(read("<tr><td>1<td><td>"+source+"<td><tr><td>2<td>3392<td>Other<td>"+anchor(3392),header),/invalid_document_id/);
 await assert.rejects(read("<tr><td>1<td>3397<td>"+source+"<td>"+anchor(3392),header),/ambiguous_mapping/);
});
