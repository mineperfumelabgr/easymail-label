import { useState, useRef, useEffect } from "react";
import { Form, Link, useLoaderData, useNavigate } from "react-router";
import { authenticate } from "../shopify.server";
import db from "../db.server";
import { adminGraphql } from "../services/acs-create-label.server";
import { rulesFor } from "../services/courier-workspace.server";
import { withOrderContacts } from "../services/shopify-order-details.server";
import { isPosOrder, isStorePickup, matchesFulfillmentScope } from "../services/order-display";
import { orderCod } from "../services/order-cod";
import { remainingLines, scanProduct, allVerified, giftSampleCount } from "../services/packing-station";
import "../styles/packing-station.css";

export async function loader({request}) {
  const {admin,session:{shop}}=await authenticate.admin(request);
  const p=new URL(request.url).searchParams;
  const country=p.get("country")||"", carrier=p.get("carrier")||"";
  const [rules,employees,queue]=await Promise.all([
    rulesFor(shop),
    db.employee.findMany({where:{shop},select:{id:true,name:true},orderBy:{name:"asc"}}),
    withOrderContacts(admin,fields=>`query($after:String){orders(first:25,after:$after,sortKey:CREATED_AT,query:"-source_name:pos -status:cancelled (fulfillment_status:unfulfilled OR fulfillment_status:partial OR fulfillment_status:unshipped)"){pageInfo{hasNextPage endCursor} nodes{id name note sourceName cancelledAt test displayFulfillmentStatus shippingLine{deliveryCategory} tags paymentGatewayNames totalOutstandingSet{shopMoney{amount currencyCode}} ${fields}}}}`,{after:p.get("after")})
  ]);
  const orders=queue.data.orders.nodes.filter(o=>!isPosOrder(o)&&!isStorePickup(o)&&matchesFulfillmentScope(o,"unfulfilled")&&o.shippingAddress)
    .map(o=>({id:o.id,name:o.name,country:o.shippingAddress.countryCodeV2,recipient:o.shippingAddress.name,carrier:rules[o.shippingAddress.countryCodeV2]||"",cod:orderCod(o),test:o.test,note:o.note||"",tags:o.tags||[]}))
    .filter(o=>(!country||o.country===country)&&(!carrier||o.carrier===carrier));
  const selected=p.get("order")==="none"?null:orders.find(o=>o.id===p.get("order"))||orders[0]||null;
  const today=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());
  let lines=[], warning="";
  if(selected)try {
    const {data}=await adminGraphql(admin,`query($id:ID!){order(id:$id){id sourceName cancelledAt note tags shippingLine{deliveryCategory} fulfillmentOrders(first:10){pageInfo{hasNextPage} nodes{status deliveryMethod{methodType} assignedLocation{location{id}} lineItems(first:50){pageInfo{hasNextPage} nodes{id remainingQuantity lineItem{id title variantTitle image{url} variant{id}}}}}}}`,{id:selected.id});
    if(!data.order||data.order.cancelledAt||isStorePickup(data.order))throw new Error("Cancelled, store pickup or unavailable order.");
    selected.note=data.order.note||""; selected.tags=data.order.tags||[];
    const ids=[...new Set(data.order.fulfillmentOrders.nodes.flatMap(g=>g.lineItems.nodes.filter(i=>i.remainingQuantity>0).map(i=>i.lineItem.variant?.id)).filter(Boolean))];
    const byId=new Map();
    for(let i=0;i<ids.length;i+=25){
      const response=await adminGraphql(admin,`query($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id product{productType} barcodes(first:20){nodes{value}}}}}`,{ids:ids.slice(i,i+25)});
      for(const variant of response.data.nodes.filter(Boolean))byId.set(variant.id,variant);
    }
    for(const group of data.order.fulfillmentOrders.nodes)for(const item of group.lineItems.nodes)if(item.lineItem.variant)item.lineItem.variant=byId.get(item.lineItem.variant.id)||item.lineItem.variant;
    lines=remainingLines(data.order);
  }catch(e){warning=e.message;}
  return {orders,selected,lines,warning,employees,country,carrier,today,next:queue.data.orders.pageInfo.hasNextPage?queue.data.orders.pageInfo.endCursor:null,after:p.get("after")};
}

