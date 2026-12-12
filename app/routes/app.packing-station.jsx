import { useState, useRef, useEffect } from "react";
import { Form, Link, useLoaderData, useNavigate, useFetcher } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { packingOrder, packingLines, packingAction, packingToday, packingQueue, packingOrderSummary } from "../services/packing-station.server";
import { PrintDocuments } from "../components/PrintDocuments";
import { rulesFor } from "../services/courier-workspace.server";
import { withOrderContacts } from "../services/shopify-order-details.server";
import { isPosOrder, isStorePickup, matchesFulfillmentScope } from "../services/order-display";
import { orderCod } from "../services/order-cod";
import { scanGuidedProduct, nextPackingLine, packingChecklist, allVerified, giftSampleCount } from "../services/packing-station";
import "../styles/packing-station.css";

export async function loader({request}) {
  const {admin,session:{shop}}=await authenticate.admin(request);
  const p=new URL(request.url).searchParams;
  const country=p.get("country")||"", carrier=p.get("carrier")||"";
  const employeeId=p.get("employee")||"";
  const [rules,employees,queue,reservations]=await Promise.all([
    rulesFor(shop),
    db.employee.findMany({where:{shop},select:{id:true,name:true},orderBy:{name:"asc"}}),
    withOrderContacts(admin,fields=>`query($after:String){orders(first:25,after:$after,sortKey:CREATED_AT,query:"-source_name:pos -status:cancelled (fulfillment_status:unfulfilled OR fulfillment_status:partial OR fulfillment_status:unshipped)"){pageInfo{hasNextPage endCursor} nodes{id name note sourceName cancelledAt test displayFulfillmentStatus displayFinancialStatus shippingLine{deliveryCategory} tags paymentGatewayNames totalOutstandingSet{shopMoney{amount currencyCode}} ${fields}}}}`,{after:p.get("after")}),
    packingQueue(admin,shop,employeeId)
  ]);
  const reserved=new Set(reservations.assigned.map(r=>r.orderId));
  const orders=queue.data.orders.nodes.filter(o=>!reserved.has(o.id)).filter(o=>!isPosOrder(o)&&!isStorePickup(o)&&matchesFulfillmentScope(o,"unfulfilled")&&o.shippingAddress)
    .map(o=>({id:o.id,name:o.name,country:o.shippingAddress.countryCodeV2,recipient:o.shippingAddress.name,carrier:rules[o.shippingAddress.countryCodeV2]||"",cod:orderCod(o),financialStatus:o.displayFinancialStatus,test:o.test,note:o.note||"",tags:o.tags||[]}))
    .filter(o=>(!country||o.country===country)&&(!carrier||o.carrier===carrier));
  const current=reservations.own[0]||null;
  const pending=current&&current.state!=="queued"?current:null;
  const today=packingToday();
  let selected=null,lines=[],warning="";
  if(current&&!pending){
    selected={id:current.orderId,name:current.orderName,carrier:current.carrier,country:"",recipient:"",customerName:"",cod:{enabled:false,amount:0},note:"",tags:[]};
    try{
      const summary=await packingOrderSummary(admin,current.orderId);
      if(!summary||!summary.shippingAddress)throw new Error("Order or shipping address no longer available.");
      Object.assign(selected,{country:summary.shippingAddress.countryCodeV2,recipient:summary.shippingAddress.name,customerName:summary.customer?.displayName||summary.shippingAddress.name||"",cod:orderCod(summary),financialStatus:summary.displayFinancialStatus,test:summary.test,note:summary.note||"",tags:summary.tags||[]});
      const order=await packingOrder(admin,current.orderId);
      selected.note=order.note||"";selected.tags=order.tags||[];
      lines=await packingLines(admin,order);
    }catch(e){warning=e.message;}
  }
  return {orders,selected,lines,warning,employees,country,carrier,today,pending,own:reservations.own,assigned:reservations.assigned.map(r=>({orderId:r.orderId,orderName:r.orderName,employeeId:r.employeeId,state:r.state})),employee:reservations.employee,next:queue.data.orders.pageInfo.hasNextPage?queue.data.orders.pageInfo.endCursor:null,after:p.get("after")};
}

export async function action({request}){
  const {admin,session:{shop}}=await authenticate.admin(request);
  try{return await packingAction(admin,shop,await request.formData());}
  catch(e){return {error:String(e.message||"Packing request failed.")};}
}

