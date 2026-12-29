import {giftProfile} from "../services/gift-profile.server";
import {loadGreekVoice,prepareStationVoice,welcomeStation,unlockStationAudio} from "../services/station-feedback";
import RetailSettings from "../components/RetailSettings";
import "../styles/retail.css";
import {useTranslation,useStationLanguage} from "../components/Language";
import StationAdmin from "../components/StationAdmin";
import {isManager,staffAction} from "../services/station-admin.server";
import {performanceData} from "../services/performance.server";
import {LanguageProvider,LanguagePicker} from "../components/Language";
import "../styles/station-language.css";
import {usePackingSessionRestore} from '../hooks/usePackingSessionRestore';
import {cancelRework} from "../services/rework-cancel.server";
import {reworkAction} from '../services/packing-rework.server';
import {remainingLines} from "../services/packing-station";
import {packingOrder} from "../services/packing-station.server";
import {warmPrinter,isAndroid,supported} from "../services/bluetooth-printer.client";
import {PrinterPanel} from "../components/PrinterPanel";
import {useEffect,useState,useRef} from "react";
import {Form,data,redirect,useActionData,useLoaderData,useNavigation,useSubmit,useRevalidator} from "react-router";
import PackingStation from "../components/PackingStation";
import PackingOperations from "../components/PackingOperations";
import {loadOverview,loadHandover,loadHistory,operationsAction} from "../services/packing-operations.server";
import db from "../db.server";
import {packingToday} from "../services/packing-station.server";
import {loadPackingPage} from "../services/packing-page.server";
import {packingAction} from "../services/packing-station.server";
import {deviceFor,packingIdentity,packingAdmin,redeemPairing,loginPacking,lockPacking,checkOrigin,noStoreHeaders} from "../services/packing-access.server";
import "../styles/packing-web.css";

