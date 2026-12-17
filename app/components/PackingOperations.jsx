import {useEffect,useState,useRef} from "react";
import {Form,Link,useFetcher,useLoaderData} from "react-router";
import {prepareA4,printShippingPdf,printerSettings,warmPrinter,printerInfo} from "../services/bluetooth-printer.client";
import {ShippingLabelPrint} from "./BluetoothShippingLabel";
import {manualReasons} from "../services/packing-station";

const formatTime=value=>value?new Date(value).toLocaleString("en-GB",{timeZone:"Europe/Athens",dateStyle:"short",timeStyle:"short"}):"—";
export function OperationsNav({view,activeBatch=false}){
  const sections=[["overview","Overview","▦"],["packing","Packing Station","▣"],["handover","Daily Handover","⇥"],["history","History","↺"],["printer","Printer settings","⚙"]];
  return <nav className="po-nav" aria-label="Warehouse navigation">{sections.map(([key,label,icon])=><Link key={key} to={"/packing?view="+key} aria-current={key===view?"page":undefined} onClick={e=>{if(key===view&&["handover","history"].includes(view)){e.preventDefault();document.querySelector(".po-operations .po-panel")?.scrollIntoView({block:"start"});return;}if(activeBatch&&key!==view&&!window.confirm("Leave packing? Assigned orders stay reserved, but unsubmitted product checks must be repeated."))e.preventDefault();}}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav>;
}
function Metric({label,value,description}){
  return <div className="po-metric"><small>{label}</small><strong>{value}</strong><span>{description}</span></div>;
}
export function AuditHistory({entries=[],query="",admin=false}){
  const fetcher=useFetcher(),busy=fetcher.state!=="idle";
  return <section className="ps-panel po-panel" style={{minHeight:"calc(100dvh - 24px)",scrollMarginTop:8}}><div className="ps-section-heading"><h2>Operational history</h2><span>Last 90 days · latest 150 matching events</span></div>
    <Form method="get" className="po-search"><input type="hidden" name="view" value="history"/><input name="q" defaultValue={query} placeholder="Order, customer, voucher or operator" aria-label="Search history"/><button className="ps-secondary">Search</button></Form>
    {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{fetcher.data.error}</p>}{fetcher.data?.message&&<p className="ps-feedback ps-success">{fetcher.data.message}</p>}
    {fetcher.data?.pdf&&<ShippingLabelPrint result={fetcher.data} standalone/>}
    {!entries.length&&<p>No matching recorded operations. History starts when this update is installed.</p>}
    {entries.map(e=>{const check=e.productCheck?.details|| (e.action==="product_check"?e.details:null),manual=Array.isArray(check?.manual)?check.manual:[];const labels={voucher_cancelled:"Voucher cancelled",product_check:"Product checks submitted",completed:e.details?.pickup?"Ready for store pickup":"Shipping labels verified",assign:"Batch assigned",skip:"Order skipped",release:"Order released",release_batch:"Batch released",reprint:"Existing label retrieved",handover:"Handover confirmed",handover_reprint:"Pickup list retrieved"};return <article key={e.id} className="po-event"><div className="po-event-head"><strong>{e.orderName||e.carrier||labels[e.action]||e.action}{e.customerName&&" · "+e.customerName}</strong><span>{formatTime(e.createdAt)}</span></div><div className="po-event-meta">{labels[e.action]||e.action} · {e.employeeName}{e.carrier&&e.orderName?" · "+e.carrier:""}{e.pickupDate?" · Date "+e.pickupDate:""}</div>
      {check&&<p className={manual.length?"po-warning":"po-good"}>{check.scanned||0} scanned · {manual.length} manual</p>}
      {manual.length>0&&<details><summary>Manual verification details ({manual.length})</summary>{manual.map((m,i)=><p key={i}>{m.title} {m.variantTitle} — {manualReasons[m.reason]||m.reason}</p>)}</details>}
      {e.action==="assign"&&<details><summary>{e.details?.orders?.length||0} orders · Pickup {e.details?.pickupDate}</summary><p>{e.details?.orders?.join(", ")}</p></details>}
      {e.action==="release_batch"&&<p>{e.details?.count||0} orders returned to unfulfilled</p>}
      {e.details?.voucher&&<p>Voucher: <strong>{e.details.voucher}</strong></p>}
      {e.action==="completed"&&e.details?.assignedAt&&<small>Elapsed since assignment: {Math.max(0,Math.round((new Date(e.createdAt)-new Date(e.details.assignedAt))/60000))} min (includes queue time)</small>}
      {e.action==="handover"&&<p>{e.details?.number?"List "+e.details.number+" · ":""}{e.details?.orders??"—"} vouchers</p>}
      {e.action==="handover"&&e.details?.messages?.map((message,i)=><small key={i}>{message}</small>)}
      {!admin&&e.action==="completed"&&!e.details?.pickup&&<button type="button" className="ps-secondary" disabled={busy} onClick={()=>fetcher.submit({intent:"historyReprint",auditId:e.id},{method:"post"})}>Reprint existing label</button>}
    </article>})}
  </section>;
}
function ListPrint({result}){
  const [ready,setReady]=useState(null),[error,fail]=useState("");
  const target=useRef(null),sheet=useRef(null);
  useEffect(()=>{
    let live=true;
    const pages=document.createElement("div");
    pages.id="mine-list-a4";pages.style.display="none";
    document.body.appendChild(pages);
    setReady(false);fail("");
    prepareA4(result.pdf,pages).then(()=>{if(live){setReady(result);target.current?.scrollIntoView({block:"center"});if(result.quickPrint)print();}}).catch(e=>{if(live)fail(e.message);});
    return ()=>{live=false;pages.remove();sheet.current?.remove();};
  },[result]);
  function print(){
    const style=document.createElement("style");
    style.textContent="@page{size:A4 portrait;margin:6mm}@media print{html,body{height:auto!important;overflow:visible!important;margin:0!important;padding:0!important;background:white!important}body>*:not(#mine-list-a4){display:none!important}body>#mine-list-a4{display:block!important}#mine-list-a4 img{display:block;width:100%;height:283mm;object-fit:contain;break-after:page;break-inside:avoid}#mine-list-a4 img:last-child{break-after:auto}}";
    sheet.current?.remove();sheet.current=style;
    document.head.appendChild(style);
    window.addEventListener("afterprint",()=>style.remove(),{once:true});
    window.print();
  }
  return error?<p role="alert">{error}</p>:<button type="button" ref={target} disabled={ready!==result} onClick={print}>{ready===result?"Print A4 · "+result.documentName:"Preparing A4…"}</button>;
}

function Handover({handover}){
  const fetcher=useFetcher(),busy=fetcher.state!=="idle",d=handover;
  const [confirm,setConfirm]=useState("");
  const [printing,mark]=useState(false),[notice,show]=useState("");
  const sent=useRef(null);
  useEffect(()=>{
    const result=fetcher.data;
    if(!result?.thermal||sent.current===result)return;
    sent.current=result;mark(true);show("Sending voucher to VEVOR…");
    (async()=>{
      await warmPrinter();
      if(!printerInfo().connected)throw new Error("Connect the VEVOR and retry.");
      await printShippingPdf(result.pdf,{...printerSettings(),compression:"raw"});
      show("Voucher sent to VEVOR. Check the printed label.");
    })().catch(e=>show(e.message)).finally(()=>mark(false));
  },[fetcher.data]);
  function voucherAction(intent,carrier,v){
    if(busy||printing)return;
    if(intent==="voucherCancel"&&!window.confirm("Cancel "+carrier+" voucher "+v.voucher+" for "+[v.orderName,v.name].filter(Boolean).join(" ")+"? This cancels all linked parcels. Shopify fulfillment is not reversed."))return;
    setConfirm("");show("");
    fetcher.submit({intent,carrier,key:v.key,voucher:v.voucher,date:d.date,confirmed:"yes"},{method:"post"});
  }
  const send=(intent,number)=>{setConfirm("");fetcher.submit({intent,date:d.date,confirmed:"yes",...(number?{number}:{})},{method:"post"});};
  const cards=[["ACS",d.acs,"Pickup date","acsGenerate"],["Geniki",d.geniki,"Voucher creation date","genikiFinalize"]];
  return <section className="ps-panel po-panel" style={{minHeight:"calc(100dvh - 24px)",scrollMarginTop:8}}><div className="ps-section-heading"><h2>Daily Handover</h2></div>
    <Form method="get" className="po-search"><input type="hidden" name="view" value="handover"/><label className="ps-field">Date<input type="date" name="date" defaultValue={d.date} max={d.today} required/></label><button className="ps-secondary">Show date</button></Form>
    {d.sandbox&&<p className="ps-feedback ps-info">Test store · no live ACS requests</p>}
    {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{fetcher.data.error}</p>}
    {fetcher.data?.message&&<p className="ps-feedback ps-success" role="status">{fetcher.data.message}</p>}
    {fetcher.data?.warnings?.length>0&&<div className="ps-feedback ps-error"><strong>ACS reported unprinted vouchers</strong>{fetcher.data.warnings.map(x=><p key={x}>{x}</p>)}</div>}
    {notice&&<p role="status">{notice}</p>}
    {fetcher.data?.pdf&&!fetcher.data.thermal&&<ListPrint result={fetcher.data}/>}
    <div className="po-couriers">{cards.map(([name,card,basis,intent])=>{const blocked=card.blocked?.length||card.future?.length||card.warning||["issuing","review"].includes(card.lock);return <article className="po-courier" key={name}><div className="po-event-head"><h2 style={{color:name==="ACS"?"#af232c":"#174d94"}}>{name}</h2><span>{basis} · {d.date}</span></div>
      <details className="po-vouchers">
        <summary style={{cursor:"pointer",padding:"14px",borderRadius:10,background:"#eaf1fa",color:"#172536",fontSize:18,fontWeight:700}}>Vouchers · {card.vouchers.length}</summary>
        {card.vouchers.map(v=><div key={v.key} style={{padding:"12px 0",borderBottom:"1px solid #dfe5ec"}}>
          <strong>{[v.orderName,v.name].filter(Boolean).join(" · ")}</strong>
          <p>{[v.voucher,...v.numbers].join(" · ")}</p>
          <div className="ps-actions"><button type="button" className="ps-secondary" disabled={busy||printing} onClick={()=>voucherAction("voucherCopy",name,v)}>Reprint voucher</button>
          <button type="button" className="ps-secondary" style={{color:"#a5262d"}} disabled={busy||printing||["issuing","review"].includes(card.lock)} onClick={()=>voucherAction("voucherCancel",name,v)}>Delete voucher</button></div>
        </div>)}
      </details>
      {card.last&&<p>Last station handover: {card.last.employeeName} · {formatTime(card.last.createdAt)}</p>}
      {card.record&&<p className="po-good">Geniki confirmed · {formatTime(card.record.finalizedAt)}{card.newAfterClose?" · "+card.newAfterClose+" newer vouchers":""}</p>}
      {card.warning&&<p className="ps-feedback ps-error">Courier data unavailable: {card.warning}</p>}
      {card.blocked?.length>0&&<div className="ps-feedback ps-error"><strong>Finish shipping label checks first</strong>{card.blocked.map(r=><p key={r.orderName}>{r.orderName} · {r.state}</p>)}</div>}
      {card.future?.length>0&&<div className="ps-feedback ps-info"><strong>Future pickup in this creation day</strong>{card.future.map(r=><p key={r.orderName}>{r.orderName} · {r.pickupDate}</p>)}<p>Geniki closes by creation date. Select this creation date again when every parcel is ready for collection.</p></div>}
      {["issuing","review"].includes(card.lock)&&<p className="ps-feedback ps-error">Previous request needs review in Shopify. Do not send it again before checking.</p>}
      {name==="ACS"&&card.lists?.length>0&&<div className="po-lists"><strong>Existing pickup lists</strong>{card.lists.map(l=><div key={l.pickupListNo}><span>#{l.pickupListNo} · {l.listVouchersCount} vouchers</span><button type="button" className="ps-secondary" disabled={busy} onClick={()=>send("acsPrintList",l.pickupListNo)}>Print A4</button></div>)}</div>}
      <button type="button" disabled={busy||!!blocked||!card.orders||(name==="ACS"&&d.sandbox)||(name==="Geniki"&&!!card.record&&!card.newAfterClose)} onClick={()=>setConfirm(name)}>{name==="ACS"?(card.lists?.length?"Generate additional ACS list":"Generate ACS list"):(card.record?(card.newAfterClose?"Finalize newer Geniki vouchers":"Already finalized"):"Finalize Geniki handover")}</button>
      {confirm===name&&<div className="ps-skip"><strong>Confirm {name} handover for {d.date}?</strong><p>Check that all parcels are physically ready. Previously issued lists can be reprinted without a new closure.</p><div className="ps-actions"><button type="button" disabled={busy} onClick={()=>send(intent)}>Confirm handover</button><button type="button" className="ps-secondary" onClick={()=>setConfirm("")}>Cancel</button></div></div>}
    </article>})}</div>
    <small>Counts reflect records available to this app, including manual/legacy ACS where available. Carrier acceptance is not proof of physical pickup. Geniki closes all pending jobs created on the selected date.</small>

  </section>;
}
export default function PackingOperations(){
  const page=useLoaderData(),fetcher=useFetcher();
  useEffect(()=>{
    if(!["handover","history"].includes(page.view))return;
    const frame=requestAnimationFrame(()=>{
      document.querySelector(".po-operations .po-panel")?.scrollIntoView({block:"start"});
    });
    return ()=>cancelAnimationFrame(frame);
  },[page.view,page.query,page.handover?.date]);
  return <main className="packing-station ps-standalone po-operations">
    <header className="ps-header"><div className="ps-header-text"><p className="ps-eyebrow">MINE · WAREHOUSE</p><h1>{page.view==="overview"?"Overview":page.view==="handover"?"Daily Handover":"History"}</h1><p>Signed in · {page.employee.name}</p></div><fetcher.Form method="post"><input type="hidden" name="intent" value="lock"/><button className="ps-secondary ps-lock" disabled={fetcher.state!=="idle"}>Lock station</button></fetcher.Form></header>
    <OperationsNav view={page.view}/>
    {page.view==="overview"?<section className="ps-panel po-panel po-overview"><section className="po-summary-block" aria-labelledby="today-summary"><div className="po-summary-heading"><h2 className="po-summary-title" id="today-summary">Today's overview</h2><time>{page.overview.today}</time></div><div className="po-metrics">
      <Metric label="Waiting to pack" value={page.overview.waiting==null?"—":page.overview.waiting+(page.overview.hasMore?"+":"")} description={page.overview.waitingPickup==null?"Unassigned eligible orders":page.overview.waitingPickup+" store pickups included"}/>
      <Metric label="Assigned" value={page.overview.assigned} description={page.overview.awaitingLabel+" awaiting completion review"}/>
      <Metric label="Packed today" value={page.overview.packed} description="Shipping labels verified or store pickup ready"/>
      <Metric label="Courier pickup today" value={page.overview.pickupToday.orders} description={page.overview.pickupToday.parcels+" parcels · recorded pickup dates"}/>
      <Metric label="Courier pickup tomorrow" value={page.overview.pickupTomorrow.orders} description={page.overview.pickupTomorrow.parcels+" parcels · recorded pickup dates"}/>
    </div></section><section className="po-store-pickup po-summary-block" aria-label="Store pickup overview">
      <h2 className="po-summary-title">Store pickup</h2>
      <div className="po-metrics">
        <Metric label="To prepare" value={page.overview.storePickup.waiting==null?"—":page.overview.storePickup.waiting+(page.overview.storePickup.hasMore?"+":"")} description="Unassigned"/>
        <Metric label="Assigned" value={page.overview.storePickup.assigned==null?"—":page.overview.storePickup.assigned+(page.overview.storePickup.hasMore?"+":"")} description="In packing queues"/>
        <Metric label="Ready for pickup" value={page.overview.storePickup.ready==null?"—":page.overview.storePickup.ready+(page.overview.storePickup.hasMore?"+":"")} description="Awaiting collection"/>
      </div>
      {page.overview.storePickup.error&&<p className="ps-feedback ps-info">{page.overview.storePickup.error}</p>}
    </section>{page.overview.waitingError&&<p className="ps-feedback ps-info">{page.overview.waitingError}</p>}<small>Packing verification and scheduled pickup metrics include records captured since this update, not historical estimates.</small><Link className="po-primary-link po-start-packing" to="/packing?view=packing">{page.ownCount?"Resume my packing queue":"Start packing"} →</Link></section>:page.view==="handover"?<Handover key={page.handover.date} handover={page.handover}/>:<AuditHistory entries={page.history} query={page.query}/>}
  </main>;
}


