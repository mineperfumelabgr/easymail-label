import {canPark} from "../services/packing-review";
import ParcelPrintActions from "./ParcelPrintActions";
import {useParcelPreview} from "./useParcelPreview";
import {fetchQR} from "../services/packing-qr";
import GiftPicker from "./GiftPicker";
import OrderShelf from "./OrderShelf";
import ScanSequence from "./ScanSequence";
import {packedContents} from "../services/reopened-order";
import {ProductHelp} from "./ProductLabels";
import AssignmentDialog from "./AssignmentDialog";
import {createPortal} from "react-dom";
import "../styles/scan-feedback.css";
import {useTranslation,useStationLanguage} from "../components/Language";
import {sound,useWork,stopScanVoice,announceStep} from "../services/station-feedback";
import {pickupCode} from "../services/packing-metrics";
import {scanLabel} from "../services/packing-station";
import {printShippingPdf,printerSettings,printerInfo,supported,isAndroid,warmPrinter} from "../services/bluetooth-printer.client";
function SamplesPhoto(){
  const tr=useTranslation();
  return <img src="/packing-guide/samples-2ml.webp" alt={tr("Complimentary samples")+" · 2 ml"}
    width={90} height={90} style={{display:"block",width:90,height:90,flexShrink:0,objectFit:"cover",objectPosition:"center 84%",borderRadius:12}}/>;
}
function WishesPhoto(){
  const tr=useTranslation();
  return <img src="/packing-guide/wishes-white.webp" alt={tr("Handwritten wishes card")}
    width={800} height={1067}
    style={{display:"block",width:"min(100%, clamp(182px,31.2dvh,319px))",margin:"0 auto",height:"auto",aspectRatio:"1.3",objectFit:"cover",borderRadius:12}}/>;
}
function OptionalSamples({task,blocked,confirm,children,enabled=true}){
  const [open,toggle]=useState(false);
  const el=task.language==="el";
  if(!enabled)return children;
  if(!open)return <>
    <button className="ps-secondary" type="button" disabled={blocked} onClick={()=>toggle(true)}>
      {el?"+ Προσθήκη δωρεάν δειγμάτων":"+ Add complimentary samples"}
    </button>
    {children}
  </>;
  return <section className="ps-manual-step ps-manual-active">
    <div className="ps-manual-head"><SamplesPhoto/><h3>{el?"Δωρεάν δείγματα":"Complimentary samples"}</h3></div>
    <GiftPicker session={task.session} count={0} el={el} blocked={blocked} confirm={confirm}/>
    <button className="ps-secondary" type="button" disabled={blocked} onClick={()=>toggle(false)}>
      {el?"Συνέχεια χωρίς δείγματα":"Continue without samples"}
    </button>
  </section>;
}

function Finish({task}){
  const tr=useTranslation();
  const {done,set,note,samples}=task;
  if(done.note!==note&&note)return <section className="ps-note ps-note-active"><h3>{tr("Order notes")}</h3><p>{note}</p><button onClick={()=>set({note})}>{tr("Confirm notes read & followed")}</button></section>;
  if(!done.wishes)return <section className="ps-manual-step ps-wishes ps-manual-active">
      <div className="ps-manual-head"><div className="ps-manual-icon"><PsIcon name="note" size={25}/></div><div><p className="ps-eyebrow">{tr("NEXT ACTION")}</p><h3>{tr("Write the wishes card")}</h3><p>{tr("Use the customer name in the top bar. Write the personal message and place the card inside the ")}{tr("parcel")}.</p></div></div>
      <WishesPhoto/>
      <button type="button" onClick={()=>set({wishes:true})}>{tr("Confirm wishes card written & added")}</button>
    </section>;
  if(samples&&done.samples!==samples)return <section className="ps-manual-step ps-manual-active">
    <div className="ps-manual-head"><SamplesPhoto/><div><p className="ps-eyebrow">{tr("NEXT ACTION")}</p><h3>{tr("Complimentary samples")} · {samples}+</h3><p>{tr("No barcode required.")}</p></div></div>
    <GiftPicker session={task.session} count={samples} el={task.language==="el"} confirm={giftNames=>set({samples,giftNames})}/>
  </section>;
  if(!done.flyer){
    const flyer=<section className="ps-manual-step ps-manual-active">
      <div className="ps-manual-head"><div className="ps-manual-icon"><PsIcon name="gift"/></div><div><h3>{tr("Scent the package")}</h3><p>{tr("Add the MINE story flyer.")}</p></div></div>
      <img src="/packing-guide/mine-flyer-mist.webp" alt={tr("Scent the package")+" · "+tr("Add the MINE story flyer.")}
        width={660} height={880} style={{display:"block",width:"min(100%, clamp(180px,32dvh,320px))",margin:"0 auto",height:"auto",aspectRatio:"1",objectFit:"cover",objectPosition:"center 40%",borderRadius:12}}/>
    <button type="button" onClick={()=>set({flyer:true})}>{tr("Package scented & flyer added")}</button>
  </section>;
    return samples||done.giftNames?.length?flyer:
      <OptionalSamples task={task} confirm={giftNames=>set({samples:0,giftNames})}>{flyer}</OptionalSamples>;
  }
  return null;
}
import { useState, useRef, useEffect, useId } from "react";
import { Form, Link, useLoaderData, useNavigate, useFetcher } from "react-router";
import {ShippingLabelPrint} from "./BluetoothShippingLabel";
import {OperationsNav} from "./PackingOperations";
import {ProductPackagingGuide} from "./ProductPackagingGuide";
import { scanGuidedProduct, nextPackingLine, packingChecklist, allVerified, giftSampleCount, manualProduct, manualReasons, nextPickupDay } from "../services/packing-station";
import "../styles/packing-station.css";

function PsIcon({name,size=20}){
  const tr=useTranslation();
  const paths={
    box:<><path d="M3 7l9-4 9 4v10l-9 4-9-4z"/><path d="M3 7l9 5 9-5M12 12v9M7.5 5l9 5"/></>,
    user:<><circle cx="12" cy="8" r="3.5"/><path d="M4.5 21v-2a7.5 7.5 0 0115 0v2"/></>,
    scan:<><path d="M8 3H4a1 1 0 00-1 1v4m13-5h4a1 1 0 011 1v4M3 16v4a1 1 0 001 1h4m13-5v4a1 1 0 01-1 1h-4M7 8v8m3-8v8m4-8v8m3-8v8"/></>,
    check:<path d="M5 12l4 4L19 6"/>,
    arrow:<path d="M4 12h15m-6-6 6 6-6 6"/>,
    refresh:<><path d="M20 11a8 8 0 00-14-5L3 9m0-5v5h5m-4 4a8 8 0 0014 5l3-3m0 5v-5h-5"/></>,
    print:<><path d="M6 9V3h12v6M6 17H3V9h18v8h-3M6 14h12v7H6zM17 11h1"/></>,
    note:<><path d="M4 3h16v13l-5 5H4zM15 21v-5h5M8 8h8M8 12h5"/></>,
    gift:<><rect x="3" y="7" width="18" height="4" rx="1"/><path d="M5 11v10h14V11M12 7v14M12 7H8a2.5 2.5 0 112.5-2.5L12 7zm0 0h4a2.5 2.5 0 10-2.5-2.5L12 7z"/></>,
    settings:<><path d="M4 6h16M4 12h16M4 18h16"/><circle cx="8" cy="6" r="2" fill="currentColor"/><circle cx="16" cy="12" r="2" fill="currentColor"/><circle cx="10" cy="18" r="2" fill="currentColor"/></>,
    skip:<><path d="M5 5l10 7-10 7zM19 5v14"/></>,
    alert:<><path d="M12 3L2 21h20zM12 9v5M12 17v.5"/></>,
    list:<><path d="M9 6h11M9 12h11M9 18h11M4 6h.1M4 12h.1M4 18h.1"/></>,
  };
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{paths[name]||paths.box}</svg>;
}
function CountryName({country}){
  const tr=useTranslation();
  return <span className="ps-country">{({GR:tr("Greece"),CY:tr("Cyprus"),BG:tr("Bulgaria")})[country]||country||"—"}</span>;
}
function OrderThumbnails({preview}){
  const tr=useTranslation();
  if(!preview?.items?.length)return null;
  return <div className="ps-order-thumbnails" aria-label={preview.items.map(p=>p.title+" "+(p.variant||"")+" × "+p.quantity).join(", ")+(preview.more?tr(", more products"):"")}>
    {preview.items.map((p,i)=><span className="ps-thumb" key={i} title={p.title+" "+(p.variant||"")}>{p.image?<img src={p.image} alt="" loading="lazy" decoding="async"/>:<PsIcon name="box" size={20}/>}</span>)}{preview.more&&<span className="ps-thumb-more" aria-label={tr("More products")}>+</span>}
  </div>;
}
function PaymentChip({cod,financialStatus}){
  const tr=useTranslation();
  const paid=financialStatus==="PAID";
  return <span className={"ps-chip "+(cod?"ps-chip-cod":paid?"ps-chip-paid":"ps-chip-neutral")}>{cod?tr("COD"):paid?tr("PAID"):tr("CHECK PAYMENT")}</span>;
}
function TouchStepper({label,value,min,max,step=1,onChange,disabled=false}){
  const tr=useTranslation();
  const precision=step<1?2:0;
  const number=Number(value);
  function adjust(direction){
    const next=Math.min(max,Math.max(min,(Number.isFinite(number)?number:min)+direction*step));
    onChange(String(Number(next.toFixed(precision))));
  }
  return <div className="ps-field"><span>{label}</span><div className="ps-touch-stepper">
    <button type="button" className="ps-secondary" aria-label={tr("Decrease ")+label} disabled={disabled||number<=min} onClick={()=>adjust(-1)}>−</button>
    <input aria-label={label} type="text" inputMode={precision?"decimal":"numeric"} value={value} disabled={disabled} onChange={e=>{const v=e.target.value.replace(",",".");if(/^\d*(\.\d{0,2})?$/.test(v)&& (precision||!v.includes(".")))onChange(v);}} onBlur={()=>{if(!Number.isFinite(Number(value))||Number(value)<min||Number(value)>max)onChange(String(Math.min(max,Math.max(min,Number(value)||min))));}}/>
    <button type="button" className="ps-secondary" aria-label={tr("Increase ")+label} disabled={disabled||number>=max} onClick={()=>adjust(1)}>+</button>
  </div></div>;
}
function Steps({stage,pickup=false}){
  const tr=useTranslation();
  return <div className="ps-steps" aria-label={tr("Packing workflow")}>{[tr("Select orders"),tr("Pack & scan"),pickup?tr("Ready for pickup"):tr("Verify label")].map((label,i)=><div key={label} className={i===stage?"ps-step active":i<stage?"ps-step done":"ps-step"} aria-current={i===stage?"step":undefined}><span>{i<stage?<PsIcon name="check" size={14}/>:i+1}</span><strong>{label}</strong></div>)}</div>;
}

