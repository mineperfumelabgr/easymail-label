import test from "node:test";
import assert from "node:assert/strict";
import {PRODUCT_PAPER,productFit} from "../app/services/product-labels.js";
import {PAPER,dotsFor,labelCommands} from "../app/services/thermal-label.js";
for (const dpi of [203,300]) {
 const dots=mm=>dotsFor(mm,dpi);
 test("Box labels are centred without enlargement at "+dpi,()=>{
  for (const [w,h] of [[86.8,207.8],[89.8,211.3],[90,210],[88.8,209.6]]){
   const fit=productFit(w*72/25.4,h*72/25.4,dots(90),dots(210),dots(1),dpi);
   assert.ok(fit.scale<=dots(1)*25.4/72);
   assert.ok(fit.dx>=dots(1)&&fit.dy>=dots(1));
   assert.ok(Math.abs(2*fit.dx+w*72/25.4*fit.scale-dots(90))<=1.001);
  }
  assert.throws(()=>productFit(595,842,dots(90),dots(210),dots(1),dpi));
 });
 test("Switch from box roll to courier roll without changing gap at "+dpi,()=>{
  for(const paper of [PRODUCT_PAPER,PAPER]){
   const width=dots(paper.widthMm),height=dots(paper.heightMm);
   const rgba=new Uint8ClampedArray(width*height*4).fill(255);
   rgba.fill(0,0,3);
   const job=labelCommands({width,height,dpi,rgba,paper});
   const text=new TextDecoder().decode(job);
   assert.ok(text.startsWith(paper===PRODUCT_PAPER?"SIZE 90 mm,210 mm":"SIZE 100 mm,170 mm"));
   assert.ok(text.endsWith("PRINT 1,1\r\n"));
   assert.doesNotMatch(text,/GAP/);
  }
 });
}