function Scanner({order,lines,employees,warning,index,total,today,onSkip}){
  const [employee,setEmployee]=useState("");
  const [counts,setCounts]=useState({});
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
  const complete=productsComplete&&noteConfirmed&&samplesConfirmed;
  useEffect(()=>()=>{audio.current?.close().catch(()=>{});},[]);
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
    if(!employee||warning||!raw.trim())return;
    const r=scanProduct(lines,counts,raw);
    if(r.error){setNotice({error:true,text:r.error});tone(false);}
    else {setCounts(r.counts);setNotice({error:false,text:"Product verified"});tone(true);}
    setRaw("");input.current?.focus();
  }
  return <section className="ps-panel" aria-label="Current order">
    <div className="ps-order-head"><div><p className="ps-eyebrow">ORDER {index+1} OF {total} · CURRENT PAGE</p><h2>{order.name}</h2><p>{order.recipient||"Recipient"} · {order.country} · {order.carrier||"No courier assigned"}{order.test?" · TEST":""}</p></div><strong className="ps-chip">{order.cod.enabled?"COD":"Review payment"}</strong></div>
    <label className="ps-field">Prepared by<select value={employee} onChange={e=>{setEmployee(e.target.value);if(e.target.value)setTimeout(()=>input.current?.focus(),0);}}><option value="">Select employee</option>{employees.map(e=><option key={e.id} value={e.id}>{e.name}</option>)}</select></label>
    {order.tags?.length>0&&<div className="ps-tags" aria-label="Order tags"><strong>Order tags</strong><div>{order.tags.map(tag=><span className="ps-tag" key={tag}>{tag}</span>)}</div></div>}
    {note&&<section className={"ps-note "+(noteConfirmed?"ps-note-confirmed":"")} aria-label="Order notes"><strong>Order notes · Action required</strong><p>{note}</p><button type="button" className={noteConfirmed?"ps-secondary":""} aria-pressed={noteConfirmed} onClick={()=>setAcknowledgedNote(noteConfirmed?null:note)}>{noteConfirmed?"✓ Notes read & followed":"Confirm notes read & followed"}</button></section>}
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
      <label className="ps-field">Product barcode<input ref={input} value={raw} onChange={e=>setRaw(e.target.value)} disabled={!employee||!!warning} autoComplete="off" placeholder="Scan barcode and press Enter"/></label>
      <button type="submit" disabled={!employee||!!warning||!raw.trim()}>Verify</button>
    </form>
    {notice&&<p role={notice.error?"alert":"status"} className={"ps-feedback "+(notice.error?"ps-error":"ps-success")}>{notice.text}</p>}
    {complete?<p className="ps-feedback ps-success" role="status">All packing checks completed.</p>:productsComplete&&<p className="ps-feedback" role="status">Products verified. Complete remaining manual checks before shipping.</p>}
    <details className="ps-options">
      <summary><span><strong>Shipping settings</strong><small>{shipping.carrier||"Choose courier"} · {shipping.pickupDate} · {codEnabled?"COD €"+shipping.amount:"No COD"} · {shipping.pieces} parcel(s)</small></span><span className="ps-option-edit">Edit</span></summary>
      <div className="ps-option-grid">
        <label className="ps-field">Courier<select value={shipping.carrier} onChange={e=>patchShipping("carrier",e.target.value)}><option value="">Choose courier</option><option>ACS</option><option>Geniki</option></select></label>
        <label className="ps-field">Pickup date<input type="date" min={today} value={shipping.pickupDate} onChange={e=>patchShipping("pickupDate",e.target.value)}/></label>
        <label className="ps-field">Cash on delivery<select value={shipping.cod} onChange={e=>patchShipping("cod",e.target.value)} disabled={order.country!=="GR"}><option value="auto">Automatic (Shopify)</option><option value="yes">Yes — COD</option><option value="no">No COD</option></select></label>
        {codEnabled&&<label className="ps-field">Collect (€)<input type="number" min=".01" step=".01" value={shipping.amount} onChange={e=>setShipping(s=>({...s,amount:e.target.value,cod:"yes"}))}/></label>}
        <label className="ps-field">Parcels<input type="number" min="1" max="5" step="1" value={shipping.pieces} onChange={e=>patchShipping("pieces",e.target.value)}/></label>
        <label className="ps-field">Weight (kg)<input type="number" min=".01" step=".01" value={shipping.weight} onChange={e=>patchShipping("weight",e.target.value)}/></label>
      </div>
      <div className="ps-option-footer"><small>Overrides apply only to this order.</small><button type="button" className="ps-secondary" onClick={()=>setShipping({carrier:order.carrier,pickupDate:today,cod:"auto",amount:Number.isFinite(order.cod.amount)?order.cod.amount.toFixed(2):"",weight:"1",pieces:"1"})}>Restore defaults</button></div>
    </details>
    <div className="ps-actions"><button type="button" disabled title="Shipping integration is not enabled in this development version">Complete &amp; Print Shipping Label</button><button type="button" className="ps-secondary" onClick={()=>{setCounts({});setConfirmedSamples(0);setAcknowledgedNote(null);setRaw("");setNotice(null);input.current?.focus();}}>Reset scans</button><button type="button" className="ps-secondary" onClick={()=>setSkipOpen(v=>!v)} aria-expanded={skipOpen}>Skip order →</button></div>
    {skipOpen&&<section className="ps-skip" aria-label="Skip order"><strong>Skip {order.name}?</strong><p>This order stays in the unfulfilled queue. No voucher will be created.</p>{(verified>0||confirmedSamples>0)&&<p role="alert">Remove the packed items from the packing area before continuing. Checks will be reset.</p>}<div className="ps-actions"><button type="button" onClick={onSkip}>Confirm skip &amp; continue</button><button type="button" className="ps-secondary" onClick={()=>setSkipOpen(false)}>Cancel</button></div></section>}
    <small>Development preview · No labels are generated and no Shopify orders are fulfilled.</small>
  </section>;
}