function ReworkBadge(){
  const tr=useTranslation();return <span className="ps-rw">{tr("REWORK")}</span>}
function QueueItems({row,current}){
  const tr=useTranslation();
  const request=useFetcher();
  const items=current?.length?current:request.data?.items;
  const anchor=useRef(null);
  const load=request.load;
  useEffect(()=>{
    if(items||request.data||request.state!=="idle")return;
    const observer=new IntersectionObserver(entries=>{
      if(!entries.some(entry=>entry.isIntersecting))return;
      observer.disconnect();
      load("/packing?queueItems="+encodeURIComponent(row.id));
    });
    observer.observe(anchor.current);
    return ()=>observer.disconnect();
  },[row.id,items,request.data,request.state,load]);
  return <div className="ps-contents" ref={anchor} aria-label={tr("Products ")+row.orderName}>
    {items?.map((i,n)=><div className="ps-queue-product" key={n}>
      <img src={i.image||"/packing-icon?size=192"} alt="" width="42" height="48" loading="lazy"/>
      <div><strong>{i.title}</strong><div>{i.variantTitle} × {i.quantity}</div></div>
    </div>)}
    {!items&&<small>{tr(request.data?.error)||tr("Loading…")}</small>}
  </div>;
}
function PackingProgress({task,packed}){
  const el=task.language==="el", done=task.done;
  return <div className="ps-packed-steps">
    <strong>✓ {el?"Προϊόντα":"Products"}</strong>
    {(packed||done.wishes)&&<span>✓ {el?"Κάρτα":"Wishes card"}</span>}
    {!!(done.giftNames?.length||task.samples)&&(packed||done.samples===task.samples)&&<span>✓ {el?"Δείγματα":"Samples"} × {done.giftNames?.length||task.samples}</span>}
    {(packed||done.flyer)&&<span>✓ {el?"Άρωμα & φυλλάδιο":"Scent & flyer"}</span>}
  </div>;
}

function RecentOrders({session,el}){
  const {data,load,state}=useFetcher();
  useEffect(()=>{load("/packing?history="+encodeURIComponent(session))},[session,load]);
  const orders=data?.session===session?data.orders:null;
  return <div className="ps-history" id="ps-history">
    <strong>{el?"Τελευταίες 5 παραγγελίες":"Last 5 previous orders"}</strong>
    {!data||state==="loading"&&!orders?<p>{el?"Φόρτωση…":"Loading…"}</p>:
      !orders?<p role="alert">{el?"Μη διαθέσιμο ιστορικό":"Order history unavailable"}</p>:
      !orders.length?<p>{el?"Δεν βρέθηκαν προηγούμενες παραγγελίες":"No previous orders found"}</p>:
      orders.map(o=><div key={o.name}>
        <strong>{o.name} · {new Date(o.date).toLocaleDateString(el?"el-GR":"en-GB",{timeZone:"Europe/Athens"})}</strong>
        <ul>{o.items.map((item,i)=><li key={i}>{item.quantity} × {item.title}{item.variant?" · "+item.variant:""}</li>)}</ul>
        {!o.items.length&&<small>{el?"Χωρίς προϊόντα":"No remaining products"}</small>}
        {o.more&&<small>{el?"Πρώτες 50 γραμμές":"First 50 lines shown"}</small>}
      </div>)}
  </div>;
}

function CurrentOrderBar({order,pending,codOverride,total,session,language}){
  const [open,setOpen]=useState(false);
  const tr=useTranslation();
  const tags=(order?.tags||[]).filter(tag=>String(tag).trim().toUpperCase()!=="COD");
  const note=String(order?.note||"").trim();
  const [noteHidden,setNoteHidden]=useState(false);
  function toggleNote(hidden){
    setNoteHidden(hidden);
    // The operator can dismiss or reopen notes without losing scanner readiness.
    document.querySelector(".ps-guided-scan input:not(:disabled)")?.focus({preventScroll:true});
  }
  const cod=codOverride&&order&&codOverride.orderId===order.id?codOverride.enabled:!!order?.cod?.enabled;
  return <div className="ps-sticky-order"><section className={"ps-order-strip "+(order?.pickup?"ps-pickup-strip":"")} aria-label={tr("Current order")} aria-live="polite">
    <div className="ps-sticky-main"><strong className="ps-sticky-number">{order?.name||pending?.orderName}</strong>{session?<button type="button" className="ps-sticky-name ps-history-toggle" aria-expanded={open} aria-controls={open?"ps-history":undefined} onClick={()=>{
      setOpen(!open);
      if(open)document.querySelector(".ps-guided-scan input:not(:disabled),.ps-inline-label input:not(:disabled)")?.focus({preventScroll:true});
    }}><span>{order?.customerName||order?.recipient||tr("Customer name unavailable")}</span><span aria-hidden="true">{open?"▴":"▾"}</span></button>:<strong className="ps-sticky-name">{order?.customerName||order?.recipient||tr("Customer name unavailable")}</strong>}{order?.rework&&<ReworkBadge/>}<span className="ps-sticky-country">{order?.country||"—"}</span>{order?.pickup&&<span className="ps-chip ps-pickup-chip">{tr("STORE PICKUP")}</span>}<PaymentChip cod={cod} financialStatus={order?.financialStatus}/>{order?.test&&<span className="ps-chip ps-chip-cod">{tr("TEST")}</span>}</div>
    {session&&open&&<RecentOrders session={session} el={language==="el"}/>}
    {(tags.length>0||(order?.recipient&&order?.customerName&&order.recipient!==order.customerName))&&<div className="ps-sticky-details">{order?.recipient&&order?.customerName&&order.recipient!==order.customerName&&<span className="ps-sticky-recipient">{tr("Recipient: ")}{order.recipient}</span>}{tags.map(tag=><span className="ps-tag" key={tag}>{tag}</span>)}</div>}
  </section>
    {note&&!pending&&(noteHidden?<button type="button" className="ps-note-reopen" onClick={()=>toggleNote(false)}><PsIcon name="note" size={16}/>{tr(" Show order notes")}</button>:<section className="ps-sticky-note" aria-label={tr("Order notes")}><PsIcon name="alert" size={20}/><div className="ps-sticky-note-content"><strong>{tr("ORDER NOTES")}</strong><p>{note}</p></div><button type="button" className="ps-note-dismiss" aria-label={tr("Dismiss order notes banner")} onClick={()=>toggleNote(true)}>×</button></section>)}
  </div>;
}
function ScanFeedback({notice,onConfirm}){
  const tr=useTranslation();
  const dialog=useRef(null),title=useRef(null),id=useId();
  useEffect(()=>{
    if(!notice.error)return;
    const node=dialog.current;
    node.showModal();
    // A scanner sends Enter after every code. Keep focus off the confirmation button.
    title.current.focus({preventScroll:true});
    return ()=>node.close();
  },[notice]);
  if(!notice.error)return createPortal(
    <div className="mine-scan-toast" role="status" aria-atomic="true">
      <PsIcon name="check" size={54}/>
      <strong>{tr("Correct product")}</strong>
      <span>{notice.product}</span>
    </div>,document.body);
  return <dialog ref={dialog} className="mine-scan-error" role="alertdialog" aria-labelledby={id} aria-describedby={id+"-detail"}
    onCancel={e=>e.preventDefault()}>
    <PsIcon name="alert" size={52}/>
    <h2 id={id} ref={title} tabIndex={-1}>{tr(notice.heading||"Incorrect product")}</h2>
    <div id={id+"-detail"}>
      <p>{notice.text}</p>
      <p className="mine-scan-expected">{tr(notice.expected||"Expected product")}<br/><strong>{notice.product}</strong></p>
      <p>{tr(notice.instruction||"Remove the incorrect or extra item before continuing.")}</p>
    </div>
    <button type="button" onClick={onConfirm}>{tr(notice.confirm||"Item removed — Continue scanning")}</button>
  </dialog>;
}

