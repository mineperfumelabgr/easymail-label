import {useTranslation,useStationLanguage} from "../components/Language";
import {LanguagePicker} from "./Language";
import {loadGreekVoice,sound,stopScanVoice} from "../services/station-feedback";
import {useEffect,useState} from "react";
import {Link} from "react-router";
import {restoreReason,warmPrinter,printerSettings,printerInfo,connectPrinter,savePrinterSettings,printShippingPdf,supported,isAndroid} from "../services/bluetooth-printer.client";

export function PrinterPanel({settings,voice}){
  const tr=useTranslation();
  const greek=useStationLanguage()==="el";
  const [config,set]=useState(null),[online,status]=useState(false),[busy,lock]=useState(false),[message,show]=useState("");
  const [diagnosis,report]=useState("");
  const [checking,check]=useState(true);
  useEffect(()=>{
    if(voice||!supported()||!isAndroid())return;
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
          report(detail||tr("Printer disconnected"));check(false);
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
  },[busy,voice]);
  async function run(test){
    lock(true);show("");
    try{
      if(test)await printShippingPdf(null,config,show,{test:true});
      else await connectPrinter({choose:true});
      show(test?tr("Test sent. Check the printed label."):tr("Printer connected"));
    }catch(e){show(e.message);}
    finally{lock(false);status(printerInfo().connected);}
  }
  if(!settings)return config?<div style={{textAlign:"right",padding:"6px 16px",background:"#fff",color:online?"#176040":"#845500"}}>{online?tr("● Printer connected"):checking||busy?tr("Looking for VEVOR…"):<><span role="status" style={{fontSize:13,marginRight:10}}>{tr(diagnosis)}</span><button type="button" disabled={busy} onClick={()=>run(false)}>{tr("Connect printer")}</button></>}{!online&&message&&message!==tr("Printer connected")&&tr(message)}</div>:null;
  return <main className="packing-station ps-standalone"><Link to="/packing">{tr("← Overview")}</Link>
    <section className="ps-panel" style={{padding:24,maxWidth:640,margin:"24px auto"}}>
      {voice?<><LanguagePicker/><h2>{tr("Voice settings")}</h2>
      {greek&&<label className="ps-field">Ελληνική φωνή<select ref={node=>{if(node)node.value=localStorage.getItem("mine.station.greekVoice")||"android"}} onChange={e=>{stopScanVoice();localStorage.setItem("mine.station.greekVoice",e.target.value);loadGreekVoice()}}><option value="android">Android</option><option value="max">Max in Greek</option></select></label>}
      <label className="ps-field">{tr("Packing sounds")}<select ref={node=>{if(node)try{node.value=localStorage.getItem("mine.station.sound")||"on"}catch{}}} onChange={e=>{localStorage.setItem("mine.station.sound",e.target.value);stopScanVoice();if(greek)loadGreekVoice();sound("done")}}>
          <option value="on">{tr("Basic")}</option><option value="full">{tr("Full voice guide")}</option><option value="off">{tr("Off")}</option>
        </select>
      </label></>:<><h2>{tr("Printer settings")}</h2><p>VEVOR Y468BT · 100 × 170 mm · Raw</p>
      {!config?<p>{tr("Use Chrome on the Android packing tablet.")}</p>:<>
      {!online&&<p role="status">{checking?tr("Checking VEVOR…"):tr(diagnosis)}</p>}<p>{online?tr("Connected"):tr("Disconnected")} · {printerInfo().name}</p>
      <button disabled={busy} onClick={()=>run(false)}>{tr("Connect / change printer")}</button>
      {Object.entries({dpi:[tr("Resolution"),[300,203]],path:[tr("Bluetooth channel"),["fff2","original"]],fast:[tr("Fast transfer"),[true,false]],packet:[tr("Packet size (bytes)"),[180,128,64,20,244]],flip:[tr("Rotate 180°"),[false,true]]}).map(([key,[label,values]])=>
        <label key={key} className="ps-field" style={{margin:"16px 0"}}>{label}<select disabled={busy} value={String(config[key])} onChange={e=>{
          const next={...config,[key]:values[e.target.selectedIndex],compression:"raw"};
          set(next);savePrinterSettings(next);show("");warmPrinter().catch(e=>show(e.message));
        }}>{values.map(v=><option key={String(v)} value={String(v)}>{typeof v==="boolean"?v?tr("Yes"):tr("No"):String(v).toUpperCase()}</option>)}</select></label>)}
      <button disabled={busy} onClick={()=>run(true)}>{tr("Print test label")}</button>
      <p role="status">{tr(message)}</p></>}
    </>}</section></main>;
}

