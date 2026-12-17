import {useEffect,useState} from "react";
import {Link} from "react-router";
import {restoreReason,warmPrinter,printerSettings,printerInfo,connectPrinter,savePrinterSettings,printShippingPdf,supported,isAndroid} from "../services/bluetooth-printer.client";

export function PrinterPanel({settings}){
  const [config,set]=useState(null),[online,status]=useState(false),[busy,lock]=useState(false),[message,show]=useState("");
  const [diagnosis,report]=useState("");
  const [checking,check]=useState(true);
  useEffect(()=>{
    if(!supported()||!isAndroid())return;
    set(printerSettings());
    if(busy)return;
    let active=true,running=false,first=true;
    async function tick(){
      if(running||document.visibilityState!=="visible")return;
      const i=printerInfo();
      if(i.connected&&i.path===printerSettings().path){status(true);check(false);first=false;return;}
      status(false);
      if(!first&&!i.selected)return;
      running=true;first=false;
      let detail="";
      try{
        await warmPrinter();
        detail=restoreReason();
      }catch(e){detail=restoreReason()||("VEVOR · "+e.name+" · "+e.message);}
      
      finally{
        running=false;
        if(active){
          const ready=printerInfo();
          status(ready.connected&&ready.path===printerSettings().path);
          report(detail||"Printer disconnected");check(false);
        }
      }
    }
    function resume(){first=true;tick();}
    tick();
    const timer=setInterval(tick,10000);
    document.addEventListener("visibilitychange",resume);
    window.addEventListener("pageshow",resume);
    navigator.bluetooth.addEventListener?.("availabilitychanged",resume);
    return ()=>{
      active=false;clearInterval(timer);
      document.removeEventListener("visibilitychange",resume);
      window.removeEventListener("pageshow",resume);
      navigator.bluetooth.removeEventListener?.("availabilitychanged",resume);
    };
  },[busy]);
  async function run(test){
    lock(true);show("");
    try{
      if(test)await printShippingPdf(null,config,show,{test:true});
      else await connectPrinter({choose:true});
      show(test?"Test sent. Check the printed label.":"Printer connected");
    }catch(e){show(e.message);}
    finally{lock(false);status(printerInfo().connected);}
  }
  if(!settings)return config?<div style={{textAlign:"right",padding:"6px 16px",background:"#fff",color:online?"#176040":"#845500"}}>{online?"● Printer connected":checking||busy?"Looking for VEVOR…":<><span role="status" style={{fontSize:13,marginRight:10}}>{diagnosis}</span><button type="button" disabled={busy} onClick={()=>run(false)}>Connect printer</button></>}{!online&&message&&message!=="Printer connected"&&message}</div>:null;
  return <main className="packing-station ps-standalone"><Link to="/packing">← Overview</Link><BrotherCheck/>
    <section className="ps-panel" style={{padding:24,maxWidth:640,margin:"24px auto"}}>
      <h2>Printer settings</h2><p>VEVOR Y468BT · 100 × 170 mm · Raw</p>
      {!config?<p>Use Chrome on the Android packing tablet.</p>:<>
      {!online&&<p role="status">{checking?"Checking VEVOR…":diagnosis}</p>}<p>{online?"Connected":"Disconnected"} · {printerInfo().name}</p>
      <button disabled={busy} onClick={()=>run(false)}>Connect / change printer</button>
      {Object.entries({dpi:["Resolution",[300,203]],path:["Bluetooth channel",["fff2","original"]],fast:["Fast transfer",[true,false]],packet:["Packet size (bytes)",[180,128,64,20,244]],flip:["Rotate 180°",[false,true]]}).map(([key,[label,values]])=>
        <label key={key} className="ps-field" style={{margin:"16px 0"}}>{label}<select disabled={busy} value={String(config[key])} onChange={e=>{
          const next={...config,[key]:values[e.target.selectedIndex],compression:"raw"};
          set(next);savePrinterSettings(next);show("");warmPrinter().catch(e=>show(e.message));
        }}>{values.map(v=><option key={String(v)} value={String(v)}>{typeof v==="boolean"?v?"Yes":"No":String(v).toUpperCase()}</option>)}</select></label>)}
      <button disabled={busy} onClick={()=>run(true)}>Print test label</button>
      <p role="status">{message}</p></>}
    </section></main>;
}

function brotherQuery(){
  // IPP 1.1 Get-Printer-Attributes, request ID 1.
  const bytes=[1,1,0,11,0,0,0,1,1];
  function field(s){bytes.push(0,s.length,...new TextEncoder().encode(s));}
  function attr(tag,name,value){bytes.push(tag);field(name);field(value);}
  attr(71,"attributes-charset","utf-8");
  attr(72,"attributes-natural-language","en");
  attr(69,"printer-uri","ipp://192.168.2.9/ipp/print");
  attr(68,"requested-attributes","printer-make-and-model");
  attr(68,"","document-format-supported");
  return new Uint8Array([...bytes,3]);
}

function brotherResult(data){
  const v=new DataView(data);
  if(data.byteLength<9||v.getUint32(4)!==1) return "Invalid IPP response";
  if(v.getUint16(2)>255) return "IPP error "+v.getUint16(2).toString(16);
  const text=new TextDecoder().decode(data);
  if(!/Brother HL-L2400DW/i.test(text))return "IPP replied · printer model unconfirmed";
  return "Brother IPP connected · "+(text.includes("image/pwg-raster")?"PWG Raster supported":"check formats");
}

function BrotherCheck(){
  const [status,setStatus]=useState("");
  const [running,setRunning]=useState(false);
  async function check(){
    setRunning(true);
    setStatus("Checking Brother…");
    const controller=new AbortController();
    const timer=setTimeout(()=>controller.abort(),30000);
    try{
      const response=await fetch("http://192.168.2.9:631/ipp/print",{
        method:"POST",headers:{"Content-Type":"application/ipp"},body:brotherQuery(),
        credentials:"omit",redirect:"error",referrerPolicy:"no-referrer",signal:controller.signal
      });
      setStatus(response.ok?brotherResult(await response.arrayBuffer()):"HTTP "+response.status);
    }catch(error){
      let permission="unknown";
      try{permission=(await navigator.permissions.query({name:"local-network-access"})).state;}catch{/* Older Chrome */}
      setStatus((controller.signal.aborted?"Timeout":error.message)+" · Local network: "+permission);
    }finally{clearTimeout(timer);setRunning(false);}
  }
  return <section className="ps-panel" style={{padding:20,maxWidth:640,margin:"16px auto"}}>
    <h2>Brother A4 · Wi-Fi</h2>
    <p>192.168.2.9 · Connection test only. No paper used.</p>
    <button type="button" disabled={running} onClick={check}>Test Brother A4</button>
    <p role="status">{status}</p>
  </section>;
}