export default function PackingStation(){
  const {orders,selected,lines,warning,employees,country,carrier,next,after,today}=useLoaderData();
  const navigate=useNavigate();
  const href=order=>"/app/packing-station?"+new URLSearchParams(Object.fromEntries(Object.entries({country,carrier,after,order}).filter(([,v])=>v)));
  function skipOrder(){
    if(!selected)return;
    const index=orders.findIndex(o=>o.id===selected.id);
    const nextOrder=orders[index+1];
    navigate(href(nextOrder?.id||"none"));
  }
  return <main className="packing-station">
    <header className="ps-header"><div><p className="ps-eyebrow">MINE · COURIER APP</p><h1>Packing Station</h1><p>Scan. Pack. Verify.</p></div><Link to="/app">Prepare Orders</Link></header>
    <p className="ps-preview">Development preview · Read-only Shopify order data · Shipping disabled</p>
    <Form method="get" className="ps-filters">
      <label className="ps-field">Country<select name="country" defaultValue={country}><option value="">All countries</option><option value="GR">Greece</option><option value="CY">Cyprus</option><option value="BG">Bulgaria</option></select></label>
      <label className="ps-field">Courier<select name="carrier" defaultValue={carrier}><option value="">All couriers</option><option>ACS</option><option>Geniki</option></select></label>
      <button>Apply</button>
    </Form>
    <div className="ps-layout">
      <aside className="ps-panel ps-queue"><h2>Order queue</h2><p>{orders.length} unfulfilled orders on this page</p>{orders.map(o=><Link className="ps-queue-link" aria-current={o.id===selected?.id?"page":undefined} key={o.id} to={href(o.id)}><strong>{o.name}</strong><span>{o.country} · {o.carrier||"Unassigned"}</span></Link>)}{next&&<Link to={"/app/packing-station?"+new URLSearchParams({country,carrier,after:next})}>Next page →</Link>}</aside>
      {selected?<Scanner key={selected.id} order={selected} lines={lines} employees={employees} warning={warning} index={orders.findIndex(o=>o.id===selected.id)} total={orders.length} today={today} onSkip={skipOrder}/>:<section className="ps-panel"><h2>{orders.length?"Select an unfulfilled order":"No pending orders on this page"}</h2><p>Choose an order or open the next page.</p></section>}
    </div>
  </main>;
}
