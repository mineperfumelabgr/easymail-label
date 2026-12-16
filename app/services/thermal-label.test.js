import test from "node:test";
import assert from "node:assert/strict";
import {PAPER,dotsFor,fitLabel,monochrome,labelCommands} from "./thermal-label.js";
test("203 and 300 DPI paper dimensions",()=>{assert.equal(dotsFor(100,203),800);assert.equal(dotsFor(170,300),2040);});
test("landscape PDF rotates and fits without clipping",()=>{const f=fitLabel(170,100,1200,2040,24);assert.equal(f.rotate,90);assert.ok(f.dx>=24&&f.dy>=24);assert.ok(f.dx+100*f.scale<=1176.01&&f.dy+170*f.scale<=2016.01);});
test("portrait stays upright and centered",()=>{const f=fitLabel(100,170,1200,2040,24);assert.equal(f.rotate,0);assert.ok(f.dx>=24&&f.dy>=24);});
test("bitmap MSB first, zero ink and white padding",()=>{const rgba=new Uint8ClampedArray(9*4).fill(255);rgba.set([0,0,0,255],0);rgba.set([0,0,0,255],8*4);const b=monochrome(rgba,9,1);assert.deepEqual([...b.pixels],[127,127]);assert.equal(b.ink,2);});
test("transparent black pixel stays white",()=>{assert.equal(monochrome(new Uint8ClampedArray([0,0,0,0]),1,1).pixels[0],255);});
test("bar runs compress repeated black rows without dropping dots",()=>{const width=dotsFor(100,203),height=dotsFor(170,203),rgba=new Uint8ClampedArray(width*height*4).fill(255);for(let y=10;y<60;y++)for(let x=10;x<15;x++){let i=(y*width+x)*4;rgba[i]=rgba[i+1]=rgba[i+2]=0;}const cmd=new TextDecoder().decode(labelCommands({rgba,width,height,dpi:203}));assert.match(cmd,/BAR 10,10,5,50/);assert.match(cmd,/SIZE 100 mm,170 mm/);assert.equal(cmd.match(/PRINT 1,1/g).length,1);});
test("blank label blocked",()=>{const width=dotsFor(100,203),height=dotsFor(170,203),rgba=new Uint8ClampedArray(width*height*4).fill(255);assert.throws(()=>labelCommands({rgba,width,height,dpi:203}),/blank label/);});
test("dense bitmap mode preserves every dot in synthetic stripe",()=>{const width=dotsFor(100,203),height=dotsFor(170,203),rgba=new Uint8ClampedArray(width*height*4).fill(255);for(let y=0;y<40;y++)for(let x=24;x<72;x++){if((x+y)%2){let i=(y*width+x)*4;rgba[i]=rgba[i+1]=rgba[i+2]=0;}}const b=labelCommands({rgba,width,height,dpi:203});const t=new TextDecoder().decode(b);const prefix="BITMAP 24,0,6,40,0,";const i=t.indexOf(prefix);assert.ok(i>=0);const data=b.subarray(i+prefix.length,i+prefix.length+240);for(let y=0;y<40;y++)for(let x=0;x<6;x++)assert.equal(data[y*6+x],y%2?85:170);});

