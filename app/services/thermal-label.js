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
function sameRow(pixels,stride,a,b,left,right){
  for(let x=left;x<=right;x++)if(pixels[a*stride+x]!==pixels[b*stride+x])return false;
  return true;
}
function inkAt(pixels,stride,x,y){return !(pixels[y*stride+(x>>3)]&(128>>(x&7)));}
function bandBars(pixels,stride,top,bottom,left,right){
  const parts=[];let y=top;let bytes=0;
  while(y<bottom){
    let end=y+1;while(end<bottom&&sameRow(pixels,stride,y,end,left,right))end++;
    let x=left*8,stop=(right+1)*8;
    while(x<stop){
      if(!inkAt(pixels,stride,x,y)){x++;continue;}
      let r=x+1;while(r<stop&&inkAt(pixels,stride,r,y))r++;
      const part=ascii("BAR "+x+","+y+","+(r-x)+","+(end-y)+"\r\n");
      parts.push(part);bytes+=part.length;x=r;
    }y=end;
  }
  return {parts,bytes};
}
export function labelCommands({rgba,width,height,dpi,paper=PAPER,flip=false}){
  if(!DPI_OPTIONS.includes(dpi)||width!==dotsFor(paper.widthMm,dpi)||height!==dotsFor(paper.heightMm,dpi))throw new Error("Raster does not match configured paper/DPI.");
  const {pixels,stride,ink}=monochrome(rgba,width,height);
  if(!ink)throw new Error("PDF rendered a blank label; no print was sent.");
  const parts=[ascii("SIZE "+paper.widthMm+" mm,"+paper.heightMm+" mm\r\nDIRECTION "+(flip?0:1)+",0\r\nREFERENCE 0,0\r\nCLS\r\n")];
  // Crop each strip to its nonwhite width and height. For repeated identical
  // scanlines (barcodes, rules), losslessly encode black runs as BAR rectangles
  // only if that is smaller than the equivalent bitmap.
  for(let y=0;y<height;y+=64){
    let left=stride,right=-1,top=height,bottom=-1;
    for(let row=y;row<Math.min(y+64,height);row++){
      for(let x=0;x<stride;x++)if(pixels[row*stride+x]!==255){
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,row);bottom=Math.max(bottom,row);
      }
    }
    if(right<left)continue;
    bottom++;
    const bytesWide=right-left+1,rows=bottom-top;
    const header=ascii("BITMAP "+(left*8)+","+top+","+bytesWide+","+rows+",0,");
    const payload=new Uint8Array(bytesWide*rows);
    for(let row=top;row<bottom;row++)payload.set(pixels.subarray(row*stride+left,row*stride+right+1),(row-top)*bytesWide);
    const bars=bandBars(pixels,stride,top,bottom,left,right);
    if(bars.bytes<header.length+payload.length+2)parts.push(...bars.parts);
    else parts.push(header,payload,ascii("\r\n"));
  }
  parts.push(ascii("PRINT 1,1\r\n"));
  return joinBytes(parts);
}
