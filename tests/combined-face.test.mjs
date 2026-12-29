import test from "node:test";
import assert from "node:assert/strict";
import {combinedFace} from "../app/services/combined-face.js";
function source(width,height,rects){
 const data=new Uint8ClampedArray(width*height*4).fill(255);
 for(const [x,y,w,h] of rects)for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)data.fill(0,(j*width+i)*4,(j*width+i)*4+3);
 return {width,height,getContext:()=>({getImageData:(x,y,w,h)=>({data:data.slice(y*w*4,(y+h)*w*4)})})};
}
const label=source(479,284,[[8,13,460,259]]);
const qr=source(284,426,[[71,9,142,142],[60,156,163,20]]);
for(const d of [8,12])test("combined geometry at "+d+" dots/mm",()=>{
 const placements=[];
 const ctx={save(){},restore(){},translate(){},rotate(){},fillRect(){},drawImage(...a){placements.push(a.slice(5))}};
 assert.equal(combinedFace(label,qr,{width:100*d,height:170*d,getContext:()=>ctx},d),true);
 assert.equal(placements.length,3);
 const [a,b,c]=placements;
 assert.equal(b[0]-a[0]-a[2],2*d);
 assert.equal(b[2],26*d);
 assert.equal(b[2],b[3]);
 assert.ok(c[1]>b[1]+b[3]);
 for(const [x,y,w,h] of placements)assert.ok(x>=2*d&&x+w<=168*d&&y>=2*d&&y+h<=98*d);
});
test("reject unexpected geometry and blank documents",()=>{
 assert.equal(combinedFace(qr,label,{},8),false);
 assert.equal(combinedFace(label,source(284,426,[]),{},8),false);
});
