import {lzo1xCompress,lzo1xDecompress} from "./lzo1x-vendor.js";
// Rendering/encoding helpers, independent of browser and Bluetooth APIs.
// TSPL BITMAP: 0 = ink, 1 = white, MSB first. Width is in bytes.
const ascii = value => new TextEncoder().encode(value);
export const PAPER = Object.freeze({widthMm:100,heightMm:170});
export const DPI_OPTIONS = [203,300];
export function dotsFor(mm,dpi){
  // Thermal heads typically use integral 8 / 12 dots per mm at 203 / 300 DPI.
  if(!DPI_OPTIONS.includes(dpi)||!Number.isFinite(mm)||mm<=0)throw new Error("Invalid printer dimensions.");
  return Math.round(mm*(dpi===203?8:12));
}
export function fitLabel(pageWidth,pageHeight,destWidth,destHeight,margin=0){
  if([pageWidth,pageHeight,destWidth,destHeight].some(n=>!Number.isFinite(n)||n<=0))throw new Error("Invalid PDF/label dimensions.");
  const w=destWidth-2*margin,h=destHeight-2*margin;
  if(w<=0||h<=0)throw new Error("Label margins are too large.");
  const normal=Math.min(w/pageWidth,h/pageHeight),turned=Math.min(w/pageHeight,h/pageWidth);
  const rotate=turned>normal*1.01?90:0;
  const scale=rotate?turned:normal;
  return {rotate,scale,dx:Math.round((destWidth-(rotate?pageHeight:pageWidth)*scale)/2),dy:Math.round((destHeight-(rotate?pageWidth:pageHeight)*scale)/2)};
}
export function monochrome(rgba,width,height){
  if(rgba.length!==width*height*4)throw new Error("Invalid raster length.");
  const stride=Math.ceil(width/8);
  const pixels=new Uint8Array(stride*height);pixels.fill(255);
  let ink=0;
  for(let y=0;y<height;y++)for(let x=0;x<width;x++){
    const i=(y*width+x)*4;
    // White background, no dithering (protect barcode edges).
    const luma=(rgba[i]*299+rgba[i+1]*587+rgba[i+2]*114)/1000;
    if((luma*rgba[i+3]+255*(255-rgba[i+3]))/255<150){
      pixels[y*stride+(x>>3)]&=~(128>>(x&7));ink++;
    }
  }
  return {pixels,stride,ink};
}
export function joinBytes(parts){
  const out=new Uint8Array(parts.reduce((n,p)=>n+p.length,0));let pos=0;
  for(const p of parts){out.set(p,pos);pos+=p.length;}
  return out;
}
function inkAt(pixels,stride,x,y){return !(pixels[y*stride+(x>>3)]&(128>>(x&7)));}
function bandBars(pixels,stride,top,bottom,left,right,budget){
  // Merge identical horizontal runs vertically even when other parts of the
  // scanline change. Stop as soon as native commands cost more than a bitmap.
  let active=new Map(),parts=[],bytes=0;
  function finish(r){
    const part=ascii("BAR "+r.x+","+r.y+","+r.w+","+r.h+"\r\n");
    parts.push(part);bytes+=part.length;
  }
  for(let y=top;y<bottom;y++){
    const next=new Map();let x=left*8,stop=(right+1)*8;
    while(x<stop){
      if(!inkAt(pixels,stride,x,y)){x++;continue;}
      let r=x+1;while(r<stop&&inkAt(pixels,stride,r,y))r++;
      const key=x*65536+(r-x);
      const old=active.get(key);
      if(old){old.h++;active.delete(key);next.set(key,old);}
      else next.set(key,{x,y,w:r-x,h:1});
      x=r;
    }
    for(const r of active.values())finish(r);
    if(bytes>=budget)return null;
    active=next;
  }
  for(const r of active.values())finish(r);
  return bytes<budget?{parts,bytes}:null;
}
function region(pixels,stride,top,bottom,left,right){
  let x0=right+1,x1=-1,y0=bottom,y1=-1;
  for(let y=top;y<bottom;y++)for(let x=left;x<=right;x++)if(pixels[y*stride+x]!==255){
    x0=Math.min(x0,x);x1=Math.max(x1,x);y0=Math.min(y0,y);y1=Math.max(y1,y);
  }
  if(x1<x0)return {parts:[],bytes:0};
  const w=x1-x0+1,h=y1-y0+1;
  const header=ascii("BITMAP "+(x0*8)+","+y0+","+w+","+h+",0,");
  const size=header.length+w*h+2;
  const bars=bandBars(pixels,stride,y0,y1+1,x0,x1,size);
  if(bars)return bars;
  const payload=new Uint8Array(w*h);
  for(let y=y0;y<=y1;y++)payload.set(pixels.subarray(y*stride+x0,y*stride+x1+1),(y-y0)*w);
  return {parts:[header,payload,ascii("\r\n")],bytes:size};
}
function strip(pixels,stride,top,bottom){
  // Keep the cheaper of a whole strip and disjoint, byte-aligned columns.
  let best=region(pixels,stride,top,bottom,0,stride-1);
  if(best.bytes===0)return best;
  for(const step of [16,32,64]){
    const split={parts:[],bytes:0};
    for(let left=0;left<stride;left+=step){
      const r=region(pixels,stride,top,bottom,left,Math.min(stride-1,left+step-1));
      split.parts.push(...r.parts);split.bytes+=r.bytes;
      if(split.bytes>=best.bytes)break;
    }
    if(split.bytes<best.bytes)best=split;
  }
  return best;
}
export const COMPRESSIONS=["raw","lzo-le","lzo-ascii","lzo-chunks"];
function u32le(n){const b=new Uint8Array(4);new DataView(b.buffer).setUint32(0,n,true);return b;}
function checkedLzo(raw){
  const packed=lzo1xCompress(raw);
  const decoded=lzo1xDecompress(packed,raw.length);
  if(!decoded.every((v,i)=>v===raw[i]))throw new Error("LZO compression verification failed; nothing sent.");
  return packed;
}
export function compressedBitmap(x,y,w,h,raw,mode){
  if(raw.length!==w*h)throw new Error("Invalid bitmap length.");
  if(mode==="lzo-chunks"){
    const parts=[ascii("BITMAP "+x+","+y+","+w+","+h+",4,")];
    for(let i=0;i<raw.length;i+=4096){const b=checkedLzo(raw.subarray(i,i+4096));parts.push(u32le(b.length),b);}
    parts.push(u32le(0),ascii("\r\n"));return joinBytes(parts);
  }
  if(mode!=="lzo-le"&&mode!=="lzo-ascii")throw new Error("Invalid LZO mode.");
  const b=checkedLzo(raw);
  return joinBytes([ascii("BITMAP "+x+","+y+","+w+","+h+",3,"),mode==="lzo-le"?u32le(b.length):ascii(b.length+","),b,ascii("\r\n")]);
}
export function compressionTestCommands(mode){
  if(mode==="raw"||!COMPRESSIONS.includes(mode))throw new Error("Select an experimental LZO encoding.");
  const w=32,h=128,raw=new Uint8Array(w*h).fill(255);
  // A black frame, then three filled bars with white gaps. A text-only
  // result is not proof the compressed bitmap worked.
  for(let y=0;y<h;y++)for(let x=0;x<w;x++){
    if(y<4||y>=h-4||x===0||x===w-1||(y>=20&&y<108&&((x>=3&&x<8)||(x>=12&&x<20)||(x>=25&&x<29))))raw[y*w+x]=0;
  }
  return joinBytes([ascii("SIZE 100 mm,170 mm\r\nDIRECTION 1,0\r\nREFERENCE 0,0\r\nCLS\r\nTEXT 120,80,\"3\",0,1,1,\"LZO TEST - 3 BARS\"\r\n"),compressedBitmap(120,140,w,h,raw,mode),ascii("PRINT 1,1\r\n")]);
}
export function labelCommands({rgba,width,height,dpi,paper=PAPER,flip=false,compression="raw"}){
  if(!DPI_OPTIONS.includes(dpi)||width!==dotsFor(paper.widthMm,dpi)||height!==dotsFor(paper.heightMm,dpi))throw new Error("Raster does not match configured paper/DPI.");
  const {pixels,stride,ink}=monochrome(rgba,width,height);
  if(!ink)throw new Error("PDF rendered a blank label; no print was sent.");
  const parts=[ascii("SIZE "+paper.widthMm+" mm,"+paper.heightMm+" mm\r\nDIRECTION "+(flip?0:1)+",0\r\nREFERENCE 0,0\r\nCLS\r\n")];
  if(compression!=="raw"){
    if(!COMPRESSIONS.includes(compression))throw new Error("Unknown compression mode.");
    // Use bounded, byte-aligned non-overlapping strips so firmware does not
    // need to decompress the entire 306 KB page into one working buffer.
    for(let top=0;top<height;top+=128){
      const bottom=Math.min(height,top+128);
      let left=stride,right=-1,y0=bottom,y1=-1;
      for(let y=top;y<bottom;y++)for(let x=0;x<stride;x++)if(pixels[y*stride+x]!==255){left=Math.min(left,x);right=Math.max(right,x);y0=Math.min(y0,y);y1=Math.max(y1,y);}
      if(right<left)continue;
      const w=right-left+1,h=y1-y0+1;
      const raw=new Uint8Array(w*h);
      for(let y=y0;y<=y1;y++)raw.set(pixels.subarray(y*stride+left,y*stride+right+1),(y-y0)*w);
      parts.push(compressedBitmap(left*8,y0,w,h,raw,compression));
    }
    parts.push(ascii("PRINT 1,1\r\n"));
    return joinBytes(parts);
  }
  // Try both fine strips and larger vertical regions. All regions are
  // non-overlapping, and every encoded dot matches the original raster.
  for(let y=0;y<height;y+=256){
    const end=Math.min(height,y+256);
    let best=strip(pixels,stride,y,end);
    for(const step of [64,128]){
      const candidate={parts:[],bytes:0};
      for(let top=y;top<end;top+=step){
        const r=strip(pixels,stride,top,Math.min(end,top+step));
        candidate.parts.push(...r.parts);candidate.bytes+=r.bytes;
        if(candidate.bytes>=best.bytes)break;
      }
      if(candidate.bytes<best.bytes)best=candidate;
    }
    parts.push(...best.parts);
  }
  parts.push(ascii("PRINT 1,1\r\n"));
  return joinBytes(parts);
}