function PsIcon({name,size=20}){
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
  return <span className="ps-country">{({GR:"Greece",CY:"Cyprus",BG:"Bulgaria"})[country]||country||"—"}</span>;
}
function PaymentChip({cod,financialStatus}){
  const paid=financialStatus==="PAID";
  return <span className={"ps-chip "+(cod?"ps-chip-cod":paid?"ps-chip-paid":"ps-chip-neutral")}>{cod?"COD":paid?"PAID":"CHECK PAYMENT"}</span>;
}
function TouchStepper({label,value,min,max,step=1,onChange,disabled=false}){
  const precision=step<1?2:0;
  const number=Number(value);
  function adjust(direction){
    const next=Math.min(max,Math.max(min,(Number.isFinite(number)?number:min)+direction*step));
    onChange(String(Number(next.toFixed(precision))));
  }
  return <div className="ps-field"><span>{label}</span><div className="ps-touch-stepper">
    <button type="button" className="ps-secondary" aria-label={"Decrease "+label} disabled={disabled||number<=min} onClick={()=>adjust(-1)}>−</button>
    <input aria-label={label} type="text" inputMode={precision?"decimal":"numeric"} value={value} disabled={disabled} onChange={e=>{const v=e.target.value.replace(",",".");if(/^\d*(\.\d{0,2})?$/.test(v)&& (precision||!v.includes(".")))onChange(v);}} onBlur={()=>{if(!Number.isFinite(Number(value))||Number(value)<min||Number(value)>max)onChange(String(Math.min(max,Math.max(min,Number(value)||min))));}}/>
    <button type="button" className="ps-secondary" aria-label={"Increase "+label} disabled={disabled||number>=max} onClick={()=>adjust(1)}>+</button>
  </div></div>;
}
function Steps({stage}){
  return <div className="ps-steps" aria-label="Packing workflow">{["Select orders","Pack & scan","Verify label"].map((label,i)=><div key={label} className={i===stage?"ps-step active":i<stage?"ps-step done":"ps-step"} aria-current={i===stage?"step":undefined}><span>{i<stage?<PsIcon name="check" size={14}/>:i+1}</span><strong>{label}</strong></div>)}</div>;
}