function Scanner({order,lines,employees,warning,index,total,today,onSkip,fetcher,employee,onCodChange,task}){
  const tr=useTranslation();
  const language=useStationLanguage();
  useEffect(()=>{
    try{window.speechSynthesis?.getVoices();}catch{/* optional on older tablets */}
    return stopScanVoice;
  },[language]);
  const reopened=!!(task.station&&order.voucherChoice&&!order.pickup&&!order.rework);
  const [mode,setMode]=useState(reopened?"choose":"scan");
  const packed=reopened&&mode==="packed", choosing=reopened&&mode==="choose";
  const el=language==="el";
  const [counts,setLocalCounts]=useState({});
  function setCounts(next){setLocalCounts(next);task.reportProgress(next)}
  useEffect(()=>()=>task.reportProgress({}),[task.session]);
  const [checks,setChecks]=useState([]);
  const [manualOpen,setManualOpen]=useState(false);
  const [manualReason,setManualReason]=useState("");
  const [taking,setTaking]=useState(false);
  const busy=taking||fetcher.state!=="idle";
  const [raw,setRaw]=useState("");
  const [notice,setNotice]=useState(null);
  const [shipping,setShipping]=useState({carrier:order.carrier,pickupDate:order.pickupDate||today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"});
  const [skipOpen,setSkipOpen]=useState(false);
  const skipDialog=useRef(null);
  useEffect(()=>{const dialog=skipDialog.current;if(skipOpen&&dialog&&!dialog.open)dialog.showModal();else if(!skipOpen&&dialog?.open)dialog.close();},[skipOpen]);
  const [acknowledgedNote,setAcknowledgedNote]=useState(null);
  const [giftNames,setGiftNames]=useState([]);
  const [confirmedSamples,setConfirmedSamples]=useState(0);
  const [wishesConfirmed,setWishesConfirmed]=useState(false);
  const note=String(order.note||"").trim();
  const noteConfirmed=!note||acknowledgedNote===note;
  const samples=giftSampleCount(lines);
  const samplesConfirmed=!samples||confirmedSamples===samples;
  const codEnabled=order.country==="GR"&&(shipping.cod==="yes"||(shipping.cod==="auto"&&order.cod.enabled));
  const patchShipping=(key,value)=>setShipping(s=>({...s,[key]:value}));
  useEffect(()=>{onCodChange({orderId:order.id,enabled:codEnabled});},[order.id,codEnabled,onCodChange]);
  const input=useRef(null), nextAction=useRef(null);
  const activeLine=nextPackingLine(lines,counts);
  const verified=lines.reduce((n,line)=>n+(counts[line.id]||0),0);
  const required=lines.reduce((n,line)=>n+line.quantity,0);
  const early=task.station&&task.direct&&!order.rework&&!order.pickup&&!order.test&&!order.voucherChoice&&/^#?WB-[1-9]\d{0,14}$/.test(order.name);
  const canStart=(!early||noteConfirmed)&&mode==="scan"&&!!employee&&fetcher.state==="idle"&&!warning&&!!activeLine&&verified===0&&!notice?.error&&!manualOpen&&!skipOpen;
  useEffect(()=>{
    if(!canStart)return;
    const timer=setTimeout(()=>sound("prompt",language,1,order.pickup?"Pickup":undefined,activeLine),0);
    return ()=>clearTimeout(timer);
  },[canStart,language,order.id,order.pickup,activeLine?.id]);
  const productsComplete=allVerified(lines,counts,true);
  const [flyer,setFlyer]=useState(false);
  const step=productsComplete&&noteConfirmed&&!wishesConfirmed?"wishes":packingChecklist({productsComplete,noteConfirmed,samplesConfirmed,wishesConfirmed});

  const stage=early&&!noteConfirmed?"notes":early&&productsComplete?"prepare":choosing?"choose":packed?"shipping":step==="shipping"&&!flyer?"flyer":step;
  useEffect(()=>{
    if(stage==="prepare"||stage==="choose"||stage==="products"||warning||!employee)return;
    const prompt=order.pickup?({wishes:"pickupWishes",flyer:"pickupFlyer",shipping:"bag"}[stage]||stage):stage;
    const timer=setTimeout(()=>announceStep(language,prompt,samples),notice?850:35);
    return ()=>clearTimeout(timer);
  },[stage,language,samples,order.id,order.pickup,warning,employee?.id]);
  const complete=stage==="shipping"&&!notice?.error;
  const validShipping=order.rework||order.pickup||order.voucherChoice?.mode==="reuse"||["ACS","Geniki"].includes(shipping.carrier)&&shipping.pickupDate>=today&&Number.isInteger(Number(shipping.pieces))&&Number(shipping.pieces)>=1&&Number(shipping.pieces)<=5&&Number(shipping.weight)>0&&(!codEnabled||Number(shipping.amount)>0);

  useEffect(()=>{
    if(!employee||warning||busy||notice?.error||skipOpen||manualOpen)return;
    const target=stage==="products"?input.current:nextAction.current;
    if(target){
      target.focus({preventScroll:true});
      const rect=target.getBoundingClientRect();
      const stickyBottom=document.querySelector(".ps-sticky-order")?.getBoundingClientRect().bottom||0;
      if(rect.top<Math.max(0,stickyBottom)+12||rect.bottom>window.innerHeight-110)target.scrollIntoView({block:"center",behavior:"auto"});
    }
    if(stage!=="products"||!target)return;
    // Restore focus after navigation and tablet wake without interrupting other controls.
    let frame;
    function restore(){
      if(document.hidden||!target.isConnected||target.disabled||input.current!==target)return;
      if(document.activeElement===document.body||document.activeElement===document.documentElement)
        target.focus({preventScroll:true});
    }
    function schedule(){
      cancelAnimationFrame(frame);
      frame=requestAnimationFrame(restore);
    }
    schedule();
    const retry=setTimeout(restore,300);
    window.addEventListener("focus",schedule);
    window.addEventListener("pageshow",schedule);
    document.addEventListener("visibilitychange",schedule);
    target.addEventListener("blur",schedule);
    return ()=>{
      clearTimeout(retry);
      cancelAnimationFrame(frame);
      window.removeEventListener("focus",schedule);
      window.removeEventListener("pageshow",schedule);
      document.removeEventListener("visibilitychange",schedule);
      target.removeEventListener("blur",schedule);
    };
  },[employee,warning,busy,notice?.error,skipOpen,stage,activeLine?.id,manualOpen,verified,order.id]);
  useEffect(()=>{
    if(!notice||notice.error||notice.manual)return;
    const timer=setTimeout(()=>setNotice(current=>current===notice?null:current),1300);
    return ()=>clearTimeout(timer);
  },[notice]);
  function scan(e){
    e.preventDefault();
    if(busy||!employee||warning||notice?.error||manualOpen||!raw.trim())return;
    const r=scanGuidedProduct(lines,counts,raw);
    const product=[activeLine.title,activeLine.variantTitle].filter(Boolean).join(" · ");
    if(r.error){setNotice({error:true,product,text:tr(r.error)});task.work.wrong();sound("wrong",language);}
    else {setCounts(r.counts);setChecks(old=>[...old,{type:"scan",code:raw.trim()}]);setNotice({error:false,product});sound(allVerified(lines,r.counts,true)?"last":"item",language,verified+1<required?verified+2:null,undefined,nextPackingLine(lines,r.counts));}
    setRaw("");input.current?.focus();
  }
  function confirmManual(){
    if(!manualOpen||!activeLine||busy||warning||notice?.error)return;
    const result=manualProduct(lines,counts,activeLine.id,manualReason);
    if(result.error)return;
    setCounts(result.counts);setChecks(old=>[...old,{type:"manual",id:activeLine.id,reason:manualReason}]);
    setNotice({error:false,manual:true,text:tr("Manually verified · ")+activeLine.title+" · "+tr(manualReasons[manualReason])});
    setManualOpen(false);setManualReason("");setRaw("");sound(allVerified(lines,result.counts,true)?"last":"item",language,verified+1<required?verified+2:null,undefined,nextPackingLine(lines,result.counts));
  }
  const [pickupStatus,report]=useState(""),[sending,sendLabel]=useState(false),[code,change]=useState("");
  const pickupInput=useRef(null);
  const pickup=task.station&&order.pickup;
  useEffect(()=>{if(complete&&pickup&&!sending&&!busy)pickupInput.current?.focus()},[complete,pickup,sending,busy]);
  async function printPickup(){
    if(sending||busy)return;
    sendLabel(true);report(tr("Preparing pickup label…"));
    try{
      await printShippingPdf(null,{...printerSettings(),compression:"raw"},report,{pickup:{...order,date:today}});
      report(tr("Label sent · Attach it to the bag and scan the barcode."));
    }catch(e){report(e.message);sound("error");}finally{sendLabel(false);}
  }
  const started=useRef(false);
  function prepare(){
    if(started.current||busy||warning||!validShipping||stage!=="prepare")return;
    started.current=true;
    task.started.current={id:task.session,time:performance.now()};
    task.set({note,finishing:true});
    fetcher.submit({...shipping,intent:"complete",early:"yes",sessionId:task.session,orderId:order.id,employee,note,checks:JSON.stringify(checks)},{method:"post"});
  }
  useEffect(()=>{
    if(!started.current&&stage==="prepare"&&validShipping&&!busy&&!warning)prepare();
  },[stage,busy,warning,validShipping]);
  function submitPacking(){
    if(!complete||!validShipping||!employee||warning||busy)return;
    if(pickup&&code.trim()!==pickupCode(order.id)){
      sound("wrong");task.work.wrong();report(tr("Wrong pickup label. Check the order and scan again."));change("");pickupInput.current?.focus();return;
    }
    const data=new FormData();
    for(const [key,value] of Object.entries({...task.work.fields(),pickupBarcode:code,...shipping,intent:order.rework?"reworkPrint":"complete",reworkId:order.rework||"",orderId:order.id,employee,flyer:flyer?"yes":"no",note:acknowledgedNote||"",samples:String(confirmedSamples),wishes:wishesConfirmed?"yes":"no"}))data.set(key,value);
    data.set("checks",JSON.stringify(checks));
    if(giftNames.length&&!packed)data.set("giftNames",JSON.stringify(giftNames));
    if(packed){
      data.set("alreadyPacked","yes");
      data.set("packedSession",task.session);
      data.set("packedContents",packedContents(lines));
      data.set("note",note);
    }
    fetcher.submit(data,{method:"post"});
  }
  if(stage==="prepare"&&validShipping&&!warning&&(busy||!fetcher.data?.error))return null;
  return <section className={"ps-panel ps-work-panel "+(order.pickup?"ps-pickup-work":"")} aria-label={tr("Current order")}>
    {notice&&!notice.manual&&<ScanFeedback notice={notice} onConfirm={()=>setNotice(null)}/>}
    {order.pickup&&<div className="ps-pickup-banner"><PsIcon name="box"/> <div><strong>{tr("Store pickup")}</strong><small>{tr("Prepare the shopping bag for collection. No courier label is required.")}</small></div></div>}{warning&&<p role="alert" className="ps-feedback ps-error">{tr(warning)}</p>}

    {(!early||!productsComplete||!validShipping||!!fetcher.data?.error)&&!choosing&&!busy&&!order.rework&&!order.pickup&&order.voucherChoice?.mode!=="reuse"&&<details className="ps-options">
      <summary><span className="ps-summary-icon"><PsIcon name="settings"/></span><span className="ps-summary-text"><strong>{tr("Shipping settings")}</strong><small>{shipping.carrier||tr("Choose courier")} · {shipping.pickupDate} · {codEnabled?tr("COD €")+shipping.amount:tr("No collection")} · {shipping.pieces}{tr(" parcel(s)")}</small></span><span className="ps-touch-expand" aria-hidden="true"></span></summary>
      <div className="ps-option-grid">
        <label className="ps-field">{tr("Courier")}<select value={shipping.carrier} onChange={e=>patchShipping("carrier",e.target.value)}><option value="">{tr("Choose courier")}</option><option>ACS</option><option>Geniki</option></select></label>
        <label className="ps-field">{tr("Pickup date")}<input type="date" min={today} value={shipping.pickupDate} onChange={e=>patchShipping("pickupDate",e.target.value)}/></label>
        <fieldset className="ps-cod-choice"><legend>{tr("Cash on delivery")}</legend><div className="ps-segmented">{[["auto",tr("Auto")],["yes",tr("Add COD")],["no",tr("No collection")]].map(([value,label])=><button type="button" key={value} aria-pressed={shipping.cod===value} disabled={busy||order.country!=="GR"} className="ps-secondary" onClick={()=>patchShipping("cod",value)}>{label}</button>)}</div><small>{order.country!=="GR"?tr("COD is available for Greece only."):shipping.cod==="auto"?tr("Shopify determines the amount automatically."):shipping.cod==="yes"?tr("Enter the amount to collect below."):tr("No amount will be collected by the courier.")}</small></fieldset>
        {codEnabled&&<label className="ps-field">{tr("Collect (€)")}<input type="number" inputMode="decimal" min=".01" step=".01" value={shipping.amount} onChange={e=>setShipping(s=>({...s,amount:e.target.value,cod:"yes"}))}/></label>}
        <TouchStepper label={tr("Parcels")} value={shipping.pieces} min={1} max={5} onChange={v=>patchShipping("pieces",v)} disabled={busy}/>
        {shipping.carrier==="Geniki"&&<TouchStepper label={tr("Weight (kg)")} value={shipping.weight} min={.01} max={999} step={.1} onChange={v=>patchShipping("weight",v)} disabled={busy}/>}
      </div>
      <div className="ps-option-footer"><small>{tr("Overrides apply only to this order.")}</small><button type="button" className="ps-secondary" onClick={()=>setShipping({carrier:order.carrier,pickupDate:order.pickupDate||today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"})}>{tr("Restore defaults")}</button></div>
    </details>}

    {stage==="prepare"&&<section className="ps-manual-step"><strong>{!validShipping?(el?"Ελέγξτε τις ρυθμίσεις αποστολής":"Check shipping settings"):order.name}</strong>
    {!busy&&validShipping&&<button type="button" onClick={()=>{started.current=false;prepare()}}>{el?"Δημιουργία αποστολής":"Create shipment"}</button>}</section>}
    {(choosing||packed)&&<section className="ps-parcel-choice" ref={choosing?nextAction:undefined} tabIndex={-1}>
      <h3>{choosing?(el?"Είναι ήδη έτοιμο το δέμα;":"Is the parcel already packed?"):tr("Already packed")}</h3>
      <strong>{order.name} · {order.recipient||order.customerName}</strong>
      {lines.map(l=><div key={l.id}>{l.quantity} × {l.title} {l.variantTitle}</div>)}
      {note&&<p className="ps-note" style={{whiteSpace:"pre-wrap"}}>{note}</p>}
      {choosing&&<>
        <button type="button" className="ps-primary" disabled={busy||!!warning||!lines.length} onClick={()=>setMode("packed")}>{el?"Ήδη συσκευασμένο · Μόνο ετικέτα":"Already packed · Label only"}</button>
        <button type="button" className="ps-secondary" disabled={busy||!!warning||!lines.length} onClick={()=>setMode("scan")}>{el?"Νέα συσκευασία · Σάρωση προϊόντων":"Repack · Scan products"}</button>
      </>}
    </section>}
    {mode==="scan"&&stage==="products"&&!productsComplete&&<>


    <div className="ps-progress-card"><div className="ps-progress-heading"><div><p className="ps-eyebrow">{tr("PRODUCT CHECK")}</p><strong>{productsComplete?tr("All products verified"):tr("Scan one product at a time")}</strong></div><strong className={productsComplete?"ps-progress-complete":""}>{verified}<span> / {required}</span></strong></div><progress max={required||1} value={verified} aria-label={tr("Products verified")}/><small>{productsComplete?tr("Product check complete"):(required-verified)+tr(" item(s) left to scan")}</small></div>
    <div className="ps-section-heading"><h3>{tr("Items to pack")}</h3><span>{lines.length}{tr(" product lines")}</span></div>
    <ScanSequence disabled={task.station} perUnit items={lines} activeId={activeLine?.id} counts={counts} language={language}>
    <div className="ps-items ps-guided-items">{lines.map((line,i)=>{
      const count=counts[line.id]||0;
      const done=count===line.quantity;
      const manualCount=checks.filter(check=>check.type==="manual"&&check.id===line.id).length;
      const active=activeLine?.id===line.id;
      if(!active)return null;return <div key={line.id} className={"ps-item ps-guided-item "+(done?(manualCount?"ps-manual-verified":"ps-verified"):active?"ps-active-item":"ps-waiting-item")} aria-current={active?"step":undefined}>
        <div className="ps-guided-row">
          {line.image?<img src={line.image} alt="" width="68" height="68"/>:<div className="ps-placeholder" aria-hidden="true"><PsIcon name="box" size={28}/></div>}
          <div className="ps-product"><small className="ps-line-kicker">{active?tr("SCAN THIS ITEM NOW"):done?(manualCount?tr("MANUALLY CHECKED"):tr("VERIFIED")):tr("UP NEXT · ")+(i+1)}</small><strong>{line.title}</strong><span>{line.variantTitle||tr("Default variant")}</span>{!line.codes.length&&<small className="ps-error-text">{tr("Missing barcode in Shopify")}</small>}</div>
          <div className="ps-item-status"><strong className="ps-count">{count}<span>/{line.quantity}</span></strong><small>{done?(manualCount?manualCount+tr(" manual · ")+(count-manualCount)+" scanned":tr("✓ Verified")):active?tr("Scan ")+(count+1)+" of "+line.quantity:tr("Waiting")}</small></div>
        </div>
        {active&&<div className="ps-guided-scan">
          <div className="ps-inline-icon ps-scan-wait"><PsIcon name="scan" size={21}/><strong>{notice?.error?tr("Remove incorrect item"):tr("Waiting for barcode")}</strong>{!notice?.error&&<span className="ps-live-dot" aria-hidden="true"/>}</div>
          <form onSubmit={scan} className="ps-scanner">
            <label className="ps-field">{tr("Barcode · ")}{line.title} {line.variantTitle||""}<input ref={input} inputMode="none" value={raw} onChange={e=>setRaw(e.target.value)} disabled={busy||!employee||!!warning||!!notice?.error||manualOpen} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" placeholder={tr("Ready to scan…")}/></label>
            <button type="submit" disabled={busy||!employee||!!warning||!!notice?.error||manualOpen||!raw.trim()}>{tr("Verify ")}<PsIcon name="arrow" size={17}/></button>
          </form>
          <small>{tr("Scan with your scanner. Enter confirms automatically and advances after the required quantity.")}</small>
          {task.station&&!order.rework&&!order.test&&!notice?.error&&!manualOpen&&<OrderShelf key={line.id+":"+count} employee={employee} orderId={order.id} line={line} unit={count+1} el={el} busy={busy||!!warning} lock={setTaking} input={input}/>}
          <ProductPackagingGuide key={line.id} line={line} scannerRef={input}/>
          {!notice?.error&&<button type="button" className="ps-secondary ps-manual-trigger" disabled={busy||!!warning} onClick={()=>{setManualOpen(manualOpen?false:"help");setManualReason("");}} aria-expanded={!!manualOpen}>{language==="el"?"Βοήθεια προϊόντος":"Product help"}</button>}
          {manualOpen==="help"&&<ProductHelp key={line.id} line={line} close={()=>setManualOpen(false)} manual={()=>setManualOpen(true)}/>}
          {manualOpen===true&&<div className="ps-exception"><strong>{tr("Verify one item manually")}</strong><small>{tr("Check the actual product and size: ")}{line.title} · {line.variantTitle}{tr(". This exception is recorded.")}</small><fieldset><legend>{tr("Reason")}</legend>{Object.entries(manualReasons).map(([id,label])=><label key={id}><input type="radio" name="manual-reason" value={id} checked={manualReason===id} onChange={()=>setManualReason(id)}/>{tr(label)}</label>)}</fieldset><div className="ps-actions"><button type="button" disabled={busy||!manualReason} onClick={confirmManual}>{tr("Confirm 1 item manually")}</button><button type="button" className="ps-secondary" onClick={()=>{setManualOpen(false);setManualReason("");}}>{tr("Cancel")}</button></div></div>}
        </div>}
      </div>;
    })}</div>
    </ScanSequence>
    {notice?.manual&&<p className={"ps-feedback ps-inline-icon "+(notice.manual?"ps-manual-feedback":"ps-success")} role="status"><PsIcon name={notice.manual?"alert":"check"}/>{notice.text}</p>}</>}
    {stage==="notes"&&note&&<section ref={stage==="notes"?nextAction:undefined} tabIndex={-1} className={"ps-note ps-note-final "+(noteConfirmed?"ps-note-confirmed":stage==="notes"?"ps-note-active":"")} aria-label={tr("Order notes")}><strong className="ps-inline-icon"><PsIcon name="note"/>{noteConfirmed?tr("Order notes · Confirmed"):stage==="notes"?tr("NEXT ACTION · Follow order notes"):tr("Order notes · Check after products")}</strong><p>{note}</p><button type="button" className={noteConfirmed?"ps-secondary":""} aria-pressed={noteConfirmed} disabled={busy||!!warning||(!noteConfirmed&&stage!=="notes")} onClick={()=>setAcknowledgedNote(noteConfirmed?null:note)}>{noteConfirmed?tr("✓ Notes read & followed"):tr("Confirm notes read & followed")}</button></section>}
    {stage==="samples"&&samples>0&&<section ref={stage==="samples"?nextAction:undefined} tabIndex={-1} className={"ps-manual-step "+(samplesConfirmed?"ps-manual-done":stage==="samples"?"ps-manual-active":"ps-manual-waiting")} aria-label={tr("Complimentary samples")}><div className="ps-manual-head"><SamplesPhoto/><div><p className="ps-eyebrow">{samplesConfirmed?tr("COMPLETED"):stage==="samples"?tr("NEXT ACTION"):tr("AFTER PRODUCT CHECK")}</p><h3>{tr("Complimentary samples")} · {samples}+</h3><p>{tr("No barcode required.")}</p></div></div>{task.station&&!order.rework&&!order.test?<><GiftPicker session={task.session} count={samples} el={el} blocked={busy||!!warning} confirm={names=>{setGiftNames(names);setConfirmedSamples(samples)}}/></>:<><button type="button" className={samplesConfirmed?"ps-secondary":""} aria-pressed={samplesConfirmed} disabled={busy||!!warning||(!samplesConfirmed&&stage!=="samples")} onClick={()=>setConfirmedSamples(samplesConfirmed?0:samples)}>{samplesConfirmed?tr("✓ Samples added"):tr("Confirm samples added")}</button></>}</section>}
{stage==="wishes"&&    <section ref={stage==="wishes"?nextAction:undefined} tabIndex={-1} className={"ps-manual-step ps-wishes "+(wishesConfirmed?"ps-manual-done":stage==="wishes"?"ps-manual-active":"ps-manual-waiting")} aria-label={tr("Handwritten wishes card")}>
      <div className="ps-manual-head"><div className="ps-manual-icon"><PsIcon name="note" size={25}/></div><div><p className="ps-eyebrow">{wishesConfirmed?tr("COMPLETED"):stage==="wishes"?tr("NEXT ACTION"):tr("REQUIRED FOR EVERY ORDER")}</p><h3>{tr("Write the wishes card")}</h3><p>{tr("Use the customer name in the top bar. Write the personal message and place the card inside the ")}{order.pickup?tr("shopping bag"):tr("parcel")}.</p></div></div>
      <WishesPhoto/>
      <button type="button" className={wishesConfirmed?"ps-secondary":""} aria-pressed={wishesConfirmed} disabled={busy||!!warning||(!wishesConfirmed&&stage!=="wishes")} onClick={()=>setWishesConfirmed(!wishesConfirmed)}>{wishesConfirmed?tr("✓ Wishes card written & added"):tr("Confirm wishes card written & added")}</button>
    </section>}
    {stage==="flyer"&&<OptionalSamples task={task} blocked={busy||!!warning} confirm={setGiftNames}
      enabled={task.station&&!order.rework&&!order.test&&!samples&&!giftNames.length}>
      <section ref={nextAction} tabIndex={-1} className="ps-manual-step ps-manual-active">
      <div className="ps-manual-head"><div className="ps-manual-icon"><PsIcon name="gift"/></div><div><h3>{order.pickup?(el?"Αρωμάτισε τη σακούλα":"Scent the bag"):tr("Scent the package")}</h3><p>{tr("Add the MINE story flyer.")}</p></div></div>
      <img src="/packing-guide/mine-flyer-mist.webp" alt={order.pickup?(el?"Αρωμάτισε τη σακούλα":"Scent the bag"):tr("Scent the package")+" · "+tr("Add the MINE story flyer.")}
        width={660} height={880} style={{display:"block",width:"min(100%, clamp(180px,32dvh,320px))",margin:"0 auto",height:"auto",aspectRatio:"1",objectFit:"cover",objectPosition:"center 40%",borderRadius:12}}/>
      <button type="button" disabled={busy||!!warning} onClick={()=>{setFlyer(true);if(pickup)printPickup()}}>{order.pickup?(el?"Αρωμάτισα τη σακούλα και έβαλα το φυλλάδιο":"Bag scented & flyer added"):tr("Package scented & flyer added")}</button>
    </section></OptionalSamples>}
    {complete&&!packed&&<p className="ps-feedback ps-success ps-inline-icon" role="status"><PsIcon name="check"/>{tr(" All packing checks completed. ")}{order.pickup?tr("Ready to prepare the bag for collection."):tr("Ready to close the parcel.")}</p>}
    {!choosing&&order.voucherChoice&&<p className="ps-feedback ps-info" role="status">{order.voucherChoice.mode==="reuse"?<strong>{tr("Reprint voucher")} · {order.voucherChoice.carrier} · {order.voucherChoice.voucher}</strong>:<strong>{language==="el"?"Η νέα ετικέτα θα εκδοθεί όταν πατήσεις Εκτύπωση.":"A new label will be issued when you press Print."}</strong>}</p>}
    {complete&&pickup&&busy&&<p role="status">{el?"Έλεγχος ετοιμότητας στο Shopify…":"Checking pickup status in Shopify…"}</p>}
    {complete&&pickup&&<section className="ps-scan-card" ref={nextAction}>
      <h3>{tr("Verify store pickup · ")}{order.name}</h3>
      <p role="status">{tr(pickupStatus)}</p>
      <form className="ps-scanner" onSubmit={e=>{e.preventDefault();if(!sending&&code.trim())submitPacking()}}>
        <label className="ps-field">{tr("Scan the label on the bag")}<input ref={pickupInput} autoComplete="off" disabled={busy||sending} value={code} onChange={e=>change(e.target.value)}/></label>
        <button disabled={busy||sending||!code.trim()}>{tr("Verify & mark ready")}</button>
      </form>
      <button className="ps-secondary" disabled={busy||sending} onClick={printPickup}>{tr("Reprint pickup label")}</button>
    </section>}
    {complete&&!pickup&&<div ref={nextAction} tabIndex={-1} className="ps-actionbar ps-packing-actions">
      <button className="ps-primary ps-print-wide" data-reopened={reopened || undefined} type="button" disabled={busy||!employee||!!warning||!validShipping} onClick={submitPacking}>
        <PsIcon name="print"/>{busy?tr("Please wait…"):order.pickup?tr("Ready for pickup"):order.voucherChoice?.mode==="reuse"?tr("Reprint voucher"):order.voucherChoice?tr("Print new label"):tr("Print voucher")}</button></div>}
    <div className="ps-minor-actions" hidden={sending||(early&&productsComplete)}>{!choosing&&<button type="button" className="ps-secondary" disabled={busy||sending} onClick={()=>{if(reopened)setMode("choose");stopScanVoice();change("");setFlyer(false);setCounts({});setChecks([]);setManualOpen(false);setManualReason("");setGiftNames([]);setConfirmedSamples(0);setWishesConfirmed(false);setAcknowledgedNote(null);setRaw("");setNotice(null);input.current?.focus();}}><PsIcon name="refresh" size={17}/>{reopened?(el?"Αλλαγή επιλογής":"Change choice"):tr(" Reset scans")}</button>}<button type="button" className="ps-secondary" disabled={busy||sending} onClick={()=>{input.current?.blur();setSkipOpen(true);}} aria-haspopup="dialog">{tr("Skip order ")}<PsIcon name="skip" size={17}/></button></div>
    <dialog ref={skipDialog} className="ps-skip-dialog" aria-label={tr("Skip order")} onCancel={e=>{e.preventDefault();if(!busy)setSkipOpen(false);}} onClick={e=>{if(e.target===e.currentTarget&&!busy)setSkipOpen(false);}}>
      <section className="ps-skip-modal"><div className="ps-section-heading"><h3>{tr("Skip ")}{order.name}?</h3><button type="button" className="ps-secondary ps-modal-close" aria-label={tr("Close dialog")} disabled={busy} onClick={()=>setSkipOpen(false)}>×</button></div><p>{tr("This order stays in the unfulfilled queue. ")}{order.rework?tr("The existing voucher stays linked."):order.pickup?tr("The customer will not be notified."):tr("No voucher will be created.")}</p>{(verified>0||confirmedSamples>0||wishesConfirmed)&&<p role="alert">{tr("Remove the packed items from the packing area before continuing. Checks will be reset.")}</p>}{fetcher.data?.error&&<p role="alert" className="ps-feedback ps-error">{tr(fetcher.data.error)}</p>}<div className="ps-actions"><button type="button" className="ps-secondary" autoFocus disabled={busy} onClick={()=>setSkipOpen(false)}>{tr("Cancel")}</button><button type="button" disabled={busy} onClick={onSkip}>{busy?tr("Skipping…"):tr("Confirm skip & continue")}</button></div></section>
    </dialog>
    {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{tr(fetcher.data.error)}</p>}
  </section>;
}

function PendingLabel({order,pending,fetcher,employee,standalone,task,direct,printing}){
  const tr=useTranslation();
  const [barcode,setBarcode]=useState("");
  const input=useRef(null);
  const busy=fetcher.state!=="idle";
  const labels=Array.isArray(pending.labels)?pending.labels:[];
  const verified=Array.isArray(pending.verified)?pending.verified:[];
  const result=fetcher.data;
  const [rejected,reject]=useState(null);
  const [dismissed,dismiss]=useState(null);
  const serverError=result!==dismissed&&/wrong shipping label|this label was already verified/i.test(result?.error||"")?result.error:null;
  const scanError=rejected||serverError;
  const remaining=labels.filter(n=>!verified.includes(n));
  const early=pending.finishSamples!=null;
  const el=task.language==="el";
  const packed=early&&pending.packed&&(!task.note||task.done.note===task.note);
  const ready=!early||packed||task.ready;
  const preview=task.preview;
  const printBlock=useRef(null);
  useEffect(()=>{
    if(early&&ready)printBlock.current?.scrollIntoView({block:"nearest"});
  },[early,ready]);
  const scanReady=ready&&(!early||["sent","continue"].includes(task.qr)||verified.length>0);
  useEffect(()=>{
    if(scanReady&&!busy&&!printing&&!scanError&&pending.state==="label")input.current?.focus();
  },[scanReady,busy,printing,scanError,pending.state,verified.length]);
  const spokenPrompt=useRef(null);
  const prompt=scanReady?"label":ready?"shipping":task.note&&task.done.note!==task.note?"notes":
    !task.done.wishes?"wishes":task.samples&&task.done.samples!==task.samples?"samples":"flyer";
  useEffect(()=>{
    const key=[pending.id,task.language,prompt].join(":");
    if(printing||pending.state!=="label"||scanError||busy||spokenPrompt.current===key)return;
    if(prompt==="label"&&(barcode||verified.length||pending.carrier==="Pickup"))return;
    const timer=setTimeout(()=>{spokenPrompt.current=key;announceStep(task.language,prompt,task.samples)},prompt==="label"?7500:35);
    return ()=>clearTimeout(timer);
  },[printing,pending.id,pending.state,task.language,prompt,task.samples,scanError,busy,!!barcode,verified.length,pending.carrier]);
  useEffect(()=>stopScanVoice,[]);
  function send(intent){
    if(busy||printing||scanError)return;
    if(intent==="label"){
      const check=scanLabel(labels,verified,barcode);
      if(check.error){
        task.work.wrong();
        setBarcode("");
        reject(check.error);
        sound("wrong",task.language);
        return;
      }
    }
    fetcher.submit({...task.work.fields(),intent:pending.rework?(intent==="label"?"reworkScan" :"reworkPrint"):intent==="combined"?"reprint":intent,reworkId:pending.rework||"",employee,prepared:intent==="combined"&&preview.jobs?"yes":"no",combined:intent==="combined"?"yes":"no",giftNames:JSON.stringify(task.done.giftNames||[]),flyer:task.done.flyer?"yes":"no",note:task.done.note||"",samples:String(packed?task.samples:task.done.samples||0),wishes:packed||task.done.wishes?"yes":"no",sessionId:pending.id,barcode},{method:"post"});
    setBarcode("");
  }
  const park=standalone&&!pending.rework&&canPark(pending)&&
    <button type="button" className="ps-secondary" disabled={busy||printing||!!scanError}
      onClick={()=>{
        const question=el?"Βάλε την παραγγελία χωριστά και συνέχισε. Θα τη βρεις στα «Για έλεγχο».":"Set this order aside and continue? Find it under Needs review.";
        if(!window.confirm(pending.orderName+" · "+question))return;
        stopScanVoice();
        fetcher.submit({intent:"parkReview",sessionId:pending.id,
          progress:JSON.stringify({...task.done,qr:task.qr})},{method:"post"});
      }}>{el?"Προσωρινή παράλειψη":"Skip temporarily"}</button>;
  if(pending.carrier==="Pickup")return <section className="ps-panel ps-work-panel ps-pickup-work"><div className="ps-pickup-banner"><PsIcon name="box"/><strong>{tr("Store pickup · Review")}</strong></div><p>{pending.message||tr("Checking the Ready for pickup status.")}</p>{result?.error&&<p role="alert" className="ps-feedback ps-error">{tr(result.error)}</p>}<button type="button" disabled={busy} onClick={()=>send("recover")}>{tr("Check pickup status")}</button>{park}<small>{tr("No voucher will be issued. If Shopify has not marked the order ready, review it in Shopify before continuing.")}</small></section>;
  return <section className={early?"ps-inline-label":"ps-panel ps-work-panel ps-label-panel"} aria-label={tr("Verify shipping label")}>
    {scanError&&<ScanFeedback notice={{
      error:true,
      heading:/already verified/i.test(scanError)?"Label already scanned":"Wrong shipping label",
      text:[pending.orderName,order?.customerName||order?.recipient,pending.carrier].filter(Boolean).join(" · "),
      expected:"Barcodes still to scan",
      product:remaining.join(" · ")||"—",
      instruction:"Check the parcel and scan the matching shipping label.",
      confirm:"OK — Scan again"
    }} onConfirm={()=>{dismiss(result);reject(null);setBarcode("");}}/>}
    {!early&&<>    <div className="ps-voucher-id"><strong>{pending.orderName}</strong> · {order?.recipient||order?.customerName} {pending.rework&&<ReworkBadge/>}</div><div className="ps-section-heading"><h3>{pending.state==="label"?ready?tr("Verify shipping label"):tr("Finish packing"):tr("Shipment review")}</h3><span>{pending.carrier}</span></div></>}
    {result?.error&&!/wrong shipping label|this label was already verified/i.test(result.error)&&<p className="ps-feedback ps-error" role="alert">{tr(result.error)}</p>}
    {result?.warnings?.length>0&&<p role="status">{tr(result.warnings.join(" · "))}</p>}
    {pending.state==="label"?<>
      {scanReady&&<div className="ps-feedback ps-success ps-inline-icon"><PsIcon name="check"/>{tr(" Scan all labels to complete the order")}</div>}
      {!direct&&result?.pdf&&<ShippingLabelPrint result={result} standalone={standalone} onPrintEnd={()=>input.current?.focus()}/>}




      {early&&ready&&<div className="ps-inline-print" ref={printBlock}>
        {preview.jobs||!direct?<ParcelPrintActions attempted={!!pending.packed||verified.length>0} el={el} disabled={busy||printing} send={send} retryQR={task.retryQR}/>:
          <>{(preview.phase==="failed"||preview.attempt>=3)&&<div className="ps-feedback ps-error" role="alert">
            {preview.failedAt==="voucher"?(el?"Η ετικέτα courier δεν είναι διαθέσιμη":"Courier label unavailable"):preview.failedAt==="compose"?(el?"Αποτυχία συνδυασμού ετικέτας και QR":"Could not combine label and QR"):(el?"Το QR δεν είναι ακόμη διαθέσιμο":"QR not available yet")} · {pending.orderName}
            {(!preview.failedAt||preview.failedAt==="qr")&&<p><a href="https://mineperfumelab.eshopservices.gr/manager/orders.php" target="_blank" rel="noopener noreferrer">{el?"Άνοιγμα eShopServices":"Open eShopServices"}</a></p>}
            <div className="ps-parcel-prints">
              <button disabled={busy||printing} onClick={preview.retry}>{preview.failedAt==="voucher"?(el?"Επανάληψη ετικέτας":"Retry courier label"):preview.failedAt==="compose"?(el?"Επανάληψη":"Retry"):el?"Νέα αναζήτηση QR":"Retry QR retrieval"}</button>
              {preview.failedAt!=="voucher"&&<button className="ps-secondary" disabled={busy||printing} onClick={()=>send("reprint")}>{el?"Μόνο ετικέτα courier":"Print courier only"}</button>}
              {pending.packed&&<button disabled={busy||printing} onClick={task.retryQR}>{el?"Μόνο QR":"Print QR only"}</button>}
            </div>
          </div>}
          {preview.phase!=="failed"&&!(preview.attempt>=3)&&<button disabled>{el?"Προετοιμασία ετικέτας και QR…":"Preparing shipping label & QR…"}</button>}</>}
        {(task.qr==="error"||!direct&&pending.packed&&!task.qr)&&<div role="alert" className="ps-feedback ps-error">
          {pending.orderName} · {el?"Ελέγξτε το QR στο eShopServices και τον εκτυπωτή.":"QR unavailable or printing uncertain. Check eShopServices and the printer."}
          <p><a href="https://mineperfumelab.eshopservices.gr/manager/orders.php" target="_blank" rel="noopener noreferrer">{el?"Άνοιγμα eShopServices":"Open eShopServices"}</a></p>
          <button disabled={printing} onClick={task.skipQR}>{el?"Συνέχεια":"Continue"}</button>
        </div>}

      </div>}
      {ready&&scanReady&&<>
      <div className="ps-progress-card"><div className="ps-progress-heading"><div><p className="ps-eyebrow">{tr("FINAL CHECK")}</p><strong>{tr("Shipping labels verified")}</strong></div><strong>{verified.length}<span> / {labels.length}</span></strong></div><progress max={labels.length||1} value={verified.length}/></div>
      <p>{tr("Apply the correct label to the package and scan its barcode. Verify every parcel before continuing.")}</p>
      <ul className="ps-label-list">{labels.map(n=><li key={n} className={verified.includes(n)?"ps-label-verified":""}><PsIcon name={verified.includes(n)?"check":"scan"} size={19}/><span>{n}</span><small>{verified.includes(n)?tr("Verified"):tr("Awaiting scan")}</small></li>)}</ul>
      <div className="ps-scan-card"><div className="ps-scan-title"><div className="ps-scan-icon"><PsIcon name="scan" size={24}/></div><div><h3>{tr("Scan applied label")}</h3><p>{tr("The next order opens after verification.")}</p></div></div><form className="ps-scanner" onSubmit={e=>{e.preventDefault();if(barcode.trim())send("label");}}>
        <label className="ps-field">{tr("Shipping label barcode")}<input ref={input} value={barcode} onChange={e=>setBarcode(e.target.value)} inputMode="none" disabled={busy||printing||!!scanError} autoComplete="off" placeholder={tr("Scan applied label")}/></label><button disabled={busy||!barcode.trim()}>{tr("Verify label ")}<PsIcon name="arrow" size={17}/></button>
      </form></div></>}
      {!early&&<button type="button" className="ps-secondary ps-print-wide ps-rework-print" disabled={busy||printing||!ready||early&&!pending.packed} onClick={()=>send("reprint")}><PsIcon name="print"/>{tr(" Reprint voucher")}</button>}

    </>:<>
      <p className="ps-feedback" role="status">{pending.state==="issuing"?tr("Shipment request in progress or awaiting recovery."):pending.message||tr("Review the existing courier request.")}</p>
      <button type="button" disabled={busy} onClick={()=>send("recover")}>{tr("Check existing shipment")}</button>
      <button type="button" className="ps-secondary" disabled={busy} onClick={()=>send("release")}>{tr("Return to queue if no voucher/request exists")}</button>
      {standalone?<small>{tr("Ask your administrator to review this shipment in Shopify Daily Labels.")}</small>:<Link to="/app">{tr("Review in Daily Labels")}</Link>}
      <small>{tr("Do not generate another voucher for this package while its status is uncertain.")}</small>
    </>}
    {park}
  </section>;
}

function CancelRework({order,disabled,onConfirm}){
  const tr=useTranslation(),dialog=useRef(null);
  function confirm(mode){
    dialog.current.close();
    onConfirm(order,mode);
  }
  return <>
    <button type="button" className="ps-secondary" style={{color:"#a12a21",margin:"8px 0"}} disabled={disabled||order.waiting} onClick={e=>{e.preventDefault();e.stopPropagation();dialog.current.showModal();}}>{tr(order.waiting?"Cancelling…":"Cancel rework")}</button>
    {typeof document!=="undefined"&&createPortal(<div className="packing-station"><dialog ref={dialog} className="ps-skip-dialog" aria-label={tr("Cancel rework")}>
      <section className="ps-skip-modal">
        <h3>{tr("Cancel rework")} · {order.name}</h3>
        <strong>{order.customerName||order.recipient} · {order.carrier} · {order.voucher}</strong>
        <p>{tr(order.review?"Check cancellation in Daily Labels. Do not use this label.":order.issued?"A new voucher was issued for this order.":"Only this request will be removed. The voucher stays unchanged.")}</p>
        {order.workflow==="replace"&&<p>{tr("The previous voucher will not be restored.")}</p>}
        {order.issued&&<p>{tr("Shopify fulfillment and tracking stay unchanged. Review tracking if you cancel the voucher.")}</p>}
        <div className="ps-actions">
          <button type="button" className="ps-secondary" autoFocus onClick={()=>dialog.current.close()}>{tr("Go back")}</button>
          <button type="button" disabled={disabled} onClick={()=>confirm("task")}>{tr("Remove request only")}</button>
          {order.canVoid&&<button type="button" style={{background:"#a12a21",color:"white"}} disabled={disabled} onClick={()=>confirm("voucher")}>{tr("Cancel rework and voucher")} · {order.voucher}</button>}
        </div>
      </section>
    </dialog></div>,document.body)}
  </>;
}

export default function PackingStation({standalone=false}){
  const tr=useTranslation();
  const {reviews=[],orders,selected,lines,warning,employees,country,carrier,next,after,today,pending,own,assigned,employee}=useLoaderData();
  const fetcher=useFetcher();
  const [filtersOpen,setFiltersOpen]=useState(false);
  const [chosen,setChosen]=useState([]);
  const [pickup,setPickup]=useState("today");
  const [customPickup,setCustomPickup]=useState(today);
  const batchDate=pickup==="today"?today:pickup==="tomorrow"?nextPickupDay(today):customPickup;
  const onlyStorePickup=chosen.length>0&&orders.filter(o=>chosen.includes(o.id)).every(o=>o.pickup||o.rework);
  const [codOverride,setCodOverride]=useState(null);
  const [operator,setOperator]=useState(employee?.id||"");
  const [releaseOpen,setReleaseOpen]=useState(false);
  const busy=fetcher.state!=="idle";
  const navigate=useNavigate();
  const href=(changes={})=>(standalone?"/packing?":"/app/packing-station?")+new URLSearchParams(Object.fromEntries(Object.entries({view:standalone?"packing":null,country,carrier,employee:standalone?null:employee?.id,after,...changes}).filter(([,v])=>v)));
  useEffect(()=>{setOperator(employee?.id||"");setChosen([]);setFiltersOpen(false);setReleaseOpen(false);},[employee?.id,country,carrier,after,own.length]);
  const [closedResult,closeResult]=useState(null);
  const choices=useRef({});
  function assign(resolutions){
    choices.current=resolutions?{...choices.current,...resolutions}:{};
    closeResult(fetcher.data);
    const ids=chosen.filter(id=>choices.current[id]?.mode!=="skip");
    if(resolutions)setChosen(ids);
    if(!ids.length)return;
    if(!employee||busy||!chosen.length)return;
    const data=new FormData();
    data.set("intent","assign");data.set("employee",employee.id);data.set("batchPickupDate",onlyStorePickup?today:batchDate);
    for(const o of ids.map(id=>orders.find(o=>o.id===id)).filter(Boolean)){
      data.append("orderIds",o.id);
      const choice=choices.current[o.id];
      if(choice){
        data.set("mode:"+o.id,choice.mode);
        data.set("shipment:"+o.id,choice.id);
        data.set("voucher:"+o.id,choice.voucher);
      }
      if(o.rework){data.append("reworks",o.id);data.set("task:"+o.id,o.rework);}
    }
    fetcher.submit(data,{method:"post"});
  }
  function skipOrder(){
    if(!selected||busy)return;
    fetcher.submit({...task.work.fields(),intent:selected.rework?"reworkRelease":"skip",reworkId:selected.rework||"",employee:employee.id,orderId:selected.id},{method:"post"});
  }
  function releaseBatch(){
    if(busy||pending||!employee)return;
    setReleaseOpen(false);
    fetcher.submit({intent:"releaseBatch",employee:employee.id,expectedBatchId:own[0]?.id||""},{method:"post"});
  }
  const [finished,update]=useState({});
  const session=own[0]?.id;
  const [progress,report]=useState({});
  const scanned=progress.session===session?progress.counts:{};
  const active=standalone&&lines?.length?nextPackingLine(lines,scanned):null;
  const done=finished.session===session?finished:(pending?.reviewProgress||{});
  const samples=pending?.finishSamples??giftSampleCount(lines);
  const note=String(selected?.note||"").trim();
  const [dismissed,dismiss]=useState(null);
  const work=useWork(session,!!fetcher.data?.completed&&dismissed!==fetcher.data,lines);
  const language=useStationLanguage();
  const task={reportProgress:counts=>report({session,counts}),work,language,session,station:standalone,done,note,samples,set:patch=>update(old=>({...(old.session===session?old:done),...patch,session})),ready:(!note||done.note===note)&&(!samples||done.samples===samples)&&done.wishes&&done.flyer};
  const finishing=pending?pending.finishSamples!=null:done.finishing&&(busy||!fetcher.data?.error)&&!warning;
  const [direct,enable]=useState(false);
  task.direct=direct;
  useEffect(()=>{enable(standalone&&isAndroid()&&supported());},[standalone]);
  task.started=useRef(null);
  task.preview=useParcelPreview(pending,direct,task.started);
  const [printing,mark]=useState(false),[status,show]=useState("");
  const [qrState,setQR]=useState({});
  task.qr=qrState.session===session?qrState.value:pending?.reviewProgress?.qr||null;
  task.skipQR=()=>setQR({session,value:"continue"});
  async function printQR(){
    const el=language==="el";
    try{
      const pdf=task.preview.qr||await fetchQR(session,i=>show((el?"Ανάκτηση QR ":"Retrieving QR ")+i+"/3"));
      announceStep(language,"qr");
      show(el?"Εκτύπωση QR…":"Printing shipping QR…");
      await printShippingPdf(pdf,{...printerSettings(),compression:"raw"},()=>{});
      setQR({session,value:"sent"});
      show(el?"Εστάλη το QR":"QR sent to printer");
    }catch{show("");setQR({session,value:"error"});}
  }
  task.retryQR=async()=>{if(printing)return;mark(true);try{await printQR()}finally{mark(false)}};
  function cancelTask(order,cancelMode){
    setChosen(list=>list.filter(id=>id!==order.id));
    fetcher.submit({intent:"reworkCancel",stage:order.cancelStage,reworkId:order.rework,scope:own.length?"assigned":"queue",voucher:order.voucher,confirmed:"yes",cancelMode},{method:"post"});
  }
  const [repacking,repack]=useState(null);
  const showReworkPrint=selected?.workflow==="create"||(!pending&&["replace","reprint"].includes(selected?.workflow));
  const choose=selected?.workflow==="choice"&&!pending&&repacking!==session;
  function requestPrint(){
    fetcher.submit({intent:"reworkPrint",reworkId:selected.rework,packed:choose?"yes":"no"},{method:"post"});
  }
  const sent=useRef(null);
  useEffect(()=>{
    const result=fetcher.data;
    if(!session||!direct||(!result?.pdf&&!result?.prepared)||result.printSession!==session||sent.current===result)return;
    sent.current=result;
    mark(true);show(tr("Preparing shipping label…"));
    (async()=>{
      await warmPrinter();
      if(!printerInfo().connected)throw new Error(tr("Connect printer above, then reprint this label."));
      const progress=s=>show(s.split(" · ").slice(0,2).join(" · "));
      if(result.withQR){
        const preview=task.preview;
        if(!result.prepared||!preview.jobs||session!==pending?.id||JSON.stringify(result.labels)!==JSON.stringify(pending.labels))
          throw Error("Refresh the parcel before printing.");
        announceStep(language,"courierPrint");
        await printShippingPdf(null,preview.settings,progress,{preparedJobs:preview.jobs});
        setQR({session,value:"sent"});
        show(language==="el"?"Εστάλησαν ετικέτα και QR":"Courier label and QR sent");
        return;
      }
      await printShippingPdf(result.pdf,{...printerSettings(),compression:"raw"},progress);
      if(result.earlyPrint)setQR({session,value:"continue"});
      if(result.printOnly)fetcher.submit({intent:"reworkSent",reworkId:result.reworkId},{method:"post"});
      else show(tr("Label sent · Check the printed barcode"));
    })().catch(e=>{sound("error");show(e.message);if(result.reworkId)fetcher.submit({intent:"reworkError",reworkId:result.reworkId},{method:"post"})}).finally(()=>mark(false));
  },[direct,fetcher.data,session]);
  useEffect(()=>{show("");},[session]);
  const heard=useRef(null);
  useEffect(()=>{
    const r=fetcher.data;
    if(!r||heard.current===r)return;
    heard.current=r;
    if(r.error){
      if(/wrong shipping label|already verified/i.test(r.error))sound("wrong",language);
      else sound("error");
    }else if(r.completed)sound("done",r.pickupReady?undefined:language,undefined,r.carrier);
    else if(r.verified)sound("label",language);
  },[fetcher.data,language]);
  useEffect(()=>{
    if(!standalone)return;
    const frame=requestAnimationFrame(()=>{
      const target=document.querySelector(session?".ps-sticky-order":".ps-review-list, .ps-selection-panel");
      if(session){
        const work=document.querySelector(".ps-layout .ps-work-panel");
        if(work)window.scrollBy(0,work.getBoundingClientRect().top-(target?.offsetHeight||0)-12);
      }else target?.scrollIntoView({block:"start"});
    });
    return ()=>cancelAnimationFrame(frame);
  },[standalone,session,carrier,country,after,dismissed,pending?.state]);
  const result=fetcher.data;
  const el=language==="el";
  const reviewList=standalone&&reviews.length>0&&<section className="ps-review-list" style={{padding:14,background:"#fff6da",color:"#493811",borderRadius:12,display:"grid",gap:10}}>
    <strong>{el?"Για έλεγχο":"Needs review"} · {reviews.length}</strong>
    {reviews.map(row=><div key={row.id} style={{display:"flex",gap:10,alignItems:"center",flexWrap:"wrap"}}>
      <span>{row.orderName} · {row.carrier==="Pickup"?tr("Store pickup"):row.carrier}</span>
      {!own.length&&<button type="button" className="ps-secondary" disabled={busy||printing} onClick={()=>{
        setChosen([]);
        fetcher.submit({intent:"resumeReview",sessionId:row.id},{method:"post"});
      }}>{el?"Συνέχεια":"Resume"}</button>}
    </div>)}
    {!!own.length&&<small>{el?"Συνέχεια μετά την ενεργή λίστα.":"Resume after the active queue."}</small>}
  </section>;
  if(result?.completed&&dismissed!==result){
    const more=own.some(o=>o.orderId!==result.orderId)||reviews.length>0;
    return <main className="packing-station ps-standalone"><div role="dialog" aria-modal="true" className="ps-panel" style={{textAlign:"center",padding:36,maxWidth:480,margin:"15vh auto"}}>
      <div style={{fontSize:52,color:"#187446"}}>✓</div><h2 style={{color:"#187446"}}>{result.pickupReady?tr("Ready for pickup"):tr("Order completed!")}</h2>
      <p>{result.orderName}</p><button type="button" disabled={busy} onClick={()=>{dismiss(result);if(!more&&standalone)navigate("/packing");}}>{more?tr("Continue to next order"):standalone?tr("Back to dashboard"):tr("Back to orders")}</button>
    </div></main>;
  }
  return <main className={"packing-station "+(standalone?"ps-standalone":"")}>
    <header className="ps-header"><div className="ps-brand-icon"><PsIcon name="box" size={28}/></div><div className="ps-header-text"><p className="ps-eyebrow">{tr("MINE · COURIER APP")}</p><h1>{tr("Packing Station")}</h1><p>{selected?.pickup?(language==="el"?"ΠΑΡΑΛΑΒΗ ΑΠΟ ΤΟ ΚΑΤΑΣΤΗΜΑ · ΣΑΚΟΥΛΑ":"STORE PICKUP · SHOPPING BAG"):tr("One order. One package. One verified label.")}</p></div>{standalone?<fetcher.Form id="ps-lock-session" method="post" onSubmit={e=>{if(own.length&&!window.confirm(tr("Lock station? Your assigned orders will stay assigned. Any unsubmitted scans must be repeated.")))e.preventDefault();}}><input type="hidden" name="intent" value="lock"/><button className="ps-secondary ps-lock" type="submit" disabled={busy}>{tr("Lock station")}</button></fetcher.Form>:<Link className="ps-back" to="/app">{tr("← Daily Labels")}</Link>}</header>
    {standalone&&<OperationsNav view="packing" activeBatch={own.length>0}/>}
    <Steps stage={pending&&(!finishing||task.ready||pending.packed)?2:own.length?1:0} pickup={selected?.pickup}/>
    <div className="ps-operator"><div className="ps-operator-icon"><PsIcon name="user" size={23}/></div>
      {standalone?<div className="ps-operator-field"><p className="ps-eyebrow">{tr("SIGNED IN")}</p><strong>{employee?.name}</strong></div>:<label className="ps-field ps-operator-field">{tr("Packing operator")}<select value={operator} disabled={busy} onChange={e=>{setOperator(e.target.value);navigate(href({employee:e.target.value,after:null}));}}><option value="">{tr("Select employee")}</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>}
      {own.length>0&&<strong className="ps-chip ps-chip-blue">{own.length}{tr(" assigned")}</strong>}
      <div className="ps-user-actions">
        {!own.length&&<button type="button" className="ps-secondary" disabled={busy} onClick={()=>navigate(href())}><PsIcon name="refresh" size={18}/>{tr(" Refresh")}</button>}
        {standalone&&<button type="submit" form="ps-lock-session" disabled={busy||printing}>{language==="el"?"Αλλαγή χρήστη":"Switch user"}</button>}
      </div>
    </div>
    {!own.length&&reviewList}
    {result?.cancelled&&<p className="ps-feedback ps-info" role="status">{result.orderName} · {tr(result.voided?"Rework and voucher cancelled":"Rework removed")} · {result.voucher} {result.warning} {result.review&&tr("Check cancellation in Daily Labels. Do not use this label.")}</p>}
    {fetcher.data?.released&&!own.length&&<p className="ps-feedback ps-success" role="status">{fetcher.data.releasedCount??tr("All remaining")}{tr(" orders returned to the unfulfilled queue.")}</p>}
    {fetcher.data?.completed&&!pending&&!fetcher.data?.printOnly&&<p className="ps-feedback ps-success" role="status">{fetcher.data.pickupReady?tr("Order ready for pickup. Customer notified by Shopify."):tr("Shipping label verified. Package completed.")}</p>}
    {own.length>0&&<CurrentOrderBar session={standalone?session:null} language={language} key={JSON.stringify([session,selected?.id||pending?.orderId,selected?.note||""])} order={selected} pending={pending} codOverride={pending?null:codOverride} total={own.length}/>}
    {own.length>0?<div className="ps-layout">
      <aside className="ps-panel ps-queue"><div className="ps-section-heading"><h3>{tr("My queue")}</h3><PsIcon name="list"/></div><h2>{employee.name}</h2><p>{own.length}{tr(" remaining · processed in order")}</p>{own.map((o,i)=><div className={"ps-queue-link "+(o.carrier==="Pickup"?"ps-queue-pickup":"")} aria-current={i===0?"page":undefined} key={o.id}><span className="ps-queue-index">{i+1}</span><div><strong>{o.orderName} {o.message==="ADMIN_REWORK"&&<ReworkBadge/>}</strong><span>{o.carrier==="Pickup"?tr("Store pickup"):o.carrier+" · "+(o.pickupDate||today)} · {i===0?tr("In progress"):tr("Queued")}</span></div>{standalone&&(i===0&&active&&lines.reduce((n,x)=>n+x.quantity,0)>1?<ScanSequence panelOnly perUnit items={lines} activeId={active.id} counts={scanned} language={language}/>:<QueueItems row={o} current={i===0?(pending?.packingItems?.length?pending.packingItems:lines):null}/>)}</div>)}
      {reviewList}
      {!pending&&<><button type="button" className="ps-secondary" disabled={busy||!!lines.length&&!active} onClick={()=>setReleaseOpen(v=>!v)}>{tr("Release remaining orders")}</button>{releaseOpen&&<div className="ps-skip"><small>{tr("Clear the packing area first. All remaining orders will return to the unfulfilled list.")}</small><button type="button" disabled={busy} onClick={releaseBatch}>{tr("Confirm release")}</button></div>}</>}{fetcher.data?.error&&fetcher.formData?.get("intent")==="releaseBatch"&&<p className="ps-feedback ps-error" role="alert">{tr(fetcher.data.error)}</p>}
      </aside>
      <div style={{minWidth:0}}>{selected?.rework&&<CancelRework key={selected.rework} order={selected} disabled={busy||printing} onConfirm={cancelTask}/>}{status&&<p className="ps-feedback ps-info" role="status">{tr(status)}</p>}{selected?.review?<p role="alert" className="ps-feedback ps-error">{tr(selected.waiting?"Cancelling…":"Check cancellation in Daily Labels. Do not use this label.")}</p>:showReworkPrint||choose?<section className="ps-panel ps-work-panel">
        <p className="ps-eyebrow">{tr(({replace:"Replacement voucher",reprint:"Reprint voucher",create:"Shipping label",return:"Return coupon",choice:"New shipment"})[selected.workflow])}</p>
        <h2>{selected.name} · {selected.customerName||selected.recipient}</h2>
        <p>{selected.carrier} · {selected.voucher}</p>
        {selected.workflow==="replace"&&<p role="alert">{tr("Previous voucher cancelled. Remove the old label.")}</p>}
        {choose&&selected.note&&<p style={{whiteSpace:"pre-wrap"}}>{selected.note}</p>}
        {fetcher.data?.error&&<p role="alert">{tr(fetcher.data.error)}</p>}
        {!direct&&<p>{tr("Use Chrome on the Android packing tablet.")}</p>}
        <button type="button" className="ps-primary ps-print-wide ps-rework-print" disabled={busy||printing||!direct} onClick={requestPrint}><PsIcon name="print"/>{tr(busy||printing?"Please wait…":choose?"Already packed":selected.workflow==="replace"?"Print new label":selected.workflow==="reprint"?"Reprint voucher":"Print label")}</button>
        {choose&&<button type="button" className="ps-secondary" disabled={busy||printing} onClick={()=>repack(session)}>{tr("Repack order")}</button>}
      </section>:<>
        {!pending&&selected?<Scanner task={task} key={session} order={selected} lines={lines} employees={employees} warning={tr(warning)} index={0} total={own.length} today={today} onSkip={skipOrder} fetcher={fetcher} employee={employee.id} onCodChange={setCodOverride}/>:null}
        {finishing&&<section className="ps-panel ps-work-panel">
          <PackingProgress task={task} packed={pending?.packed}/>
          {!task.ready&&!(pending?.packed&&(!note||done.note===note))&&<Finish task={task}/>}
          {!pending&&task.ready&&<div className="ps-inline-print"><button disabled>{language==="el"?"Εκτύπωση ετικέτας και QR":"Print shipping label & QR"}</button></div>}
          {pending&&<PendingLabel order={selected} task={task} direct={direct} printing={printing} key={pending.id} pending={pending} fetcher={fetcher} employee={employee.id} standalone={standalone}/>}
        </section>}
        {pending&&!finishing&&<PendingLabel order={selected} task={task} direct={direct} printing={printing} key={pending.id} pending={pending} fetcher={fetcher} employee={employee.id} standalone={standalone}/>}
      </>}</div>
    </div>:<section className="ps-panel ps-selection-panel" aria-label={tr("Select unfulfilled orders")}>
      <div className="ps-order-head"><div><p className="ps-eyebrow">{tr("AVAILABLE FOR PACKING")}</p><h2>{carrier==="Pickup"?tr("Store pickup · To prepare"):carrier==="Shipping"?tr("Courier orders · To prepare"):tr("Unfulfilled orders")}</h2><p>{carrier==="Pickup"?tr("Select store pickup orders to prepare first."):tr("Select the orders you want to prepare.")}</p></div><div className="ps-available-count"><strong>{orders.length}</strong><small>{tr("on this page")}</small></div></div>
      <nav className="ps-order-tabs" aria-label={tr("Order type")}>
        <Link to={href({carrier:"",country:"",after:null})} aria-current={!carrier?"page":undefined} className="ps-order-tab">{tr("All orders")}</Link>
        <Link to={href({carrier:"Shipping",country:"",after:null})} aria-current={["Shipping","ACS","Geniki"].includes(carrier)?"page":undefined} className="ps-order-tab">{tr("Courier orders")}</Link>
        <Link to={href({carrier:"Pickup",country:"",after:null})} aria-current={carrier==="Pickup"?"page":undefined} className="ps-order-tab ps-store-tab"><PsIcon name="box" size={18}/>{tr(" Store pickup")}</Link>
      </nav>

      {!busy&&fetcher.data!==closedResult&&(fetcher.data?.conflicts||fetcher.data?.error)&&<AssignmentDialog result={fetcher.data} close={()=>closeResult(fetcher.data)} submit={assign}/>}

      {!employee&&<p className="ps-feedback ps-info ps-inline-icon"><PsIcon name="user"/>{tr(" Choose an employee above to select orders.")}</p>}
      <div className="ps-list-toolbar"><label className="ps-select-all"><input type="checkbox" disabled={!employee||busy||!orders.length} checked={orders.length>0&&orders.every(o=>chosen.includes(o.id))} onChange={e=>setChosen(e.target.checked?orders.map(o=>o.id):[])}/>{tr(" Select all on this page")}</label>
        <button type="button" className="ps-secondary" aria-controls="order-filters" aria-expanded={filtersOpen} onClick={()=>setFiltersOpen(v=>!v)}>
          {filtersOpen?"−":"+ "}{tr(" Filters")}{[country,["ACS","Geniki"].includes(carrier)?carrier:""].filter(Boolean).map(v=>" · "+v)}
        </button>
      </div>
      {filtersOpen&&<div id="order-filters">      <Form onSubmit={()=>setFiltersOpen(false)} key={country+":"+carrier} method="get" className="ps-filters ps-filterbar">
        {standalone&&<input type="hidden" name="view" value="packing"/>}
        {!standalone&&<input type="hidden" name="employee" value={employee?.id||""}/>}
        <label className="ps-field">{tr("Country")}<select name="country" defaultValue={country}><option value="">{tr("All countries")}</option><option value="GR">{tr("Greece")}</option><option value="CY">{tr("Cyprus")}</option><option value="BG">{tr("Bulgaria")}</option></select></label>
        <label className="ps-field">{tr("Courier")}<select name="carrier" defaultValue={carrier}><option value="">{tr("All orders")}</option><option value="Shipping">{tr("All couriers")}</option><option>ACS</option><option>Geniki</option><option value="Pickup">{tr("Store pickup")}</option></select></label>
        <button className="ps-secondary" disabled={busy}>{tr("Apply filters")}</button>
      </Form></div>}
      <div className="ps-items ps-order-list">{orders.map(o=><label key={o.id} className={"ps-item ps-select-order "+(o.rework?"ps-rework-row ":"")+(o.pickup?"ps-pickup-order ":"")+(chosen.includes(o.id)?"ps-selected":"")}><input type="checkbox" disabled={!employee||busy} checked={chosen.includes(o.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,o.id]:old.filter(id=>id!==o.id))}/><div className="ps-product"><strong>{o.name} {o.rework&&<ReworkBadge/>}</strong><span className="ps-customer">{o.recipient||tr("Recipient")}</span><div className="ps-meta"><CountryName country={o.country}/><span className={o.pickup?"ps-chip ps-pickup-chip":"ps-carrier"}>{o.pickup?tr("STORE PICKUP"):o.carrier||tr("Unassigned")}</span></div>{(o.note||o.tags?.length>0)&&<div className="ps-order-flags">{o.note&&<span className="ps-note-flag"><PsIcon name="note" size={14}/>{tr(" Note")}</span>}{o.tags?.map(t=><span className="ps-tag" key={t}>{t}</span>)}</div>}</div><OrderThumbnails preview={o.preview}/><div className="ps-order-right"><PaymentChip cod={o.cod.enabled} financialStatus={o.financialStatus}/>{o.rework&&<CancelRework order={o} disabled={busy} onConfirm={cancelTask}/>}{chosen.includes(o.id)&&<small>{tr("Selected")}</small>}</div></label>)}</div>
      {!orders.length&&<p>{carrier==="Pickup"&&!next?tr("No unassigned store pickup orders to prepare."):tr("No unassigned orders on this page.")}</p>}
      {next&&<Link to={href({after:next})}>{tr("Next page →")}</Link>}
      {chosen.length>0&&<div className="ps-actionbar mine-batch">
        {!onlyStorePickup&&<div className="mine-date" role="group" aria-label={tr("Courier pickup date")}><span>{tr("Pickup")}</span>
          {[["today",tr("Today")],["tomorrow",tr("Tomorrow")],["custom",tr("Custom")]].map(([value,label])=><button type="button" key={value} aria-pressed={pickup===value} disabled={busy} onClick={()=>setPickup(value)}>{label}</button>)}
          {pickup==="custom"&&<input aria-label={tr("Custom pickup date")} type="date" min={today} value={customPickup} onChange={e=>setCustomPickup(e.target.value)}/>}
        </div>}
        <strong aria-live="polite">{chosen.length}{tr(" selected")}</strong>
        <button className="ps-primary" type="button" disabled={busy||!employee||!chosen.length||(!onlyStorePickup&&(!batchDate||batchDate<today))} onClick={()=>assign()}>{busy?tr("Assigning…"):tr("Start packing")} <PsIcon name="arrow"/></button></div>}
      {!standalone&&assigned.length>0&&<details className="ps-options"><summary><strong>{tr("Assigned orders · ")}{assigned.length}</strong><span className="ps-option-edit">{tr("View")}</span></summary><div className="ps-items">{assigned.map(o=><div className="ps-item" key={o.orderId}><div className="ps-product"><strong>{o.orderName} {o.message==="ADMIN_REWORK"&&<ReworkBadge/>}</strong><span>{tr("Assigned to ")}{employees.find(e=>e.id===o.employeeId)?.name||tr("Employee")}</span></div><small>{o.state}</small></div>)}</div></details>}
    </section>}
  </main>;
}