export const meta=()=>[{title:"MINE · Packing Station"},{name:"theme-color",content:"#172536"},{name:"apple-mobile-web-app-capable",content:"yes"},{name:"robots",content:"noindex,nofollow"}];
export const links=()=>[{rel:"manifest",href:"/packing.webmanifest?v=2"},{rel:"icon",href:"/packing-icon?size=192&v=2"},{rel:"apple-touch-icon",href:"/packing-icon?size=192&v=2"}];
export const headers=()=>({...noStoreHeaders(),"Content-Security-Policy":"frame-ancestors 'none'"});
export async function loader({request}){
  const device=await deviceFor(request);
  if(!device)return data({mode:"pair"},{headers:noStoreHeaders()});
  const identity=await packingIdentity(request,device);
  if(!identity)return data({mode:"pin",deviceName:device.name},{headers:noStoreHeaders()});
  try{
    const admin=await packingAdmin(identity);
    const p=new URL(request.url).searchParams;
    if(p.has("gifts")||p.has("history")){
      const history=p.has("history");
      const session=p.get(history?"history":"gifts");
      try{return data(await giftProfile(admin,identity,session,history),{headers:noStoreHeaders()});}
      catch{return data({session,unavailable:true},{headers:noStoreHeaders()});}
    }
    if(p.has("queueItems")){try{
      const row=await db.packingStationPending.findFirst({where:{shop:identity.shop,employeeId:identity.employee.id,id:String(p.get("queueItems"))}});
      if(!row)return data({error:"Order no longer assigned."},{headers:noStoreHeaders()});
      const items=row.message==="ADMIN_REWORK"?(await db.packingRework.findFirst({where:{shop:identity.shop,pendingId:row.id,employeeId:identity.employee.id}}))?.items:remainingLines(await packingOrder(admin,row.orderId,{allowPickup:true}),{pickup:row.carrier==="Pickup"});
      return data({items:(items||[]).map(({title,variantTitle,quantity,image})=>({title,variantTitle,quantity,image}))},{headers:noStoreHeaders()});
    }catch{return data({error:"Could not load products. Close and reopen to retry."},{headers:noStoreHeaders()});}}
    const requested=p.get("view");
    const manager=isManager(identity);
    if(requested==="retail"){
      const visible=await db.retailVisibility.findFirst({where:{deviceId:identity.deviceId,shop:identity.shop,visible:true}});
      if(!visible||!(await db.retailStock.findUnique({where:{shop:identity.shop},select:{enabled:true}}))?.enabled)return redirect("/packing?view=overview");
      return data({mode:"active",view:requested,employee:identity.employee,manager},{headers:noStoreHeaders()});
    }
    if(requested==="performance"||requested==="staff"){
      if(!manager)return redirect("/packing",{headers:noStoreHeaders()});
      const extra=requested==="performance"?await performanceData(request,identity):
        {staff:await db.employee.findMany({where:{shop:identity.shop},select:{id:true,name:true,packingEnabled:true},orderBy:{name:"asc"}})};
      return data({...extra,mode:"active",view:requested,employee:identity.employee,manager},{headers:noStoreHeaders()});
    }
    const view=["overview","packing","handover","history","printer","voice","products","rework"].includes(requested)?requested:"overview";
    if(view==="packing"){
      const page=await loadPackingPage(request,admin,identity.shop,identity.employee.id);
      return data({...page,manager,view,mode:"active"},{headers:noStoreHeaders()});
    }
    const base={view,manager,mode:"active",employee:identity.employee};
    if(view==="rework")return redirect("/packing?view=packing");
    if(view==="products"||view==="printer"||view==="voice")return data(base,{headers:noStoreHeaders()});
    if(view==="overview"){
      const [overview,ownCount]=await Promise.all([loadOverview(admin,identity.shop),db.packingStationPending.count({where:{shop:identity.shop,employeeId:identity.employee.id}})]);
      return data({...base,overview,ownCount},{headers:noStoreHeaders()});
    }
    if(view==="handover")return data({...base,handover:await loadHandover(admin,identity.shop,p.get("date")||packingToday())},{headers:noStoreHeaders()});
    const query=(p.get("q")||"").slice(0,100);
    return data({...base,history:await loadHistory(identity.shop,query,admin),query},{headers:noStoreHeaders()});
  }catch(e){
    console.error("PACKING WEB LOADER",e?.message||"Unknown error");
    return data({mode:"unavailable",deviceName:device.name},{headers:noStoreHeaders()});
  }
}
export async function action({request}){
  checkOrigin(request);
  const form=await request.formData();
  const intent=String(form.get("intent")||"");
  const reply=(value,status=200)=>data(value,{status,headers:noStoreHeaders()});
  const device=await deviceFor(request);
  if(intent==="pair"){
    if(device)return reply({error:"This station is already authorized."},400);
    const headers=await redeemPairing(form.get("code"));
    if(!headers)return reply({error:"Invalid or expired pairing code."},400);
    return redirect("/packing",{headers});
  }
  if(intent==="login"){
    const result=await loginPacking(request,device,String(form.get("pin")||""));
    if(!result.headers)return reply({error:result.error},400);
    return redirect("/packing",{headers:result.headers});
  }
  if(intent==="lock"){
    return redirect("/packing",{headers:await lockPacking(request,device)});
  }
  const identity=await packingIdentity(request,device);
  if(!identity)return redirect("/packing",{headers:noStoreHeaders()});
  if(["staffAdd","staffPin","staffDisable"].includes(intent)){
    if(!isManager(identity))return reply({error:"Access denied."},403);
    const result=await staffAction(identity,form);
    return reply({...result,revision:Date.now()},result.error?400:200);
  }
  const rework=["reworkCancel","reworkClaim","reworkRelease","reworkPrint","reworkScan","reworkSent","reworkError"].includes(intent);
  const operation=["closeDay","acsGenerate","acsPrintList","genikiFinalize","historyReprint","voucherCopy","voucherCancel"].includes(intent);
  if(!operation&&!rework&&!["parkReview","resumeReview","assign","skip","releaseBatch","complete","recover","release","reprint","label"].includes(intent))return reply({error:"Action not allowed."},400);
  // Never trust an operator or shop supplied by a tablet.
  form.set("employee",identity.employee.id);
  try{
    const admin=await packingAdmin(identity);
    if(intent==="reworkCancel")return reply(await cancelRework(admin,identity,form));
    return reply(rework?await reworkAction(admin,identity,form):operation?await operationsAction(admin,identity,form):await packingAction(admin,identity.shop,form,{defer:true}));
  }catch(e){return reply({error:String(e.message||"Packing request failed.")},400);}
}
function LoginScreen({mode,deviceName}){
  const tr=useTranslation();
  const actionData=useActionData();
  const navigation=useNavigation();
  const submit=useSubmit();
  const [pin,setPin]=useState("");
  const [settings,showSettings]=useState(false),[saved,setSaved]=useState(false);
  const el=useStationLanguage()==="el";
  const busy=navigation.state!=="idle";
  useEffect(()=>{if(actionData?.error)setPin("");},[actionData]);
  function digit(value){
    if(busy||pin.length===4)return;
    if(!pin.length)unlockStationAudio();
    setSaved(false);const next=pin+value;setPin(next);
    if(next.length===4)submit({intent:"login",pin:next},{method:"post",action:"/packing"});
  }
  return <main className="pw-login"><div className="pw-card">
    {mode==="pin"&&settings?<RetailSettings exit={ok=>{showSettings(false);setSaved(ok)}}/>:<>
    {mode==="pin"&&<button type="button" disabled={busy} className="rs-gear" aria-label={el?"Ρυθμίσεις":"Settings"} onClick={()=>{setPin("");setSaved(false);showSettings(true)}}>⚙︎</button>}
    {saved&&<p role="status">{el?"Οι ρυθμίσεις αποθηκεύτηκαν":"Settings saved"}</p>}
    <LanguagePicker/><div className="pw-brand"><img src="/packing-logo?v=2" width={420} height={209} alt="MINE Perfume Lab"/><span>{tr("PACKING STATION")}</span></div>
    {mode==="pair"?<>
      <h1>{tr("Authorize this tablet")}</h1><p>{tr("Open Courier App → Employees and tablets on Shopify and create a pairing code for this device.")}</p>
      <Form method="post" className="pw-pair"><input type="hidden" name="intent" value="pair"/><label>{tr("One-time pairing code")}<input name="code" autoComplete="off" autoCapitalize="characters" spellCheck={false} required maxLength={30} placeholder="XXXXX-XXXXX-XXXXX-XXXXX"/></label><button disabled={busy}>{busy?tr("Connecting…"):tr("Authorize tablet")}</button></Form>
    </>:mode==="pin"?<>
      <p className="pw-device">✓ {deviceName}{tr(" · Authorized")}</p>
      <h1>{tr("Enter your PIN")}</h1><p>{tr("Use your personal four-digit PIN.")}</p>
      <div className="pw-dots" aria-label={pin.length+tr(" of 4 digits entered")}>{Array.from({length:4},(_,i)=><span key={i} className={i<pin.length?"filled":""}/>)}</div>
      <div className="pw-keypad">{["1","2","3","4","5","6","7","8","9","clear","0","delete"].map(k=><button type="button" key={k} className={k.length>1?"pw-key-secondary":""} disabled={busy} aria-label={k==="delete"?tr("Delete last digit"):k==="clear"?tr("Clear PIN"):k} onClick={()=>k==="delete"?setPin(p=>p.slice(0,-1)):k==="clear"?setPin(""):digit(k)}>{k==="delete"?"⌫":k==="clear"?tr("Clear"):k}</button>)}</div>
      <p role="status">{busy?tr("Signing in…"):tr("Sign in to your packing queue.")}</p>
    </>:<>
      <h1>{tr("Connection unavailable")}</h1><p>{tr("Ask your administrator to open the Courier App in Shopify, then try again.")}</p><a className="pw-retry" href="/packing">{tr("Try again")}</a><Form method="post"><input type="hidden" name="intent" value="lock"/><button type="submit">{tr("Lock station")}</button></Form>
    </>}
    {actionData?.error&&<p role="alert" className="pw-error">{tr(actionData.error)}</p>}
  </>}</div></main>;
}
export default function PackingWeb(){
  return <LanguageProvider><StationPage/></LanguageProvider>;
}
function StationPage(){
  const tr=useTranslation();
  const page=useLoaderData();
  const language=useStationLanguage();
  const navigation=useNavigation();
  useEffect(()=>{if(language==="el"&&page.mode==="active")loadGreekVoice()},[language,page.mode]);
  const loginPending=useRef(false);
  useEffect(()=>{
    // Keep only the intent, never the PIN. A successful login redirects to the active station.
    if(navigation.state==="submitting"){
      loginPending.current=page.mode==="pin"&&navigation.formData?.get("intent")==="login";
    }else if(navigation.state==="idle"&&loginPending.current){
      loginPending.current=false;
      if(page.mode==="active")welcomeStation(language,page.employee);
    }
  },[navigation.state,navigation.formData,page.mode,language,page.employee]);
  useEffect(()=>{
    if(page.mode==="pin")prepareStationVoice();
    if(page.mode==="pin"&&isAndroid()&&supported())warmPrinter().catch(()=>{});
  },[page.mode]);
  const revalidator=useRevalidator();
  const restoring=usePackingSessionRestore(page.mode,revalidator.revalidate);
  useEffect(()=>{
    const refresh=()=>{if(document.visibilityState==="visible")revalidator.revalidate();};
    const restored=event=>{if(event.persisted)refresh();};
    document.addEventListener("visibilitychange",refresh);
    window.addEventListener("pageshow",restored);
    return ()=>{document.removeEventListener("visibilitychange",refresh);window.removeEventListener("pageshow",restored);};
  },[revalidator.revalidate]);
  useEffect(()=>{
    // This service worker never caches orders, credentials or customer data.
    if("serviceWorker" in navigator)navigator.serviceWorker.register("/packing-sw.js",{scope:"/packing"}).catch(()=>{});
  },[]);
  useEffect(()=>{
    if(page.mode!=="active"||!(["overview","rework"].includes(page.view)||(page.view==="packing"&&!page.own?.length)))return;
    const timer=setInterval(()=>{if(document.visibilityState==="visible"&&revalidator.state==="idle")revalidator.revalidate();},20000);
    return ()=>clearInterval(timer);
  },[page.mode,page.view,page.own?.length,revalidator.state,revalidator.revalidate]);
  if(restoring)return <main className="pw-login"><div className="pw-card"><h1>{tr("Checking saved tablet access…")}</h1><p role="status">{tr("Restoring this tablet’s existing session before requesting a new pairing code.")}</p></div></main>;
  return page.mode==="active"?<><PrinterPanel voice={page.view==="voice"} settings={page.view==="printer"||page.view==="voice"}/>{["printer","voice"].includes(page.view)?null:page.manager&&["staff","performance"].includes(page.view)?<StationAdmin key={page.view}/>:page.view==="packing"?<PackingStation key={page.employee.id} standalone/>:<PackingOperations key={page.employee.id+":"+page.view}/>}</>:<LoginScreen key={page.mode} mode={page.mode} deviceName={page.deviceName}/>;
}