function Scanner({order,lines,employees,warning,index,total,today,onSkip,fetcher,employee}){
  const [counts,setCounts]=useState({});
  const [scans,setScans]=useState([]);
  const busy=fetcher.state!=="idle";
  const [raw,setRaw]=useState("");
  const [notice,setNotice]=useState(null);
  const [shipping,setShipping]=useState({carrier:order.carrier,pickupDate:today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"});
  const [skipOpen,setSkipOpen]=useState(false);
  const [acknowledgedNote,setAcknowledgedNote]=useState(null);
  const [previewedNote,setPreviewedNote]=useState(null);
  const [confirmedSamples,setConfirmedSamples]=useState(0);
  const [wishesConfirmed,setWishesConfirmed]=useState(false);
  const note=String(order.note||"").trim();
  const noteConfirmed=!note||acknowledgedNote===note;
  const notePreviewed=!note||previewedNote===note;
  const noteIntro=useRef(null);
  const samples=giftSampleCount(lines);
  const samplesConfirmed=!samples||confirmedSamples===samples;
  const codEnabled=order.country==="GR"&&(shipping.cod==="yes"||(shipping.cod==="auto"&&order.cod.enabled));
  const patchShipping=(key,value)=>setShipping(s=>({...s,[key]:value}));
  const input=useRef(null), audio=useRef(null), nextAction=useRef(null);
  const activeLine=nextPackingLine(lines,counts);
  const verified=lines.reduce((n,line)=>n+(counts[line.id]||0),0);
  const required=lines.reduce((n,line)=>n+line.quantity,0);
  const productsComplete=allVerified(lines,counts);
  const stage=packingChecklist({productsComplete,noteConfirmed,samplesConfirmed,wishesConfirmed});
  const complete=stage==="shipping"&&notePreviewed&&!notice?.error;
  const validShipping=["ACS","Geniki"].includes(shipping.carrier)&&shipping.pickupDate>=today&&Number.isInteger(Number(shipping.pieces))&&Number(shipping.pieces)>=1&&Number(shipping.pieces)<=5&&Number(shipping.weight)>0&&(!codEnabled||Number(shipping.amount)>0);
  useEffect(()=>()=>{audio.current?.close().catch(()=>{});},[]);
  useEffect(()=>{
    if(!employee||warning||busy||notice?.error||skipOpen)return;
    const target=!notePreviewed?noteIntro.current:stage==="products"?input.current:nextAction.current;
    if(target){
      target.focus({preventScroll:true});
      const rect=target.getBoundingClientRect();
      if(rect.top<0||rect.bottom>window.innerHeight-110)target.scrollIntoView({block:"center",behavior:"auto"});
    }
  },[employee,warning,busy,notice?.error,skipOpen,stage,activeLine?.id,notePreviewed]);
  function tone(ok){
    try{
      const Audio=window.AudioContext||window.webkitAudioContext;
      if(!Audio)return;
      if(!audio.current)audio.current=new Audio();
      const ctx=audio.current;
      if(ctx.state==="suspended")ctx.resume().catch(()=>{});
      const osc=ctx.createOscillator(),gain=ctx.createGain();
      osc.frequency.value=ok?880:220; gain.gain.value=.08;
      osc.connect(gain);gain.connect(ctx.destination);
      osc.start();osc.stop(ctx.currentTime+.14);
    }catch{/* visual feedback remains available */}
  }
  function scan(e){
    e.preventDefault();
    if(busy||!employee||warning||!notePreviewed||notice?.error||!raw.trim())return;
    const r=scanGuidedProduct(lines,counts,raw);
    if(r.error){setNotice({error:true,text:r.error});tone(false);}
    else {setCounts(r.counts);setScans(old=>[...old,raw.trim()]);setNotice({error:false,text:"Correct barcode · "+activeLine.title});tone(true);}
    setRaw("");input.current?.focus();
  }
  function submitPacking(){
    if(!complete||!validShipping||!employee||warning||busy)return;
    const data=new FormData();
    for(const [key,value] of Object.entries({...shipping,intent:"complete",orderId:order.id,employee,note:acknowledgedNote||"",samples:String(confirmedSamples),wishes:wishesConfirmed?"yes":"no"}))data.set(key,value);
    for(const code of scans)data.append("scan",code);
    fetcher.submit(data,{method:"post"});
  }
  return <section className="ps-panel ps-work-panel" aria-label="Current order">
    <div className="ps-order-head ps-current-head"><div><p className="ps-eyebrow">CURRENT ORDER · {total} REMAINING</p><h2>{order.name}</h2><div className="ps-customer-identity"><span>CUSTOMER NAME</span><strong>{order.customerName||order.recipient||"Name unavailable — check order"}</strong>{order.recipient&&order.customerName&&order.recipient!==order.customerName&&<small>Shipping recipient: {order.recipient}</small>}</div><div className="ps-meta"><CountryName country={order.country}/><span className="ps-carrier">{order.carrier||"No courier"}</span>{order.test&&<span className="ps-chip ps-chip-cod">TEST</span>}</div></div><PaymentChip cod={codEnabled} financialStatus={order.financialStatus}/></div>
    {order.tags?.length>0&&<div className="ps-tags" aria-label="Order tags"><strong>Order tags</strong><div>{order.tags.map(tag=><span className="ps-tag" key={tag}>{tag}</span>)}</div></div>}
    {warning&&<p role="alert" className="ps-feedback ps-error">{warning}</p>}
    <div className="ps-mini-steps" aria-label="Current order checklist">
      {[["products","Scan products",productsComplete],["notes","Order notes",noteConfirmed],["samples","Free samples",samplesConfirmed],["wishes","Wishes card",wishesConfirmed],["shipping","Print label",false]].filter(([id])=>id!=="notes"||note).filter(([id])=>id!=="samples"||samples).map(([id,label,done])=><div key={id} className={done?"done":(!notePreviewed?id==="notes":stage===id)?"active":"waiting"} aria-current={(!notePreviewed?id==="notes":stage===id)?"step":undefined}><span>{done?<PsIcon name="check" size={14}/>:(!notePreviewed?id==="notes":stage===id)?<PsIcon name="arrow" size={14}/>:"○"}</span>{label}</div>)}
    </div>
    {note&&!notePreviewed&&<section ref={noteIntro} tabIndex={-1} className="ps-note ps-note-intro" aria-label="Important order notes"><strong className="ps-inline-icon"><PsIcon name="alert" size={24}/> IMPORTANT · Read before packing</strong><p>{note}</p><button type="button" disabled={busy||!!warning} onClick={()=>setPreviewedNote(note)}>Read notes · Start scanning <PsIcon name="arrow"/></button><small>These instructions will appear again after the products for final confirmation.</small></section>}
    {note&&notePreviewed&&<details className="ps-note-banner ps-note-reference"><summary className="ps-inline-icon"><PsIcon name="note"/><span>Order notes · View instructions</span><span className="ps-touch-expand" aria-hidden="true"></span></summary><p>{note}</p></details>}
    <div className="ps-progress-card"><div className="ps-progress-heading"><div><p className="ps-eyebrow">PRODUCT CHECK</p><strong>{productsComplete?"All products verified":"Scan one product at a time"}</strong></div><strong className={productsComplete?"ps-progress-complete":""}>{verified}<span> / {required}</span></strong></div><progress max={required||1} value={verified} aria-label="Products verified"/><small>{productsComplete?"Product check complete":(required-verified)+" item(s) left to scan"}</small></div>
    <div className="ps-section-heading"><h3>Items to pack</h3><span>{lines.length} product lines</span></div>
    <div className="ps-items ps-guided-items">{lines.map((line,i)=>{
      const count=counts[line.id]||0;
      const done=count===line.quantity;
      const active=activeLine?.id===line.id;
      return <div key={line.id} className={"ps-item ps-guided-item "+(done?"ps-verified":active?"ps-active-item":"ps-waiting-item")} aria-current={active?"step":undefined}>
        <div className="ps-guided-row">
          {line.image?<img src={line.image} alt="" width="68" height="68"/>:<div className="ps-placeholder" aria-hidden="true"><PsIcon name="box" size={28}/></div>}
          <div className="ps-product"><small className="ps-line-kicker">{active?"SCAN THIS ITEM NOW":done?"VERIFIED":"UP NEXT · "+(i+1)}</small><strong>{line.title}</strong><span>{line.variantTitle||"Default variant"}</span>{!line.codes.length&&<small className="ps-error-text">Missing barcode in Shopify</small>}</div>
          <div className="ps-item-status"><strong className="ps-count">{count}<span>/{line.quantity}</span></strong><small>{done?"✓ Verified":active?"Scan "+(count+1)+" of "+line.quantity:"Waiting"}</small></div>
        </div>
        {active&&<div className="ps-guided-scan">
          <div className="ps-inline-icon ps-scan-wait"><PsIcon name="scan" size={21}/><strong>{!notePreviewed?"Read order notes first":notice?.error?"Remove incorrect item":"Waiting for barcode"}</strong>{notePreviewed&&!notice?.error&&<span className="ps-live-dot" aria-hidden="true"/>}</div>
          <form onSubmit={scan} className="ps-scanner">
            <label className="ps-field">Barcode · {line.title} {line.variantTitle||""}<input ref={input} value={raw} onChange={e=>setRaw(e.target.value)} disabled={busy||!employee||!!warning||!notePreviewed||!!notice?.error} autoComplete="off" autoCorrect="off" autoCapitalize="off" spellCheck={false} enterKeyHint="go" placeholder="Ready to scan…"/></label>
            <button type="submit" disabled={busy||!employee||!!warning||!notePreviewed||!!notice?.error||!raw.trim()}>Verify <PsIcon name="arrow" size={17}/></button>
          </form>
          <small>Scan with your scanner. Enter confirms automatically and advances after the required quantity.</small>
          {notice?.error&&<div role="alert" className="ps-feedback ps-error">{notice.text}<div className="ps-error-recovery"><p>Remove the incorrect or extra item before continuing.</p><button type="button" className="ps-secondary" onClick={()=>setNotice(null)}>Item removed — Continue scanning</button></div></div>}
        </div>}
      </div>;
    })}</div>
    {notice&&!notice.error&&<p className="ps-feedback ps-success ps-inline-icon" role="status"><PsIcon name="check"/>{notice.text}</p>}
    {note&&<section ref={stage==="notes"?nextAction:undefined} tabIndex={-1} className={"ps-note ps-note-final "+(noteConfirmed?"ps-note-confirmed":stage==="notes"?"ps-note-active":"")} aria-label="Order notes"><strong className="ps-inline-icon"><PsIcon name="note"/>{noteConfirmed?"Order notes · Confirmed":stage==="notes"?"NEXT ACTION · Follow order notes":"Order notes · Check after products"}</strong><p>{note}</p><button type="button" className={noteConfirmed?"ps-secondary":""} aria-pressed={noteConfirmed} disabled={busy||!!warning||!notePreviewed||(!noteConfirmed&&stage!=="notes")} onClick={()=>setAcknowledgedNote(noteConfirmed?null:note)}>{noteConfirmed?"✓ Notes read & followed":"Confirm notes read & followed"}</button></section>}
    {samples>0&&<section ref={stage==="samples"?nextAction:undefined} tabIndex={-1} className={"ps-manual-step "+(samplesConfirmed?"ps-manual-done":stage==="samples"?"ps-manual-active":"ps-manual-waiting")} aria-label="Complimentary samples"><div className="ps-manual-head"><div className="ps-manual-icon"><PsIcon name="gift" size={25}/></div><div><p className="ps-eyebrow">{samplesConfirmed?"COMPLETED":stage==="samples"?"NEXT ACTION":"AFTER PRODUCT CHECK"}</p><h3>Add {samples} free fragrance samples</h3><p>No barcode required.</p></div></div><button type="button" className={samplesConfirmed?"ps-secondary":""} aria-pressed={samplesConfirmed} disabled={busy||!!warning||(!samplesConfirmed&&stage!=="samples")} onClick={()=>setConfirmedSamples(samplesConfirmed?0:samples)}>{samplesConfirmed?"✓ Samples added":"Confirm samples added"}</button></section>}
    <section ref={stage==="wishes"?nextAction:undefined} tabIndex={-1} className={"ps-manual-step ps-wishes "+(wishesConfirmed?"ps-manual-done":stage==="wishes"?"ps-manual-active":"ps-manual-waiting")} aria-label="Handwritten wishes card">
      <div className="ps-manual-head"><div className="ps-manual-icon"><PsIcon name="note" size={25}/></div><div><p className="ps-eyebrow">{wishesConfirmed?"COMPLETED":stage==="wishes"?"NEXT ACTION":"REQUIRED FOR EVERY ORDER"}</p><h3>Write the wishes card</h3><p>Write the personal message and place the card inside the parcel.</p></div></div>
      <div className="ps-wishes-name"><small>NAME TO WRITE</small><strong>{order.customerName||order.recipient||"Check customer name in Shopify"}</strong>{order.recipient&&order.customerName&&order.recipient!==order.customerName&&<small>Shipping recipient: {order.recipient} · follow order notes if this is a gift.</small>}</div>
      <button type="button" className={wishesConfirmed?"ps-secondary":""} aria-pressed={wishesConfirmed} disabled={busy||!!warning||(!wishesConfirmed&&stage!=="wishes")} onClick={()=>setWishesConfirmed(!wishesConfirmed)}>{wishesConfirmed?"✓ Wishes card written & added":"Confirm wishes card written & added"}</button>
    </section>
    {complete&&<p className="ps-feedback ps-success ps-inline-icon" role="status"><PsIcon name="check"/> All packing checks completed. Ready to close the parcel.</p>}
    <details className="ps-options">
      <summary><span className="ps-summary-icon"><PsIcon name="settings"/></span><span className="ps-summary-text"><strong>Shipping settings</strong><small>{shipping.carrier||"Choose courier"} · {shipping.pickupDate} · {codEnabled?"COD €"+shipping.amount:"No collection"} · {shipping.pieces} parcel(s)</small></span><span className="ps-touch-expand" aria-hidden="true"></span></summary>
      <div className="ps-option-grid">
        <label className="ps-field">Courier<select value={shipping.carrier} onChange={e=>patchShipping("carrier",e.target.value)}><option value="">Choose courier</option><option>ACS</option><option>Geniki</option></select></label>
        <label className="ps-field">Pickup date<input type="date" min={today} value={shipping.pickupDate} onChange={e=>patchShipping("pickupDate",e.target.value)}/></label>
        <fieldset className="ps-cod-choice"><legend>Cash on delivery</legend><div className="ps-segmented">{[["auto","Auto"],["yes","Add COD"],["no","No collection"]].map(([value,label])=><button type="button" key={value} aria-pressed={shipping.cod===value} disabled={busy||order.country!=="GR"} className="ps-secondary" onClick={()=>patchShipping("cod",value)}>{label}</button>)}</div><small>{order.country!=="GR"?"COD is available for Greece only.":shipping.cod==="auto"?"Shopify determines the amount automatically.":shipping.cod==="yes"?"Enter the amount to collect below.":"No amount will be collected by the courier."}</small></fieldset>
        {codEnabled&&<label className="ps-field">Collect (€)<input type="number" inputMode="decimal" min=".01" step=".01" value={shipping.amount} onChange={e=>setShipping(s=>({...s,amount:e.target.value,cod:"yes"}))}/></label>}
        <TouchStepper label="Parcels" value={shipping.pieces} min={1} max={5} onChange={v=>patchShipping("pieces",v)} disabled={busy}/>
        {shipping.carrier==="Geniki"&&<TouchStepper label="Weight (kg)" value={shipping.weight} min={.01} max={999} step={.1} onChange={v=>patchShipping("weight",v)} disabled={busy}/>}
      </div>
      <div className="ps-option-footer"><small>Overrides apply only to this order.</small><button type="button" className="ps-secondary" onClick={()=>setShipping({carrier:order.carrier,pickupDate:today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"})}>Restore defaults</button></div>
    </details>
    <div ref={stage==="shipping"?nextAction:undefined} tabIndex={-1} className="ps-actionbar ps-packing-actions"><div className="ps-action-copy"><strong>{complete?"Packing checks complete":"Finish packing checks"}</strong><small>{!productsComplete?"Scan all products":!noteConfirmed?"Confirm order notes":!samplesConfirmed?"Confirm free samples":!wishesConfirmed?"Write and add the wishes card":notice?.error?"Remove the incorrect item":!validShipping?"Review shipping settings":"Ready to issue the shipping label"}</small></div><button className="ps-primary" type="button" disabled={busy||!employee||!!warning||!complete||!validShipping} onClick={submitPacking}><PsIcon name="print"/>{busy?"Preparing shipment…":"Complete & print label"}</button></div>
    <div className="ps-minor-actions"><button type="button" className="ps-secondary" disabled={busy} onClick={()=>{setCounts({});setScans([]);setConfirmedSamples(0);setWishesConfirmed(false);setAcknowledgedNote(null);setPreviewedNote(null);setRaw("");setNotice(null);input.current?.focus();}}><PsIcon name="refresh" size={17}/> Reset scans</button><button type="button" className="ps-secondary" disabled={busy} onClick={()=>setSkipOpen(v=>!v)} aria-expanded={skipOpen}>Skip order <PsIcon name="skip" size={17}/></button></div>
    {skipOpen&&<section className="ps-skip" aria-label="Skip order"><strong>Skip {order.name}?</strong><p>This order stays in the unfulfilled queue. No voucher will be created.</p>{(verified>0||confirmedSamples>0||wishesConfirmed)&&<p role="alert">Remove the packed items from the packing area before continuing. Checks will be reset.</p>}<div className="ps-actions"><button type="button" disabled={busy} onClick={onSkip}>Confirm skip &amp; continue</button><button type="button" className="ps-secondary" onClick={()=>setSkipOpen(false)}>Cancel</button></div></section>}
    {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{fetcher.data.error}</p>}
  </section>;
}

function PendingLabel({pending,fetcher,employee}){
  const [barcode,setBarcode]=useState("");
  const input=useRef(null);
  const busy=fetcher.state!=="idle";
  const labels=Array.isArray(pending.labels)?pending.labels:[];
  const verified=Array.isArray(pending.verified)?pending.verified:[];
  const result=fetcher.data;
  useEffect(()=>{if(!busy&&pending.state==="label")input.current?.focus();},[busy,pending.state,verified.length]);
  function send(intent){
    if(busy)return;
    fetcher.submit({intent,employee,sessionId:pending.id,barcode},{method:"post"});
    setBarcode("");
  }
  return <section className="ps-panel ps-work-panel ps-label-panel" aria-label="Verify shipping label">
    <div className="ps-order-head ps-current-head"><div><p className="ps-eyebrow">CURRENT PACKAGE</p><h2>{pending.orderName}</h2><p>{pending.carrier} · {pending.state==="label"?"Fulfilled — label verification required":"Shipment review"}</p></div></div>
    {result?.error&&<p className="ps-feedback ps-error" role="alert">{result.error}</p>}
    {result?.warnings?.length>0&&<p role="status">{result.warnings.join(" · ")}</p>}
    {pending.state==="label"?<>
      <div className="ps-feedback ps-success ps-inline-icon"><PsIcon name="check"/> Voucher issued · Shopify fulfillment confirmed</div>
      {result?.pdf&&<PrintDocuments result={result} onPrintEnd={()=>input.current?.focus()}/>}
      <div className="ps-progress-card"><div className="ps-progress-heading"><div><p className="ps-eyebrow">FINAL CHECK</p><strong>Shipping labels verified</strong></div><strong>{verified.length}<span> / {labels.length}</span></strong></div><progress max={labels.length||1} value={verified.length}/></div>
      <p>Apply the correct label to the package and scan its barcode. Verify every parcel before continuing.</p>
      <ul className="ps-label-list">{labels.map(n=><li key={n} className={verified.includes(n)?"ps-label-verified":""}><PsIcon name={verified.includes(n)?"check":"scan"} size={19}/><span>{n}</span><small>{verified.includes(n)?"Verified":"Awaiting scan"}</small></li>)}</ul>
      <div className="ps-scan-card"><div className="ps-scan-title"><div className="ps-scan-icon"><PsIcon name="scan" size={24}/></div><div><h3>Scan applied label</h3><p>The next order opens after verification.</p></div></div><form className="ps-scanner" onSubmit={e=>{e.preventDefault();if(barcode.trim())send("label");}}>
        <label className="ps-field">Shipping label barcode<input ref={input} value={barcode} onChange={e=>setBarcode(e.target.value)} disabled={busy} autoComplete="off" placeholder="Scan applied label"/></label><button disabled={busy||!barcode.trim()}>Verify label <PsIcon name="arrow" size={17}/></button>
      </form></div>
      <button type="button" className="ps-secondary" disabled={busy} onClick={()=>send("reprint")}><PsIcon name="print"/> Reprint existing shipping label</button>
      <small>No new voucher or fulfillment will be created. The next order opens after all label scans are correct.</small>
    </>:<>
      <p className="ps-feedback" role="status">{pending.state==="issuing"?"Shipment request in progress or awaiting recovery.":pending.message||"Review the existing courier request."}</p>
      <button type="button" disabled={busy} onClick={()=>send("recover")}>Check existing shipment &amp; print</button>
      <button type="button" className="ps-secondary" disabled={busy} onClick={()=>send("release")}>Return to queue if no voucher/request exists</button>
      <Link to="/app">Review in Prepare Orders</Link>
      <small>Do not generate another voucher for this package while its status is uncertain.</small>
    </>}
  </section>;
}

export default function PackingStation(){
  const {orders,selected,lines,warning,employees,country,carrier,next,after,today,pending,own,assigned,employee}=useLoaderData();
  const fetcher=useFetcher();
  const [chosen,setChosen]=useState([]);
  const [operator,setOperator]=useState(employee?.id||"");
  const [releaseOpen,setReleaseOpen]=useState(false);
  const busy=fetcher.state!=="idle";
  const navigate=useNavigate();
  const href=(changes={})=>"/app/packing-station?"+new URLSearchParams(Object.fromEntries(Object.entries({country,carrier,employee:employee?.id,after,...changes}).filter(([,v])=>v)));
  useEffect(()=>{setOperator(employee?.id||"");setChosen([]);setReleaseOpen(false);},[employee?.id,country,carrier,after,own.length]);
  function assign(){
    if(!employee||busy||!chosen.length)return;
    const data=new FormData();
    data.set("intent","assign");data.set("employee",employee.id);
    for(const id of orders.filter(o=>chosen.includes(o.id)).map(o=>o.id))data.append("orderIds",id);
    fetcher.submit(data,{method:"post"});
  }
  function skipOrder(){
    if(!selected||busy)return;
    fetcher.submit({intent:"skip",employee:employee.id,orderId:selected.id},{method:"post"});
  }
  function releaseBatch(){
    if(busy||pending||!employee)return;
    setReleaseOpen(false);
    fetcher.submit({intent:"releaseBatch",employee:employee.id},{method:"post"});
  }
  return <main className="packing-station">
    <header className="ps-header"><div className="ps-brand-icon"><PsIcon name="box" size={28}/></div><div className="ps-header-text"><p className="ps-eyebrow">MINE · COURIER APP</p><h1>Packing Station</h1><p>One order. One package. One verified label.</p></div><Link className="ps-back" to="/app">← Prepare Orders</Link></header>
    <Steps stage={pending?2:own.length?1:0}/>
    <div className="ps-operator"><div className="ps-operator-icon"><PsIcon name="user" size={23}/></div>
      <label className="ps-field ps-operator-field">Packing operator<select value={operator} disabled={busy} onChange={e=>{setOperator(e.target.value);navigate(href({employee:e.target.value,after:null}));}}><option value="">Select employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      {own.length>0&&<strong className="ps-chip ps-chip-blue">{own.length} assigned</strong>}
      {!own.length&&<button type="button" className="ps-secondary" disabled={busy} onClick={()=>navigate(href())}><PsIcon name="refresh" size={18}/> Refresh</button>}
    </div>
    {fetcher.data?.completed&&!pending&&<p className="ps-feedback ps-success" role="status">Shipping label verified. Package completed.</p>}
    {own.length>0?<div className="ps-layout">
      <aside className="ps-panel ps-queue"><div className="ps-section-heading"><h3>My queue</h3><PsIcon name="list"/></div><h2>{employee.name}</h2><p>{own.length} remaining · processed in order</p>{own.map((o,i)=><div className="ps-queue-link" aria-current={i===0?"page":undefined} key={o.id}><span className="ps-queue-index">{i+1}</span><div><strong>{o.orderName}</strong><span>{o.carrier} · {i===0?"In progress":"Queued"}</span></div>{i===0&&<PsIcon name="arrow" size={17}/>}</div>)}
      {!pending&&<><button type="button" className="ps-secondary" disabled={busy} onClick={()=>setReleaseOpen(v=>!v)}>Release remaining orders</button>{releaseOpen&&<div className="ps-skip"><small>Clear the packing area first. All remaining orders will return to the unfulfilled list.</small><button type="button" disabled={busy} onClick={releaseBatch}>Confirm release</button></div>}</>}
      </aside>
      {pending?<PendingLabel key={pending.id} pending={pending} fetcher={fetcher} employee={employee.id}/>:selected?<Scanner key={selected.id} order={selected} lines={lines} employees={employees} warning={warning} index={0} total={own.length} today={today} onSkip={skipOrder} fetcher={fetcher} employee={employee.id}/>:null}
    </div>:<section className="ps-panel ps-selection-panel" aria-label="Select unfulfilled orders">
      <div className="ps-order-head"><div><p className="ps-eyebrow">AVAILABLE FOR PACKING</p><h2>Unfulfilled orders</h2><p>Select the orders you want to prepare.</p></div><div className="ps-available-count"><strong>{orders.length}</strong><small>on this page</small></div></div>
      <Form method="get" className="ps-filters ps-filterbar">
        <input type="hidden" name="employee" value={employee?.id||""}/>
        <label className="ps-field">Country<select name="country" defaultValue={country}><option value="">All countries</option><option value="GR">Greece</option><option value="CY">Cyprus</option><option value="BG">Bulgaria</option></select></label>
        <label className="ps-field">Courier<select name="carrier" defaultValue={carrier}><option value="">All couriers</option><option>ACS</option><option>Geniki</option></select></label>
        <button className="ps-secondary" disabled={busy}>Apply filters</button>
      </Form>
      {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{fetcher.data.error}</p>}
      {!employee&&<p className="ps-feedback ps-info ps-inline-icon"><PsIcon name="user"/> Choose an employee above to select orders.</p>}
      <div className="ps-list-toolbar"><label className="ps-select-all"><input type="checkbox" disabled={!employee||busy||!orders.length} checked={orders.length>0&&orders.every(o=>chosen.includes(o.id))} onChange={e=>setChosen(e.target.checked?orders.map(o=>o.id):[])}/> Select all on this page</label><strong>{chosen.length} selected</strong></div>
      <div className="ps-items ps-order-list">{orders.map(o=><label key={o.id} className={"ps-item ps-select-order "+(chosen.includes(o.id)?"ps-selected":"")}><input type="checkbox" disabled={!employee||busy} checked={chosen.includes(o.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,o.id]:old.filter(id=>id!==o.id))}/><div className="ps-product"><strong>{o.name}</strong><span className="ps-customer">{o.recipient||"Recipient"}</span><div className="ps-meta"><CountryName country={o.country}/><span className="ps-carrier">{o.carrier||"Unassigned"}</span></div>{(o.note||o.tags?.length>0)&&<div className="ps-order-flags">{o.note&&<span className="ps-note-flag"><PsIcon name="note" size={14}/> Note</span>}{o.tags?.map(t=><span className="ps-tag" key={t}>{t}</span>)}</div>}</div><div className="ps-order-right"><PaymentChip cod={o.cod.enabled} financialStatus={o.financialStatus}/>{chosen.includes(o.id)&&<small>Selected</small>}</div></label>)}</div>
      {!orders.length&&<p>No unassigned orders on this page.</p>}
      {next&&<Link to={href({after:next})}>Next page →</Link>}
      <div className="ps-actionbar ps-selection-actions"><div className="ps-action-copy"><strong>{chosen.length} {chosen.length===1?"order":"orders"} selected</strong><small>{employee?"Assign to "+employee.name:"Choose a packing operator"}</small></div><button className="ps-primary" type="button" disabled={busy||!employee||!chosen.length} onClick={assign}>{busy?"Assigning…":"Start packing"} <PsIcon name="arrow"/></button></div>
      {assigned.length>0&&<details className="ps-options"><summary><strong>Assigned orders · {assigned.length}</strong><span className="ps-option-edit">View</span></summary><div className="ps-items">{assigned.map(o=><div className="ps-item" key={o.orderId}><div className="ps-product"><strong>{o.orderName}</strong><span>Assigned to {employees.find(e=>e.id===o.employeeId)?.name||"Employee"}</span></div><small>{o.state}</small></div>)}</div></details>}
    </section>}
  </main>;
}
