import {combinedFace} from "./combined-face.js";
import {PRODUCT_PAPER,productFit,MAX_BATCH} from "./product-labels.js";
import {pickupCode} from "./packing-metrics";
import {joinBytes} from "./thermal-label.js";
import {PAPER,dotsFor,fitLabel,labelCommands,compressionTestCommands,COMPRESSIONS} from "./thermal-label.js";
import workerUrl from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";

const PATHS={
  original:{service:"49535343-fe7d-4ae5-8fa9-9fafd205e455",tx:"49535343-8841-43f4-a8d4-ecbe34729bb3",label:"Original"},
  fff2:{service:"0000fff0-0000-1000-8000-00805f9b34fb",tx:"0000fff2-0000-1000-8000-00805f9b34fb",label:"FFF2"}
};
const optionalServices=Object.values(PATHS).map(p=>p.service);
const STORE="mine-packing-ble-printer-v1";
const SETTINGS="mine-packing-ble-settings-v2";
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
let selected=null,channel=null,channelPath=null,printing=false;
let pdfjsPromise;
export function isAndroid(){return typeof navigator!=="undefined"&&/Android/i.test(navigator.userAgent||"");}
export function supported(){return typeof navigator!=="undefined"&&!!navigator.bluetooth;}
function localRead(key){try{return JSON.parse(localStorage.getItem(key)||"null");}catch{return null;}}
function localSave(key,value){try{localStorage.setItem(key,JSON.stringify(value));}catch{/* private mode */}}
export function printerSettings(){
  const v=localRead(SETTINGS)||{};
  return {dpi:v.dpi===203?203:300,packet:[20,64,128,180,244,512].includes(v.packet)?v.packet:180,flip:!!v.flip,fast:v.fast!==false,path:v.path==="original"?"original":"fff2",compression:COMPRESSIONS.includes(v.compression)?v.compression:"raw",verifiedCompression:COMPRESSIONS.includes(v.verifiedCompression)?v.verifiedCompression:"raw"};
}
export function savePrinterSettings(v){localSave(SETTINGS,v);}
export function printerInfo(){const known=localRead(STORE);return {name:selected?.name||known?.name||"",selected:!!selected,connected:!!selected?.gatt?.connected,path:channelPath};}
let reason="";
export function restoreReason(){return reason;}
export async function restorePrinter(){
  reason="";
  if(!supported()||selected)return printerInfo();
  if(typeof navigator.bluetooth.getDevices!=="function"){
    reason="Browser requires manual selection (getDevices unavailable)";
    return printerInfo();
  }
  const known=localRead(STORE);
  try{
    const devices=(await navigator.bluetooth.getDevices()).filter(d=>/^Y468BT/i.test(d.name||"")||(!d.name&&d.id===known?.id));
    if(!selected){
      selected=devices.find(d=>d.id===known?.id)||null;
      if(!selected&&known?.name){
        const matches=devices.filter(d=>d.name===known.name);
        if(matches.length===1)selected=matches[0];
      }
    }
    if(!selected)reason=!known?.name?"No printer saved on this tablet":devices.length?"Saved VEVOR not matched":"No VEVOR returned by browser";
  }catch(e){reason="Printer access blocked · "+e.name;}
  return printerInfo();
}
let choosing=false, generation=0, stopWatch;
export async function connectPrinter({choose=false,path=printerSettings().path}={}){
  if(choose){
    generation++;
    stopWatch?.();
    choosing=true;
  }
  try{return await openPrinter({choose,path});}
  finally{if(choose)choosing=false;}
}
async function openPrinter({choose,path}){
  path=path==="fff2"?"fff2":"original";
  if(!supported())throw new Error("Bluetooth printing is unavailable in this browser.");
  if(choose&&selected?.gatt?.connected)selected.gatt.disconnect();
  if(choose||!selected){
    // Call directly from the click handler. A chooser requires a user gesture.
    selected=await navigator.bluetooth.requestDevice({filters:[{namePrefix:"Y468BT"}],optionalServices});
    channel=null;channelPath=null;
  }
  if(!selected||!/^Y468BT/i.test(selected.name||(selected.id===localRead(STORE)?.id?localRead(STORE)?.name:"")||""))throw new Error("Select the VEVOR Y468BT label printer.");
  if(!selected.gatt?.connected){channel=null;channelPath=null;await selected.gatt.connect();}
  if(!channel||channelPath!==path){
    channel=null;channelPath=null;
    try{
      const service=await selected.gatt.getPrimaryService(PATHS[path].service);
      const tx=await service.getCharacteristic(PATHS[path].tx);
      if(!tx.properties.write||typeof tx.writeValueWithResponse!=="function")throw new Error("Write with response is unavailable.");
      channel=tx;channelPath=path;
    }catch(error){
      if(selected?.gatt?.connected)selected.gatt.disconnect();
      throw new Error("Cannot access "+PATHS[path].label+" channel: "+(error?.message||error)+". Tap Connect / change printer and select the Y468BT again to grant access to both services.");
    }
  }
  localSave(STORE,{id:selected.id,name:selected.name||localRead(STORE)?.name});
  return printerInfo();
}
export function disconnectPrinter(){
  generation++;stopWatch?.();
  if(printing)throw new Error("Wait until the current print command finishes.");
  if(selected?.gatt?.connected)selected.gatt.disconnect();
  selected=null;channel=null;channelPath=null;
  try{localStorage.removeItem(STORE);}catch{}
}
async function pdfLibrary(){
  if(!pdfjsPromise)pdfjsPromise=import("pdfjs-dist/legacy/build/pdf.mjs").then(lib=>{lib.GlobalWorkerOptions.workerSrc=workerUrl;return lib;});
  try{return await pdfjsPromise;}catch(e){pdfjsPromise=null;throw e;}
}
async function renderSource(pdfjs,encoded,isQr){
  const task=pdfjs.getDocument({data:Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)),isEvalSupported:false,useSystemFonts:true,standardFontDataUrl:"/pdf-render-assets/v6.5.438/standard_fonts/"});
  try{
    const pdf=await task.promise;
    if(pdf.numPages!==1)return null;
    const page=await pdf.getPage(1),base=page.getViewport({scale:1});
    if(Math.abs(base.width-(isQr?283.46:479))>(isQr?2:4)||Math.abs(base.height-(isQr?425.2:284))>2)return null;
    const viewport=page.getViewport({scale:4});
    const canvas=document.createElement("canvas");
    canvas.width=Math.ceil(viewport.width);canvas.height=Math.ceil(viewport.height);
    await page.render({canvas,viewport,background:"#fff",intent:"print"}).promise;
    return canvas;
  }finally{await task.destroy()}
}
export async function combinedJobs(label,qr,settings,onProgress){
  const pdfjs=await pdfLibrary();
  const acs=await renderSource(pdfjs,label,false);
  const fiscal=acs&&await renderSource(pdfjs,qr,true);
  const out=document.createElement("canvas");
  const width=out.width=dotsFor(100,settings.dpi),height=out.height=dotsFor(170,settings.dpi);
  try{
    if(acs&&fiscal&&combinedFace(acs,fiscal,out,width/100)){
      const rgba=out.getContext("2d").getImageData(0,0,width,height).data;
      return [labelCommands({rgba,width,height,dpi:settings.dpi,flip:settings.flip,compression:settings.compression||"raw"})];
    }
  }finally{for(const canvas of [acs,fiscal,out])if(canvas)canvas.width=canvas.height=0}
  // Preserve all pages when document geometry changes.
  return [...await rasterCommands(label,settings,onProgress),...await rasterCommands(qr,settings,onProgress)];
}
async function rasterCommands(pdfBase64,settings,onProgress,product=false,preview=null){
  const pdfjs=await pdfLibrary();
  const bytes=product?new Uint8Array(pdfBase64):Uint8Array.from(atob(pdfBase64),c=>c.charCodeAt(0));
  const task=pdfjs.getDocument({data:bytes,cMapUrl:"/pdf-render-assets/v6.5.438/cmaps/",cMapPacked:true,standardFontDataUrl:"/pdf-render-assets/v6.5.438/standard_fonts/",wasmUrl:"/pdf-render-assets/v6.5.438/wasm/",iccUrl:"/pdf-render-assets/v6.5.438/iccs/",isEvalSupported:false,useSystemFonts:true,enableXfa:false});
  try{
    const pdf=await task.promise;
    if(!pdf.numPages||pdf.numPages>20)throw new Error("Unsupported number of label pages. Open the original PDF.");
    if(product&&pdf.numPages!==1)throw new Error("Select a single-page PDF.");
    const paper=product?PRODUCT_PAPER:PAPER;
    const width=dotsFor(paper.widthMm,settings.dpi),height=dotsFor(paper.heightMm,settings.dpi),margin=dotsFor(product?1:2,settings.dpi);
    const jobs=[];
    for(let i=1;i<=pdf.numPages;i++){
      onProgress?.("Preparing label "+i+" / "+pdf.numPages+"…");
      const page=await pdf.getPage(i);
      const base=page.getViewport({scale:1});
      const fit=product?productFit(base.width,base.height,width,height,margin,settings.dpi):fitLabel(base.width,base.height,width,height,margin);
      const vp=page.getViewport({scale:fit.scale,rotation:(page.rotate+fit.rotate)%360});
      const canvas=document.createElement("canvas");canvas.width=width;canvas.height=height;
      try{
        const ctx=canvas.getContext("2d",{willReadFrequently:true});
        if(!ctx)throw new Error("Could not render label.");
        await page.render({canvas,viewport:vp,transform:[1,0,0,1,fit.dx,fit.dy],background:"#ffffff",intent:"print"}).promise;
        if(preview){
          preview.width=width;preview.height=height;
          preview.getContext("2d").drawImage(canvas,0,0);
          return;
        }
        jobs.push(labelCommands({paper,rgba:ctx.getImageData(0,0,width,height).data,width,height,dpi:settings.dpi,flip:settings.flip,compression:settings.compression||"raw"}));
      }finally{canvas.width=0;canvas.height=0;page.cleanup();}
    }
    return jobs;
  }finally{await task.destroy();}
}
export function previewProduct(bytes,canvas){
  return rasterCommands(bytes,printerSettings(),null,true,canvas);
}
async function prepareProducts(products,settings,onProgress){
  const jobs=[];
  for(const entry of products){
    if(!Number.isInteger(entry.count)||entry.count<1||jobs.length+entry.count>MAX_BATCH)throw Error("Invalid label quantity.");
    const [job]=await rasterCommands(await entry.read(),settings,onProgress,true);
    for(let i=0;i<entry.count;i++)jobs.push(job);
  }
  return jobs;
}
export async function printShippingPdf(pdfBase64,settings,onProgress,{test=false,pickup=null,products=null,combinedQR=null,preparedJobs=null}={}){
  const roll=products?"90 × 210":"100 × 170";
  if(typeof window!=="undefined"&&localRead("mine.label.roll")!==roll&&(products||localRead("mine.label.roll"))){
    const message=document.querySelector(".stationLocale")?.lang==="el"?"Επιβεβαίωσε το ρολό":"Confirm label roll";
    if(!window.confirm(message+" · "+roll+" mm"))throw Error("Printing cancelled.");
  }
  if(printing)throw new Error("A label is already being sent.");
  localSave("mine.label.roll",roll);
  printing=true;let attempted=false,sent=0,total=0;
  const path=settings.path==="fff2"?"fff2":"original";
  try{
    onProgress?.("Connecting to VEVOR…");
    // Permission/chooser is initiated before the first await in this handler.
    await connectPrinter({path});
    onProgress?.(products?"Preparing product labels…":pickup?"Preparing pickup label…":"Preparing original courier PDF…");
    const prepareStart=performance.now();
    const jobs=preparedJobs|| (combinedQR?await combinedJobs(pdfBase64,combinedQR,settings,onProgress):products?await prepareProducts(products,settings,onProgress):pickup?[pickupJob(pickup,settings)]:test?[settings.compression==="raw"?new TextEncoder().encode('SIZE 100 mm,170 mm\r\nCLS\r\nTEXT 120,140,"3",0,2,2,"MINE PRINT TEST"\r\nPRINT 1,1\r\n'):compressionTestCommands(settings.compression)]:await rasterCommands(pdfBase64,settings,onProgress));
    const prepareMs=performance.now()-prepareStart;
    if(!selected?.gatt?.connected||!channel)throw new Error("Printer disconnected. Connect it again.");
    const fast=settings.fast===true;
    if(fast&&(!channel.properties.writeWithoutResponse||typeof channel.writeValueWithoutResponse!=="function")){
      throw new Error("Fast Bluetooth is not available on this printer. Select Reliable mode.");
    }
    const limit=Number(selected.gatt.maxWriteWithoutResponseSize);
    const packet=fast?(Number.isFinite(limit)&&limit>=20?Math.min(settings.packet,limit,512):Math.min(settings.packet,244)):settings.packet;
    total=jobs.reduce((n,j)=>n+j.length,0);
    const transferStart=performance.now();
    let last=-5;
    for(let i=0;i<jobs.length;i++){
      const bytes=jobs[i];
      // Keep the entire transfer on the same GATT write method. Mixing
      // acknowledged and unacknowledged writes can fail on some Android stacks.
      const printCommand=new TextEncoder().encode("PRINT 1,1\r\n");
      const dataEnd=fast?bytes.length-printCommand.length:bytes.length;
      let writes=0;
      for(let offset=0;offset<dataEnd;offset+=packet){
        const piece=bytes.subarray(offset,Math.min(offset+packet,dataEnd));
        attempted=true;
        if(fast){
          await channel.writeValueWithoutResponse(piece);
          // Bounded bursts give the printer receive buffer time to drain.
          if(++writes%8===0)await sleep(12);
        }else await channel.writeValueWithResponse(piece);
        sent+=piece.length;
        const pct=Math.floor(sent*100/total);
        if(pct-last>=5){last=pct;onProgress?.("Sending label "+(i+1)+" / "+jobs.length+" · "+pct+"% · "+(total/1024).toFixed(1)+" KB · "+PATHS[path].label);}
      }
      if(fast){
        await sleep(100);
        await channel.writeValueWithoutResponse(printCommand);
        await sleep(100);
        sent+=printCommand.length;
      }
      if(i+1<jobs.length)await sleep(250);
    }
    return {pages:jobs.length,bytes:total,packet,fast,path:PATHS[path].label,prepareMs,transferMs:performance.now()-transferStart};
  }catch(error){
    const message=error?.message||String(error);
    if(attempted){
      // A partial TSPL bitmap can leave a printer waiting for bytes; never auto-retry.
      if(selected?.gatt?.connected)selected.gatt.disconnect();
      channel=null;channelPath=null;
      throw new Error("Print transfer interrupted ("+PATHS[path].label+" · "+(sent/1024).toFixed(1)+" / "+(total/1024).toFixed(1)+" KB): "+message+". Check for a printed label. Power-cycle the printer before retrying the existing voucher; switch to Reliable if needed.");
    }
    throw error;
  }finally{printing=false;}
}





