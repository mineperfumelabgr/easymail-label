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
import { scanProduct, allVerified, giftSampleCount } from "../services/packing-station";
import "../styles/packing-station.css";

export async function loader({request}) {
  const {admin,session:{shop}}=await authenticate.admin(request);
  const p=new URL(request.url).searchParams;
  const country=p.get("country")||"", carrier=p.get("carrier")||"";
  const employeeId=p.get("employee")||"";
  const [rules,employees,queue,reservations]=await Promise.all([
    rulesFor(shop),
    db.employee.findMany({where:{shop},select:{id:true,name:true},orderBy:{name:"asc"}}),
    withOrderContacts(admin,fields=>`query($after:String){orders(first:25,after:$after,sortKey:CREATED_AT,query:"-source_name:pos -status:cancelled (fulfillment_status:unfulfilled OR fulfillment_status:partial OR fulfillment_status:unshipped)"){pageInfo{hasNextPage endCursor} nodes{id name note sourceName cancelledAt test displayFulfillmentStatus shippingLine{deliveryCategory} tags paymentGatewayNames totalOutstandingSet{shopMoney{amount currencyCode}} ${fields}}}}`,{after:p.get("after")}),
    packingQueue(admin,shop,employeeId)
  ]);
  const reserved=new Set(reservations.assigned.map(r=>r.orderId));
  const orders=queue.data.orders.nodes.filter(o=>!reserved.has(o.id)).filter(o=>!isPosOrder(o)&&!isStorePickup(o)&&matchesFulfillmentScope(o,"unfulfilled")&&o.shippingAddress)
    .map(o=>({id:o.id,name:o.name,country:o.shippingAddress.countryCodeV2,recipient:o.shippingAddress.name,carrier:rules[o.shippingAddress.countryCodeV2]||"",cod:orderCod(o),test:o.test,note:o.note||"",tags:o.tags||[]}))
    .filter(o=>(!country||o.country===country)&&(!carrier||o.carrier===carrier));
  const current=reservations.own[0]||null;
  const pending=current&&current.state!=="queued"?current:null;
  const today=packingToday();
  let selected=null,lines=[],warning="";
  if(current&&!pending){
    selected={id:current.orderId,name:current.orderName,carrier:current.carrier,country:"",recipient:"",cod:{enabled:false,amount:0},note:"",tags:[]};
    try{
      const summary=await packingOrderSummary(admin,current.orderId);
      if(!summary||!summary.shippingAddress)throw new Error("Order or shipping address no longer available.");
      Object.assign(selected,{country:summary.shippingAddress.countryCodeV2,recipient:summary.shippingAddress.name,cod:orderCod(summary),test:summary.test,note:summary.note||"",tags:summary.tags||[]});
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

function Scanner({order,lines,employees,warning,index,total,today,onSkip,fetcher,employee}){
  const [counts,setCounts]=useState({});
  const [scans,setScans]=useState([]);
  const busy=fetcher.state!=="idle";
  const [raw,setRaw]=useState("");
  const [notice,setNotice]=useState(null);
  const [shipping,setShipping]=useState({carrier:order.carrier,pickupDate:today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"});
  const [skipOpen,setSkipOpen]=useState(false);
  const [acknowledgedNote,setAcknowledgedNote]=useState(null);
  const [confirmedSamples,setConfirmedSamples]=useState(0);
  const note=String(order.note||"").trim();
  const noteConfirmed=!note||acknowledgedNote===note;
  const samples=giftSampleCount(lines);
  const samplesConfirmed=!samples||confirmedSamples===samples;
  const codEnabled=order.country==="GR"&&(shipping.cod==="yes"||(shipping.cod==="auto"&&order.cod.enabled));
  const patchShipping=(key,value)=>setShipping(s=>({...s,[key]:value}));
  const input=useRef(null), audio=useRef(null);
  const verified=lines.reduce((n,line)=>n+(counts[line.id]||0),0);
  const required=lines.reduce((n,line)=>n+line.quantity,0);
  const productsComplete=allVerified(lines,counts);
  const complete=productsComplete&&noteConfirmed&&samplesConfirmed&&!notice?.error;
  const validShipping=["ACS","Geniki"].includes(shipping.carrier)&&shipping.pickupDate>=today&&Number.isInteger(Number(shipping.pieces))&&Number(shipping.pieces)>=1&&Number(shipping.pieces)<=5&&Number(shipping.weight)>0&&(!codEnabled||Number(shipping.amount)>0);
  useEffect(()=>()=>{audio.current?.close().catch(()=>{});},[]);
  useEffect(()=>{if(employee&&!warning)input.current?.focus();},[employee,warning]);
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
    if(busy||!employee||warning||notice?.error||!raw.trim())return;
    const r=scanProduct(lines,counts,raw);
    if(r.error){setNotice({error:true,text:r.error});tone(false);}
    else {setCounts(r.counts);setScans(old=>[...old,raw.trim()]);setNotice({error:false,text:"Product verified"});tone(true);}
    setRaw("");input.current?.focus();
  }
  function submitPacking(){
    if(!complete||!validShipping||!employee||warning||busy)return;
    const data=new FormData();
    for(const [key,value] of Object.entries({...shipping,intent:"complete",orderId:order.id,employee,note:acknowledgedNote||"",samples:String(confirmedSamples)}))data.set(key,value);
    for(const code of scans)data.append("scan",code);
    fetcher.submit(data,{method:"post"});
  }
  return <section className="ps-panel" aria-label="Current order">
    <div className="ps-order-head"><div><p className="ps-eyebrow">ORDER {index+1} OF {total} · CURRENT PAGE</p><h2>{order.name}</h2><p>{order.recipient||"Recipient"} · {order.country} · {order.carrier||"No courier assigned"}{order.test?" · TEST":""}</p></div><strong className="ps-chip">{order.cod.enabled?"COD":"Review payment"}</strong></div>
    <p className="ps-eyebrow">ASSIGNED TO {employees.find(e=>e.id===employee)?.name||"Employee"}</p>
    {order.tags?.length>0&&<div className="ps-tags" aria-label="Order tags"><strong>Order tags</strong><div>{order.tags.map(tag=><span className="ps-tag" key={tag}>{tag}</span>)}</div></div>}
    {note&&<section className={"ps-note "+(noteConfirmed?"ps-note-confirmed":"")} aria-label="Order notes"><strong>Order notes · Action required</strong><p>{note}</p><button type="button" className={noteConfirmed?"ps-secondary":""} aria-pressed={noteConfirmed} disabled={busy} onClick={()=>{setAcknowledgedNote(noteConfirmed?null:note);input.current?.focus();}}>{noteConfirmed?"✓ Notes read & followed":"Confirm notes read & followed"}</button></section>}
    {warning&&<p role="alert" className="ps-feedback ps-error">{warning}</p>}
    <div className="ps-progress-heading"><strong>Products verified</strong><strong>{verified}/{required}</strong></div>
    <progress max={required||1} value={verified} aria-label="Products verified"/>
    <div className="ps-items">{lines.map(line=><div key={line.id} className={"ps-item "+((counts[line.id]||0)===line.quantity?"ps-verified":"")}>
      {line.image?<img src={line.image} alt="" width="68" height="68"/>:<div className="ps-placeholder" aria-hidden="true">—</div>}
      <div className="ps-product"><strong>{line.title}</strong><span>{line.variantTitle||"Default variant"}</span>{!line.codes.length&&<small className="ps-error-text">Missing barcode in Shopify</small>}</div>
      <strong className="ps-count">{counts[line.id]||0}/{line.quantity}</strong>
    </div>)}
    {samples>0&&<div className={"ps-item ps-gift "+(samplesConfirmed?"ps-verified":"")}><div className="ps-placeholder" aria-hidden="true">✦</div><div className="ps-product"><strong>Complimentary samples</strong><span>Add {samples} free fragrance samples · no barcode required</span><button type="button" className="ps-secondary" aria-pressed={samplesConfirmed} disabled={!employee||!!warning} onClick={()=>{setConfirmedSamples(samplesConfirmed?0:samples);input.current?.focus();}}>{samplesConfirmed?"✓ Samples added":"Confirm samples added"}</button></div><strong className="ps-count">{samplesConfirmed?samples:0}/{samples}</strong></div>}
    </div>
    <form onSubmit={scan} className="ps-scanner">
      <label className="ps-field">Product barcode<input ref={input} value={raw} onChange={e=>setRaw(e.target.value)} disabled={busy||!employee||!!warning||!!notice?.error} autoComplete="off" placeholder="Scan barcode and press Enter"/></label>
      <button type="submit" disabled={busy||!employee||!!warning||!!notice?.error||!raw.trim()}>Verify</button>
    </form>
    {notice&&<div role={notice.error?"alert":"status"} className={"ps-feedback "+(notice.error?"ps-error":"ps-success")}>{notice.text}{notice.error&&<div className="ps-error-recovery"><p>Remove the incorrect or extra item before continuing.</p><button type="button" className="ps-secondary" onClick={()=>{setNotice(null);setTimeout(()=>input.current?.focus(),0);}}>Item removed — Continue scanning</button></div>}</div>}
    {complete?<p className="ps-feedback ps-success" role="status">All packing checks completed.</p>:productsComplete&&<p className="ps-feedback" role="status">Products verified. Complete remaining manual checks before shipping.</p>}
    <details className="ps-options">
      <summary><span><strong>Shipping settings</strong><small>{shipping.carrier||"Choose courier"} · {shipping.pickupDate} · {codEnabled?"COD €"+shipping.amount:"No COD"} · {shipping.pieces} parcel(s)</small></span><span className="ps-option-edit">Edit</span></summary>
      <div className="ps-option-grid">
        <label className="ps-field">Courier<select value={shipping.carrier} onChange={e=>patchShipping("carrier",e.target.value)}><option value="">Choose courier</option><option>ACS</option><option>Geniki</option></select></label>
        <label className="ps-field">Pickup date<input type="date" min={today} value={shipping.pickupDate} onChange={e=>patchShipping("pickupDate",e.target.value)}/></label>
        <label className="ps-field">Cash on delivery<select value={shipping.cod} onChange={e=>patchShipping("cod",e.target.value)} disabled={order.country!=="GR"}><option value="auto">Automatic (Shopify)</option><option value="yes">Yes — COD</option><option value="no">No COD</option></select></label>
        {codEnabled&&<label className="ps-field">Collect (€)<input type="number" min=".01" step=".01" value={shipping.amount} onChange={e=>setShipping(s=>({...s,amount:e.target.value,cod:"yes"}))}/></label>}
        <label className="ps-field">Parcels<input type="number" min="1" max="5" step="1" value={shipping.pieces} onChange={e=>patchShipping("pieces",e.target.value)}/></label>
        {shipping.carrier==="Geniki"&&<label className="ps-field">Weight (kg)<input type="number" min=".01" step=".01" value={shipping.weight} onChange={e=>patchShipping("weight",e.target.value)}/></label>}
      </div>
      <div className="ps-option-footer"><small>Overrides apply only to this order.</small><button type="button" className="ps-secondary" onClick={()=>setShipping({carrier:order.carrier,pickupDate:today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"})}>Restore defaults</button></div>
    </details>
    <div className="ps-actions"><button type="button" disabled={busy||!employee||!!warning||!complete||!validShipping} onClick={submitPacking}>{busy?"Preparing shipment…":"Complete & Print Shipping Label"}</button><button type="button" className="ps-secondary" disabled={busy} onClick={()=>{setCounts({});setScans([]);setConfirmedSamples(0);setAcknowledgedNote(null);setRaw("");setNotice(null);input.current?.focus();}}>Reset scans</button><button type="button" className="ps-secondary" disabled={busy} onClick={()=>setSkipOpen(v=>!v)} aria-expanded={skipOpen}>Skip order →</button></div>
    {skipOpen&&<section className="ps-skip" aria-label="Skip order"><strong>Skip {order.name}?</strong><p>This order stays in the unfulfilled queue. No voucher will be created.</p>{(verified>0||confirmedSamples>0)&&<p role="alert">Remove the packed items from the packing area before continuing. Checks will be reset.</p>}<div className="ps-actions"><button type="button" disabled={busy} onClick={onSkip}>Confirm skip &amp; continue</button><button type="button" className="ps-secondary" onClick={()=>setSkipOpen(false)}>Cancel</button></div></section>}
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
  return <section className="ps-panel" aria-label="Verify shipping label">
    <div className="ps-order-head"><div><p className="ps-eyebrow">CURRENT PACKAGE</p><h2>{pending.orderName}</h2><p>{pending.carrier} · {pending.state==="label"?"Fulfilled — label verification required":"Shipment review"}</p></div></div>
    {result?.error&&<p className="ps-feedback ps-error" role="alert">{result.error}</p>}
    {result?.warnings?.length>0&&<p role="status">{result.warnings.join(" · ")}</p>}
    {pending.state==="label"?<>
      <p className="ps-feedback ps-success">Voucher issued and Shopify fulfillment confirmed.</p>
      {result?.pdf&&<PrintDocuments result={result} onPrintEnd={()=>input.current?.focus()}/>}
      <div className="ps-progress-heading"><strong>Shipping labels verified</strong><strong>{verified.length}/{labels.length}</strong></div>
      <p>Apply the correct label to the package and scan its barcode. Verify every parcel before continuing.</p>
      <ul className="ps-label-list">{labels.map(n=><li key={n}>{verified.includes(n)?"✓ ":"○ "}{n}</li>)}</ul>
      <form className="ps-scanner" onSubmit={e=>{e.preventDefault();if(barcode.trim())send("label");}}>
        <label className="ps-field">Shipping label barcode<input ref={input} value={barcode} onChange={e=>setBarcode(e.target.value)} disabled={busy} autoComplete="off" placeholder="Scan applied label"/></label><button disabled={busy||!barcode.trim()}>Verify label</button>
      </form>
      <button type="button" className="ps-secondary" disabled={busy} onClick={()=>send("reprint")}>Reprint existing shipping label</button>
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
    <header className="ps-header"><div><p className="ps-eyebrow">MINE · COURIER APP</p><h1>Packing Station</h1><p>Scan. Pack. Verify.</p></div><Link to="/app">Prepare Orders</Link></header>
    <div className="ps-filters">
      <label className="ps-field">Employee<select value={operator} disabled={busy} onChange={e=>{setOperator(e.target.value);navigate(href({employee:e.target.value,after:null}));}}><option value="">Select employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
      {own.length>0&&<strong className="ps-chip">{own.length} assigned order(s)</strong>}
      {!own.length&&<button type="button" className="ps-secondary" disabled={busy} onClick={()=>navigate(href())}>Refresh orders</button>}
    </div>
    {fetcher.data?.completed&&!pending&&<p className="ps-feedback ps-success" role="status">Shipping label verified. Package completed.</p>}
    {own.length>0?<div className="ps-layout">
      <aside className="ps-panel ps-queue"><h2>Assigned to {employee.name}</h2><p>{own.length} remaining · processed in order</p>{own.map((o,i)=><div className="ps-queue-link" aria-current={i===0?"page":undefined} key={o.id}><strong>{o.orderName}</strong><span>{o.carrier} · {i===0?"Current":"Queued"}</span></div>)}
      {!pending&&<><button type="button" className="ps-secondary" disabled={busy} onClick={()=>setReleaseOpen(v=>!v)}>Release remaining orders</button>{releaseOpen&&<div className="ps-skip"><small>Clear the packing area first. All remaining orders will return to the unfulfilled list.</small><button type="button" disabled={busy} onClick={releaseBatch}>Confirm release</button></div>}</>}
      </aside>
      {pending?<PendingLabel key={pending.id} pending={pending} fetcher={fetcher} employee={employee.id}/>:selected?<Scanner key={selected.id} order={selected} lines={lines} employees={employees} warning={warning} index={0} total={own.length} today={today} onSkip={skipOrder} fetcher={fetcher} employee={employee.id}/>:null}
    </div>:<section className="ps-panel" aria-label="Select unfulfilled orders">
      <div className="ps-order-head"><div><h2>Unfulfilled orders</h2><p>Choose an employee, select orders and start packing.</p></div><strong className="ps-chip">{chosen.length} selected</strong></div>
      <Form method="get" className="ps-filters">
        <input type="hidden" name="employee" value={employee?.id||""}/>
        <label className="ps-field">Country<select name="country" defaultValue={country}><option value="">All countries</option><option value="GR">Greece</option><option value="CY">Cyprus</option><option value="BG">Bulgaria</option></select></label>
        <label className="ps-field">Courier<select name="carrier" defaultValue={carrier}><option value="">All couriers</option><option>ACS</option><option>Geniki</option></select></label>
        <button disabled={busy}>Apply</button>
      </Form>
      {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{fetcher.data.error}</p>}
      <label className="ps-select-all"><input type="checkbox" disabled={!employee||busy||!orders.length} checked={orders.length>0&&orders.every(o=>chosen.includes(o.id))} onChange={e=>setChosen(e.target.checked?orders.map(o=>o.id):[])}/> Select all on this page</label>
      <div className="ps-items">{orders.map(o=><label key={o.id} className="ps-item ps-select-order"><input type="checkbox" disabled={!employee||busy} checked={chosen.includes(o.id)} onChange={e=>setChosen(old=>e.target.checked?[...old,o.id]:old.filter(id=>id!==o.id))}/><div className="ps-product"><strong>{o.name}</strong><span>{o.recipient||"Recipient"} · {o.country} · {o.carrier||"Unassigned"}</span>{o.tags?.length>0&&<small>{o.tags.join(" · ")}</small>}</div><span className="ps-chip">{o.cod.enabled?"COD":"No COD"}</span></label>)}</div>
      {!orders.length&&<p>No unassigned orders on this page.</p>}
      {next&&<Link to={href({after:next})}>Next page →</Link>}
      <button type="button" disabled={busy||!employee||!chosen.length} onClick={assign}>{busy?"Assigning…":"Start packing · "+chosen.length+" order(s)"}</button>
      {assigned.length>0&&<details className="ps-options"><summary><strong>Assigned orders · {assigned.length}</strong><span className="ps-option-edit">View</span></summary><div className="ps-items">{assigned.map(o=><div className="ps-item" key={o.orderId}><div className="ps-product"><strong>{o.orderName}</strong><span>Assigned to {employees.find(e=>e.id===o.employeeId)?.name||"Employee"}</span></div><small>{o.state}</small></div>)}</div></details>}
    </section>}
  </main>;
}
