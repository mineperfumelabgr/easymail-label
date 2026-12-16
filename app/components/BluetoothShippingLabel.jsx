import {useEffect,useRef,useState} from "react";
import {PrintDocuments} from "./PrintDocuments";
import {connectPrinter,disconnectPrinter,isAndroid,printShippingPdf,printerInfo,printerSettings,restorePrinter,savePrinterSettings,supported} from "../services/bluetooth-printer.client";
import {PAPER} from "../services/thermal-label";

function MobileShippingLabel({result,onPrintEnd,bluetooth}){
  const [url,setUrl]=useState(null),[info,setInfo]=useState(()=>({name:"",connected:false})),[settings,setSettings]=useState(null),[busy,setBusy]=useState(false),[error,setError]=useState(""),[status,setStatus]=useState("");
  const [tested,setTested]=useState("");
  const working=useRef(false),mounted=useRef(true);
  useEffect(()=>{
    mounted.current=true;
    if(bluetooth){setSettings(printerSettings());setInfo(printerInfo());restorePrinter().then(i=>{if(mounted.current)setInfo(i);});}
    return ()=>{mounted.current=false;};
  },[bluetooth]);
  useEffect(()=>{
    const bytes=Uint8Array.from(atob(result.pdf),c=>c.charCodeAt(0));
    const u=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"}));setUrl(u);setError("");setStatus("");
    return ()=>URL.revokeObjectURL(u);
  },[result.pdf]);
  function update(patch){const next={...settings,...patch};setSettings(next);savePrinterSettings(next);}
  async function run(action){
    if(working.current)return;
    working.current=true;setBusy(true);setError("");setStatus("");
    try{await action();}
    catch(e){if(mounted.current){setStatus("");setError(e?.name==="NotFoundError"?"No printer selected. Tap Print shipping label to try again.":e?.message||"Printing failed.");}}
    finally{working.current=false;if(mounted.current){setBusy(false);if(bluetooth)setInfo(printerInfo());}}
  }
  async function print(){
    if(!settings)return;
    if(settings.compression!=="raw"&&settings.verifiedCompression!==settings.compression){setError("First print a compression test and confirm that all three bars appeared.");return;}
    await run(async()=>{
      const sent=await printShippingPdf(result.pdf,settings,s=>{if(mounted.current)setStatus(s);});
      if(mounted.current){setStatus(sent.pages+" label"+(sent.pages===1?"":"s")+" sent · "+(sent.bytes/1024).toFixed(1)+" KB · "+(sent.transferMs/1000).toFixed(1)+"s Bluetooth · "+(sent.prepareMs/1000).toFixed(1)+"s preparation · "+sent.packet+" B packets · "+sent.path+". Check the complete printed label and scan its barcode.");onPrintEnd?.();}
    });
  }
  async function compressionTest(){
    if(!settings||settings.compression==="raw")return;
    if(!window.confirm("Print one experimental test label? If no frame and three bars appear, power-cycle the printer and return to Raw before printing a shipment."))return;
    setTested("");update({verifiedCompression:"raw"});
    await run(async()=>{
      const sent=await printShippingPdf(null,settings,s=>{if(mounted.current)setStatus(s);},{test:true});
      if(mounted.current){setTested(settings.compression);setStatus("LZO test sent · "+sent.bytes+" bytes. Check for the black frame and THREE black bars. If absent or incomplete, power-cycle the printer and switch to Raw.");}
    });
  }
  async function choose(){await run(async()=>{setStatus("Connecting…");const i=await connectPrinter({choose:true,path:settings?.path});if(mounted.current)setStatus("Connected to "+i.name+" · "+(i.path==="fff2"?"FFF2":"Original")+" channel.");});}
  async function share(){
    if(!url)return;
    await run(async()=>{
      const file=new File([Uint8Array.from(atob(result.pdf),c=>c.charCodeAt(0))],"shipping-label.pdf",{type:"application/pdf"});
      if(!navigator.canShare?.({files:[file]}))throw new Error("Open or download the original PDF to print it.");
      await navigator.share({files:[file]});
    });
  }
  return <section className="print-documents" aria-label="Shipping label print">
    <h3>Shipping label</h3>
    {bluetooth?<><p><strong>{info.connected?"Bluetooth connected":info.name?"Bluetooth printer saved":"Bluetooth printer not connected"}</strong>{info.name?" · "+info.name:""}</p>
      <button type="button" className="ps-primary" disabled={busy||!settings} onClick={print}>{busy?"Sending…":"Print shipping label"}</button>
      {settings&&<details style={{margin:"12px 0"}}><summary>Printer settings · {PAPER.widthMm} × {PAPER.heightMm} mm · {settings.dpi} DPI</summary>
        <div className="ps-actions" style={{marginTop:8}}>
          <button type="button" className="ps-secondary" onClick={choose} disabled={busy}>Connect / change printer</button>
          {info.name&&<button type="button" className="ps-secondary" disabled={busy} onClick={()=>{try{disconnectPrinter();setInfo(printerInfo());setStatus("");}catch(e){setError(e.message);}}}>Forget printer</button>}
        </div><div className="ps-fields">
          <label className="ps-field">Print resolution<select value={settings.dpi} disabled={busy} onChange={e=>update({dpi:Number(e.target.value)})}><option value={300}>300 DPI</option><option value={203}>203 DPI</option></select></label>
          <label className="ps-field">Bluetooth channel<select value={settings.path} disabled={busy} onChange={e=>update({path:e.target.value})}><option value="original">Original (4953)</option><option value="fff2">FFF2 (direct data)</option></select></label>
          <label className="ps-field">Image encoding<select value={settings.compression} disabled={busy} onChange={e=>{setTested("");update({compression:e.target.value,verifiedCompression:"raw"});}}><option value="raw">Raw (verified)</option><option value="lzo-le">LZO 3 (binary length, test)</option><option value="lzo-ascii">LZO 3 (decimal length, test)</option><option value="lzo-chunks">LZO 4 (chunked, test)</option></select></label>
          {settings.compression!=="raw"&&<button type="button" className="ps-secondary" onClick={compressionTest} disabled={busy}>Print one compression test</button>}
          {settings.compression!=="raw"&&tested===settings.compression&&settings.verifiedCompression!==settings.compression&&<button type="button" className="ps-secondary" onClick={()=>update({verifiedCompression:settings.compression})} disabled={busy}>Confirm frame and all 3 bars printed</button>}
          <label className="ps-field">Bluetooth transfer<select value={settings.fast?"fast":"reliable"} disabled={busy} onChange={e=>update({fast:e.target.value==="fast"})}><option value="reliable">Reliable (with confirmation)</option><option value="fast">Fast (test)</option></select></label>
          <label className="ps-field">Bluetooth packet size<select value={settings.packet} disabled={busy} onChange={e=>update({packet:Number(e.target.value)})}>{[20,64,128,180,244,512].map(n=><option key={n} value={n}>{n} bytes{n===180?" (default)":""}</option>)}</select></label>
          <label className="ps-field"><input type="checkbox" checked={settings.flip} disabled={busy} onChange={e=>update({flip:e.target.checked})}/> Rotate output 180°</label>
        </div><small>Settings are stored on this tablet. After changing channel, tap Connect / change printer to grant both Bluetooth services. LZO is experimental: run the compression test first and check all three bars before printing real labels. Fast mode is experimental: inspect the entire label and scan the barcode. If incomplete, power-cycle the printer and switch to Reliable. Fast mode uses up to 244-byte packets unless a larger limit is reported.</small>
      </details>}</>:<p>Direct Bluetooth printing is unavailable. Use the original PDF or Share PDF to print through Android.</p>}
    {status&&<p role="status" className="ps-feedback ps-info">{status}</p>}
    {error&&<p role="alert" className="ps-feedback ps-error">{error}</p>}
    {url&&<div className="ps-actions" style={{marginTop:10}}>
      <a className="ps-secondary" href={url} target="_blank" rel="noreferrer">Open original PDF</a>
      {typeof navigator!=="undefined"&&!!navigator.share&&<button type="button" className="ps-secondary" disabled={busy} onClick={share}>Share PDF</button>}
    </div>}
  </section>;
}
export function ShippingLabelPrint({result,onPrintEnd,standalone=false}){
  // Keep the existing desktop / embedded Shopify workflow unchanged. Defer
  // selecting the Android UI until hydration to avoid running PDF-frame print.
  const [mode,setMode]=useState(standalone?null:"desktop");
  useEffect(()=>{setMode(standalone&&isAndroid()?(supported()?"bluetooth":"mobile"):"desktop");},[standalone]);
  if(!mode)return null;
  if(mode==="desktop")return <PrintDocuments result={result} onPrintEnd={onPrintEnd}/>;
  return <MobileShippingLabel result={result} onPrintEnd={onPrintEnd} bluetooth={mode==="bluetooth"}/>;
}