function waitForSignal(device){
  if(typeof device.watchAdvertisements!=="function")return Promise.resolve("Scan unavailable");
  return new Promise(resolve=>{
    const ctrl=new AbortController();
    const seen=()=>finish("VEVOR detected");
    const timer=setTimeout(()=>finish("No signal in 4s"),4000);
    let ended=false;
    function finish(info){
      if(ended)return;
      ended=true;
      clearTimeout(timer);
      device.removeEventListener("advertisementreceived",seen);
      stopWatch=null;
      ctrl.abort();
      resolve(info);
    }
    stopWatch=()=>finish("Cancelled");
    device.addEventListener("advertisementreceived",seen);
    try{device.watchAdvertisements({signal:ctrl.signal}).catch(e=>finish("Scan: "+e.name));}
    catch(e){finish("Scan: "+e.name);}
  });
}

let restoring;
export function warmPrinter(){
  if(!restoring)restoring=(async()=>{
    pdfLibrary().catch(()=>{});
    if(printing||choosing)return;
    const epoch=generation;
    const info=await restorePrinter();
    if(epoch!==generation||!info.selected||printing||choosing)return;
    if(info.connected&&info.path===printerSettings().path)return;
    const device=selected;
    const signal=info.connected?"Channel":await waitForSignal(device);
    if(epoch!==generation||selected!==device||choosing||printing)return;
    try{await connectPrinter();}
    catch(e){
      reason=signal+" · "+e.name+" · "+e.message;
      throw e;
    }
  })().finally(()=>{restoring=null;});
  return restoring;
}



