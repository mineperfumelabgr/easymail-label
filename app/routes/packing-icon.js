import {deflateSync} from "node:zlib";
function crc32(buf){let c=0xffffffff;for(const b of buf){c^=b;for(let i=0;i<8;i++)c=(c>>>1)^((c&1)?0xedb88320:0);}return(c^0xffffffff)>>>0;}
function chunk(type,payload){const name=Buffer.from(type);const length=Buffer.alloc(4);length.writeUInt32BE(payload.length);const crc=Buffer.alloc(4);crc.writeUInt32BE(crc32(Buffer.concat([name,payload])));return Buffer.concat([length,name,payload,crc]);}
function distance(x,y,x1,y1,x2,y2){const dx=x2-x1,dy=y2-y1;const t=Math.max(0,Math.min(1,((x-x1)*dx+(y-y1)*dy)/(dx*dx+dy*dy)));return Math.hypot(x-x1-t*dx,y-y1-t*dy);}
export function loader({request}){
 const size=new URL(request.url).searchParams.get("size")==="192"?192:512;
 const raw=Buffer.alloc(size*(size*3+1));
 const segments=[[.25,.68,.25,.32],[.25,.32,.5,.56],[.5,.56,.75,.32],[.75,.32,.75,.68]];
 for(let y=0;y<size;y++)for(let x=0;x<size;x++){
  const fg=segments.some(s=>distance(x/size,y/size,...s)<.032);
  const at=y*(size*3+1)+1+x*3;raw[at]=fg?255:23;raw[at+1]=fg?255:37;raw[at+2]=fg?255:54;
 }
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(size,0);ihdr.writeUInt32BE(size,4);ihdr[8]=8;ihdr[9]=2;
 const bytes=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk("IHDR",ihdr),chunk("IDAT",deflateSync(raw)),chunk("IEND",Buffer.alloc(0))]);
 return new Response(bytes,{headers:{"Content-Type":"image/png","Cache-Control":"public,max-age=86400"}});
}