test("adaptive encoding preserves every dot of a mixed 300 DPI label",()=>{
  const width=dotsFor(100,300),height=dotsFor(170,300),rgba=new Uint8ClampedArray(width*height*4).fill(255);
  function rect(x,y,w,h){for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++){const p=(j*width+i)*4;rgba[p]=rgba[p+1]=rgba[p+2]=0;}}
  rect(24,24,1152,3);rect(24,2013,1152,3);rect(24,24,3,1992);rect(1173,24,3,1992);
  for(let i=0;i<80;i++)rect(60+i*12,140,2+(i%5),240);
  for(let j=0;j<20;j++)for(let i=0;i<24;i++)rect(80+i*20,500+j*45,4+(i%9),12+(j%8));
  for(let y=1500;y<1640;y++)for(let x=650;x<790;x++)if((x*13+y*7)%29<13)rect(x,y,1,1);
  const bytes=labelCommands({rgba,width,height,dpi:300}),expected=monochrome(rgba,width,height).pixels,actual=new Uint8Array(expected.length).fill(255),stride=width/8;
  const decoder=new TextDecoder();
  let pos=0,prints=0;
  while(pos<bytes.length){
    const peek=decoder.decode(bytes.subarray(pos,pos+150));
    if(peek.startsWith("BITMAP ")){
      const match=peek.match(/^BITMAP (\d+),(\d+),(\d+),(\d+),0,/);assert.ok(match);
      const [,x,y,w,h]=match.map(Number);pos+=match[0].length;
      assert.equal(x%8,0);
      for(let j=0;j<h;j++){actual.set(bytes.subarray(pos,pos+w),(y+j)*stride+x/8);pos+=w;}
      assert.deepEqual([...bytes.subarray(pos,pos+2)],[13,10]);pos+=2;
    }else{
      const end=bytes.indexOf(10,pos);assert.ok(end>=pos);
      const line=decoder.decode(bytes.subarray(pos,end+1));pos=end+1;
      if(line.startsWith("BAR ")){
        const [x,y,w,h]=line.match(/\d+/g).map(Number);
        for(let j=y;j<y+h;j++)for(let i=x;i<x+w;i++)actual[j*stride+(i>>3)]&=~(128>>(i&7));
      }else if(line.startsWith("PRINT"))prints++;
    }
  }
  assert.equal(prints,1);assert.deepEqual(actual,expected);
  assert.ok(bytes.length<expected.length/3, "mixed label should be much smaller than full raster: "+bytes.length);
  console.log("Mixed synthetic label:",bytes.length,"bytes of",expected.length,"raw bytes");
});

test("experimental LZO formats reconstruct all bitmap bytes and length framing",async()=>{
  const {compressedBitmap,compressionTestCommands}=await import("./thermal-label.js");
  const {lzo1xDecompress}=await import("./lzo1x-vendor.js");
  const raw=new Uint8Array(32*256).fill(255);
  for(let y=0;y<256;y++)for(let x=0;x<32;x++)if((x+y%11)%7===0)raw[y*32+x]=0;
  const decoder=new TextDecoder();
  for(const mode of ["lzo-le","lzo-ascii","lzo-chunks"]){
    const c=compressedBitmap(10,20,32,256,raw,mode);
    const prefix="BITMAP 10,20,32,256,"+(mode==="lzo-chunks"?"4,":"3,");
    assert.equal(decoder.decode(c.subarray(0,prefix.length)),prefix);
    let at=prefix.length;
    const out=[];
    const getLength=()=>{const n=new DataView(c.buffer,c.byteOffset+at,4).getUint32(0,true);at+=4;return n;};
    if(mode==="lzo-le"){
      const n=getLength();out.push(lzo1xDecompress(c.subarray(at,at+n),raw.length));at+=n;
    }else if(mode==="lzo-ascii"){
      const comma=c.indexOf(44,at);const n=Number(decoder.decode(c.subarray(at,comma)));at=comma+1;out.push(lzo1xDecompress(c.subarray(at,at+n),raw.length));at+=n;
    }else{
      let length;
      while((length=getLength())!==0){out.push(lzo1xDecompress(c.subarray(at,at+length),4096));at+=length;}
    }
    const joined=new Uint8Array(out.reduce((n,b)=>n+b.length,0));let pos=0;for(const b of out){joined.set(b,pos);pos+=b.length;}
    assert.deepEqual(joined,raw);assert.deepEqual([...c.subarray(at)],[13,10]);assert.ok(c.length<raw.length/2);
    assert.ok(decoder.decode(compressionTestCommands(mode)).includes("LZO TEST - 3 BARS"));
  }
});