function pickupJob({name,customerName,id,date},settings){
  const {dpi,flip}=settings,w=dotsFor(100,dpi),h=dotsFor(170,dpi);
  const c=document.createElement("canvas");c.width=w;c.height=h;
  const ctx=c.getContext("2d");ctx.fillStyle="white";ctx.fillRect(0,0,w,h);
  ctx.fillStyle="black";ctx.textAlign="center";
  function line(text,y,size){
    ctx.font="bold "+Math.round(w*size)+"px Arial";
    ctx.fillText(text,w/2,h*y,w*.88);
  }
  line("M I N E",.115,.11);line("P E R F U M E   L A B",.155,.034);
  ctx.fillRect(.06*w,.2*h,.88*w,.004*h);
  line("STORE PICKUP",.30,.105);line(name,.43,.115);
  const customer=(customerName||"").trim(),split=customer.indexOf(" ",Math.floor(customer.length*.35));
  if(customer.length>18&&split>0){line(customer.slice(0,split),.52,.066);line(customer.slice(split+1),.57,.066)}
  else line(customer,.55,.073);
  line("Prepared  ·  "+date,.655,.044);
  const code=pickupCode(id);
  line(code,.91,.036);
  const bytes=labelCommands({rgba:ctx.getImageData(0,0,w,h).data,width:w,height:h,dpi,flip});
  const module=Math.floor(.86*w/(11*(code.length+3)+2));
  const x=Math.floor((w-module*(11*(code.length+3)+2))/2);
  const enc=new TextEncoder();
  return joinBytes([bytes.slice(0,-"PRINT 1,1\r\n".length),enc.encode('BARCODE '+x+','+Math.floor(h*.72)+',"128",'+Math.floor(h*.13)+',0,0,'+module+','+module+',"'+code+'"\r\nPRINT 1,1\r\n')]);
}
