import RetailStock, {useRetailBadge} from "./RetailSwitch";
import ProductLabels from "./ProductLabels";
import {useStationLanguage,useTranslation} from "../components/Language";
import {useEffect,useState,useRef} from "react";
import {Form,Link,useFetcher,useLoaderData} from "react-router";
import {printShippingPdf,printerSettings,warmPrinter,printerInfo} from "../services/bluetooth-printer.client";
import {ShippingLabelPrint} from "./BluetoothShippingLabel";
import {manualReasons} from "../services/packing-station";

const formatTime=value=>value?new Date(value).toLocaleString("en-GB",{timeZone:"Europe/Athens",dateStyle:"short",timeStyle:"short"}):"—";
export function OperationsNav({view,activeBatch=false}){
  const tr=useTranslation();
  const {manager,employee,ownCount}=useLoaderData();
  const stock=useRetailBadge(employee?.id,view==="overview"&&!ownCount,view==="retail");
  const sections=[["overview",tr("Overview"),"▦"],["packing",tr("Packing Station"),"▣"],["handover",tr("Daily Handover"),"⇥"],["products",tr("Product labels"),"▤"],["history",tr("History"),"↺"],["voice",tr("Voice settings"),"♫"],["printer",tr("Printer settings"),"⚙"]];
  if(stock?.enabled||view==="retail")sections.splice(2,0,["retail",tr("Retail Stock")+(stock?.total?" · "+stock.total:""),"▥"]);
  if(manager)sections.push(["performance",tr("Performance"),"▥"],["staff",tr("Employees"),"♙"]);
  return <nav className="po-nav" aria-label={tr("Warehouse navigation")}>{sections.map(([key,label,icon])=><Link key={key} to={"/packing?view="+key} aria-current={key===view?"page":undefined} onClick={e=>{if(key===view&&["handover","history"].includes(view)){e.preventDefault();document.querySelector(".po-operations .po-panel")?.scrollIntoView({block:"start"});return;}if(activeBatch&&key!==view&&!window.confirm(tr("Leave packing? Assigned orders stay reserved, but unsubmitted product checks must be repeated.")))e.preventDefault();}}><span aria-hidden="true">{icon}</span>{label}</Link>)}</nav>;
}
function Metric({label,value,description}){
  const tr=useTranslation();
  return <div className="po-metric"><small>{label}</small><strong>{value}</strong><span>{description}</span></div>;
}
export function AuditHistory({entries=[],query="",admin=false}){
  const tr=useTranslation();
  const fetcher=useFetcher(),busy=fetcher.state!=="idle";
  return <section className="ps-panel po-panel" style={{minHeight:"calc(100dvh - 24px)",scrollMarginTop:8}}><div className="ps-section-heading"><h2>{tr("Operational history")}</h2><span>{tr("Last 90 days · latest 150 matching events")}</span></div>
    <Form method="get" className="po-search"><input type="hidden" name="view" value="history"/><input name="q" defaultValue={query} placeholder={tr("Order, customer, voucher or operator")} aria-label={tr("Search history")}/><button className="ps-secondary">{tr("Search")}</button></Form>
    {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{tr(fetcher.data.error)}</p>}{fetcher.data?.message&&<p className="ps-feedback ps-success">{tr(fetcher.data.message)}</p>}
    {fetcher.data?.pdf&&<ShippingLabelPrint result={fetcher.data} standalone/>}
    {!entries.length&&<p>{tr("No matching recorded operations. History starts when this update is installed.")}</p>}
    {entries.map(e=>{const check=e.productCheck?.details|| (e.action==="product_check"?e.details:null),manual=Array.isArray(check?.manual)?check.manual:[];const labels={voucher_cancelled:tr("Voucher cancelled"),product_check:tr("Product checks submitted"),completed:e.details?.pickup?tr("Ready for store pickup"):tr("Shipping labels verified"),assign:tr("Batch assigned"),skip:tr("Order skipped"),release:tr("Order released"),release_batch:tr("Batch released"),reprint:tr("Existing label retrieved"),handover:tr("Handover confirmed"),handover_reprint:tr("Pickup list retrieved")};return <article key={e.id} className="po-event"><div className="po-event-head"><strong>{e.orderName||e.carrier||labels[e.action]||e.action}{e.customerName&&" · "+e.customerName}</strong><span>{formatTime(e.createdAt)}</span></div><div className="po-event-meta">{labels[e.action]||e.action} · {e.employeeName}{e.carrier&&e.orderName?" · "+e.carrier:""}{e.pickupDate?tr(" · Date ")+e.pickupDate:""}</div>
      {check&&<p className={manual.length?"po-warning":"po-good"}>{check.scanned||0}{tr(" scanned · ")}{manual.length}{tr(" manual")}</p>}
      {manual.length>0&&<details><summary>{tr("Manual verification details (")}{manual.length})</summary>{manual.map((m,i)=><p key={i}>{m.title} {m.variantTitle} — {tr(manualReasons[m.reason]||m.reason)}</p>)}</details>}
      {e.action==="assign"&&<details><summary>{e.details?.orders?.length||0}{tr(" orders · Pickup ")}{e.details?.pickupDate}</summary><p>{e.details?.orders?.join(", ")}</p></details>}
      {e.action==="release_batch"&&<p>{e.details?.count||0}{tr(" orders returned to unfulfilled")}</p>}
      {e.details?.voucher&&<p>{tr("Voucher: ")}<strong>{e.details.voucher}</strong></p>}
      {e.action==="completed"&&e.details?.assignedAt&&<small>{tr("Elapsed since assignment: ")}{Math.max(0,Math.round((new Date(e.createdAt)-new Date(e.details.assignedAt))/60000))}{tr(" min (includes queue time)")}</small>}
      {e.action==="handover"&&<p>{e.details?.number?tr("List ")+e.details.number+" · ":""}{e.details?.orders??"—"}{tr(" vouchers")}</p>}
      {e.action==="handover"&&e.details?.messages?.map((message,i)=><small key={i}>{tr(message)}</small>)}
      {!admin&&e.action==="completed"&&!e.details?.pickup&&<button type="button" className="ps-secondary" disabled={busy} onClick={()=>fetcher.submit({intent:"historyReprint",auditId:e.id},{method:"post"})}>{tr("Reprint existing label")}</button>}
    </article>})}
  </section>;
}
function Handover({handover}){
  const tr=useTranslation();
  const fetcher=useFetcher(),busy=fetcher.state!=="idle",d=handover;
  const [confirm,setConfirm]=useState("");
  const [printing,mark]=useState(false),[notice,show]=useState("");
  const sent=useRef(null);
  useEffect(()=>{
    const result=fetcher.data;
    if(!result?.thermal||sent.current===result)return;
    sent.current=result;mark(true);show(tr("Sending voucher to VEVOR…"));
    (async()=>{
      await warmPrinter();
      if(!printerInfo().connected)throw new Error(tr("Connect the VEVOR and retry."));
      await printShippingPdf(result.pdf,{...printerSettings(),compression:"raw"});
      show(tr("Voucher sent to VEVOR. Check the printed label."));
    })().catch(e=>show(e.message)).finally(()=>mark(false));
  },[fetcher.data]);
  function voucherAction(intent,carrier,v){
    if(busy||printing)return;
    if(intent==="voucherCancel"&&!window.confirm(tr("Cancel ")+carrier+" voucher "+v.voucher+tr(" for ")+[v.orderName,v.name].filter(Boolean).join(" ")+tr("? This cancels all linked parcels. Shopify fulfillment is not reversed.")))return;
    setConfirm("");show("");
    fetcher.submit({intent,carrier,key:v.key,voucher:v.voucher,date:d.date,confirmed:"yes"},{method:"post"});
  }
  const send=(intent,number)=>{setConfirm("");fetcher.submit({intent,date:d.date,confirmed:"yes",...(number?{number}:{})},{method:"post"});};
  const fresh=fetcher.data?.issuedNumber;
  const lists=[...new Map([...(fresh?[{pickupListNo:fresh}]:[]),...d.acs.lists].map(l=>[String(l.pickupListNo),l])).values()];
  const [android,setAndroid]=useState(false),[dismiss,close]=useState(null);
  useEffect(()=>setAndroid(/Android/i.test(navigator.userAgent)),[]);
  const issue=!!d.acs.orders&&!lists.length&&!d.acs.last&&!d.sandbox;
  const finalize=!!d.geniki.orders&&(!d.geniki.record||!!d.geniki.newAfterClose);
  const blockedDay=busy||printing||d.queued||(!issue&&!finalize)||(issue&&!android)||d.acs.warning||d.geniki.future.length||[d.acs,d.geniki].some(c=>c.blocked.length||["review","issuing"].includes(c.lock));
  function closeDay(){
    if(blockedDay)return;
    const job=issue?Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,"0")).join(""):"";
    setConfirm("");
    fetcher.submit({intent:"closeDay",date:d.date,confirmed:"yes",job,issue:issue?"yes":"no",finalize:finalize?"yes":"no"},{method:"post"});
    if(issue)window.location.href="intent://print?key="+job+"#Intent;scheme=minebrother;package=gr.mineperfumelab.brother;end";
  }
  const cards=[["ACS",d.acs,tr("Pickup date"),"acsGenerate"],["Geniki",d.geniki,tr("Voucher creation date"),"genikiFinalize"]];
  return <section className="ps-panel po-panel" style={{minHeight:"calc(100dvh - 24px)",scrollMarginTop:8}}><div className="ps-section-heading"><h2>{tr("Daily Handover")}</h2></div>
    <Form method="get" className="po-search"><input type="hidden" name="view" value="handover"/><label className="ps-field">{tr("Date")}<input type="date" name="date" defaultValue={d.date} max={d.today} required/></label><button className="ps-secondary">{tr("Show date")}</button></Form>
    <div style={{background:"#eef4ff",padding:16,borderRadius:14,margin:"14px 0"}}>
      <strong>{issue?tr("ACS · Generate & print A4"):d.acs.orders?tr("ACS · Existing list, use ACS below for additions"):tr("ACS · No vouchers")} &nbsp; / &nbsp; {finalize?tr("Geniki · Finalize"):tr("Geniki · Nothing pending")}</strong>
      {!!d.queued&&<p>{tr("Complete or release ")}{d.queued}{tr(" assigned orders before closing both couriers.")}</p>}
      {issue&&!android&&<p>{tr("Use the Android station for automatic A4 printing.")}</p>}
      {confirm==="day"?<div><p>{tr("Confirm ")}{d.date}{tr("? All parcels must be physically ready. Courier closures cannot be undone here.")}</p>
      <button disabled={!!blockedDay} onClick={closeDay}>{tr("Confirm closure")}</button> <button className="ps-secondary" onClick={()=>setConfirm("")}>{tr("Cancel")}</button></div>:
      <div style={{marginTop:10}}><button className="po-close-day" disabled={!!blockedDay} onClick={()=>setConfirm("day")}>{tr("Close shipping day")}</button></div>}
      {busy&&fetcher.formData?.get("intent")==="closeDay"&&<p role="status">{tr("Checking parcels & processing handover… ")}<progress/></p>}
      {!busy&&fetcher.data?.day&&dismiss!==fetcher.data&&<dialog open style={{position:"fixed",top:"28%",maxWidth:"80vw",zIndex:1000,border:0,borderRadius:18,boxShadow:"0 6px 70px #0004"}}><h3 style={{color:"#187446"}}>{tr("✓ Handover summary")}</h3><p>{tr(fetcher.data.message)}</p><button onClick={()=>close(fetcher.data)}>{tr("OK")}</button></dialog>}
    </div>
    {d.sandbox&&<p className="ps-feedback ps-info">{tr("Test store · no live ACS requests")}</p>}
    {fetcher.data?.error&&<p className="ps-feedback ps-error" role="alert">{tr(fetcher.data.error)}</p>}
    {fetcher.data?.message&&<p className="ps-feedback ps-success" role="status">{tr(fetcher.data.message)}</p>}
    {fetcher.data?.warnings?.length>0&&<div className="ps-feedback ps-error"><strong>{tr("ACS reported unprinted vouchers")}</strong>{fetcher.data.warnings.map(x=><p key={x}>{x}</p>)}</div>}
    {notice&&<p role="status">{tr(notice)}</p>}

    <div className="po-couriers">{cards.map(([name,card,basis,intent])=>{const blocked=card.blocked?.length||card.future?.length||card.warning||["issuing","review"].includes(card.lock);return <article className="po-courier" key={name}><div className="po-event-head"><h2 style={{color:name==="ACS"?"#af232c":"#174d94"}}>{name}</h2><span>{basis} · {d.date}</span></div>
      <details className="po-vouchers">
        <summary style={{cursor:"pointer",padding:"14px",borderRadius:10,background:"#eaf1fa",color:"#172536",fontSize:18,fontWeight:700}}>{tr("Vouchers · ")}{card.vouchers.length}</summary>
        {card.vouchers.map(v=><div key={v.key} style={{padding:"12px 0",borderBottom:"1px solid #dfe5ec"}}>
          <strong>{[v.orderName,v.name].filter(Boolean).join(" · ")}</strong>
          <p>{[v.voucher,...v.numbers].join(" · ")}</p>
          <div className="ps-actions"><button type="button" className="ps-secondary" disabled={busy||printing} onClick={()=>voucherAction("voucherCopy",name,v)}>{tr("Reprint voucher")}</button>
          <button type="button" className="ps-secondary" style={{color:"#a5262d"}} disabled={busy||printing||["issuing","review"].includes(card.lock)} onClick={()=>voucherAction("voucherCancel",name,v)}>{tr("Delete voucher")}</button></div>
        </div>)}
      </details>
      {card.last&&<p>{tr("Last station handover: ")}{card.last.employeeName} · {formatTime(card.last.createdAt)}</p>}
      {card.record&&<p className="po-good">{tr("Geniki confirmed · ")}{formatTime(card.record.finalizedAt)}{card.newAfterClose?" · "+card.newAfterClose+tr(" newer vouchers"):""}</p>}
      {card.warning&&<p className="ps-feedback ps-error">{tr("Courier data unavailable: ")}{tr(card.warning)}</p>}
      {card.blocked?.length>0&&<div className="ps-feedback ps-error"><strong>{tr("Finish shipping label checks first")}</strong>{card.blocked.map(r=><p key={r.orderName}>{r.orderName} · {tr(r.state)}</p>)}</div>}
      {card.future?.length>0&&<div className="ps-feedback ps-info"><strong>{tr("Future pickup in this creation day")}</strong>{card.future.map(r=><p key={r.orderName}>{r.orderName} · {r.pickupDate}</p>)}<p>{tr("Geniki closes by creation date. Select this creation date again when every parcel is ready for collection.")}</p></div>}
      {["issuing","review"].includes(card.lock)&&<p className="ps-feedback ps-error">{tr("Previous request needs review in Shopify. Do not send it again before checking.")}</p>}
      {name==="ACS"&&lists.length>0&&<section aria-label={tr("ACS pickup lists")}>
        <h3>{tr("ACS pickup lists")}</h3>
        {lists.map(l=><div key={l.pickupListNo} style={{display:"flex",alignItems:"center",justifyContent:"space-between",gap:8,padding:"10px 0",borderTop:"1px solid #dfe5ec"}}>
          <span><strong>#{l.pickupListNo}</strong>{l.listVouchersCount!=null?" · "+l.listVouchersCount+tr(" vouchers"):""}</span>
          <A4Print number={l.pickupListNo} date={d.date}/>
        </div>)}
      </section>}
      <button type="button" disabled={busy||!!blocked||!card.orders||(name==="ACS"&&d.sandbox)||(name==="Geniki"&&!!card.record&&!card.newAfterClose)} onClick={()=>setConfirm(name)}>{name==="ACS"?(lists.length?tr("Generate additional ACS list"):tr("Generate ACS list")):(card.record?(card.newAfterClose?tr("Finalize newer Geniki vouchers"):tr("Already finalized")):tr("Finalize Geniki handover"))}</button>
      {confirm===name&&<div className="ps-skip"><strong>{tr("Confirm ")}{name}{tr(" handover for ")}{d.date}?</strong><p>{tr("Check that all parcels are physically ready. Previously issued lists can be reprinted without a new closure.")}</p><div className="ps-actions"><button type="button" disabled={busy} onClick={()=>send(intent)}>{tr("Confirm handover")}</button><button type="button" className="ps-secondary" onClick={()=>setConfirm("")}>{tr("Cancel")}</button></div></div>}
    </article>})}</div>
    <small>{tr("Counts reflect records available to this app, including manual/legacy ACS where available. Carrier acceptance is not proof of physical pickup. Geniki closes all pending jobs created on the selected date.")}</small>

  </section>;
}
export default function PackingOperations(){
  const tr=useTranslation();
  const page=useLoaderData(),fetcher=useFetcher();
  useEffect(()=>{
    if(!["handover","history"].includes(page.view))return;
    const frame=requestAnimationFrame(()=>{
      document.querySelector(".po-operations .po-panel")?.scrollIntoView({block:"start"});
    });
    return ()=>cancelAnimationFrame(frame);
  },[page.view,page.query,page.handover?.date]);
  return <main className="packing-station ps-standalone po-operations">
    <header className="ps-header po-operations-header">
      <h1>{page.view==="retail"?tr("Retail Stock"):page.view==="overview"?tr("Overview"):page.view==="products"?tr("Product labels"):page.view==="handover"?tr("Daily Handover"):tr("History")}</h1>
      <div className="ps-session-name"><strong>{page.employee.name}</strong></div>
      <fetcher.Form method="post">
        <input type="hidden" name="intent" value="lock"/>
        <button className="ps-secondary ps-lock" disabled={fetcher.state!=="idle"}>{tr("Lock station")}</button>
      </fetcher.Form>
    </header>
    <OperationsNav view={page.view}/>
    {page.view==="retail"?<RetailStock employee={page.employee.id} manager={page.manager}/>:page.view==="products"?<ProductLabels/>:page.view==="overview"?<section className="ps-panel po-panel po-overview"><section className="po-summary-block" aria-labelledby="today-summary"><div className="po-summary-heading"><h2 className="po-summary-title" id="today-summary">{tr("Today's overview")}</h2><time>{page.overview.today}</time></div><div className="po-metrics">
      <Metric label={tr("Waiting to pack")} value={page.overview.waiting==null?"—":page.overview.waiting+(page.overview.hasMore?"+":"")} description={page.overview.waitingPickup==null?tr("Unassigned eligible orders"):page.overview.waitingPickup+tr(" store pickups included")}/>
      <Metric label={tr("Assigned")} value={page.overview.assigned} description={page.overview.awaitingLabel+tr(" awaiting completion review")}/>
      <Metric label={tr("Packed today")} value={page.overview.packed} description={tr("Shipping labels verified or store pickup ready")}/>
      <Metric label={tr("Courier pickup today")} value={page.overview.pickupToday.orders} description={page.overview.pickupToday.parcels+tr(" parcels · recorded pickup dates")}/>
      <Metric label={tr("Courier pickup tomorrow")} value={page.overview.pickupTomorrow.orders} description={page.overview.pickupTomorrow.parcels+tr(" parcels · recorded pickup dates")}/>
    </div></section><section className="po-store-pickup po-summary-block" aria-label={tr("Store pickup overview")}>
      <h2 className="po-summary-title">{tr("Store pickup")}</h2>
      <div className="po-metrics">
        <Metric label={tr("To prepare")} value={page.overview.storePickup.waiting==null?"—":page.overview.storePickup.waiting+(page.overview.storePickup.hasMore?"+":"")} description={tr("Unassigned")}/>
        <Metric label={tr("Assigned")} value={page.overview.storePickup.assigned==null?"—":page.overview.storePickup.assigned+(page.overview.storePickup.hasMore?"+":"")} description={tr("In packing queues")}/>
        <Metric label={tr("Ready for pickup")} value={page.overview.storePickup.ready==null?"—":page.overview.storePickup.ready+(page.overview.storePickup.hasMore?"+":"")} description={tr("Awaiting collection")}/>
      </div>
      {page.overview.storePickup.error&&<p className="ps-feedback ps-info">{tr(page.overview.storePickup.error)}</p>}
    </section>{page.overview.waitingError&&<p className="ps-feedback ps-info">{tr(page.overview.waitingError)}</p>}<small>{tr("Packing verification and scheduled pickup metrics include records captured since this update, not historical estimates.")}</small><Link className="po-primary-link po-start-packing" to="/packing?view=packing">{page.ownCount?tr("Resume my packing queue"):tr("Start packing")} →</Link></section>:page.view==="handover"?<Handover key={page.handover.date} handover={page.handover}/>:<AuditHistory entries={page.history} query={page.query}/>}
  </main>;
}



function A4Print({number,date}){
  const tr=useTranslation();
  const el=useStationLanguage()==="el";
  const href="/packing-acs-list?"+new URLSearchParams({number,date});
  const [android,setAndroid]=useState(false),[busy,setBusy]=useState(false),[error,setError]=useState("");
  useEffect(()=>setAndroid(/Android/i.test(navigator.userAgent)),[]);
  function send(){
    if(busy)return;
    const key=Array.from(crypto.getRandomValues(new Uint8Array(24)),b=>b.toString(16).padStart(2,"0")).join("");
    setBusy(true);setError("");
    fetch(href,{method:"POST",headers:{"X-Mine-A4":"prepare","Content-Type":"text/plain"},body:key,keepalive:true})
      .then(r=>{if(r.status!==204)throw Error()})
      .catch(()=>setError(tr("Transfer failed. Check Brother before retrying.")))
      .finally(()=>setTimeout(()=>setBusy(false),4000));
    window.location.href="intent://print?key="+key+"#Intent;scheme=minebrother;package=gr.mineperfumelab.brother;S.browser_fallback_url="+encodeURIComponent(new URL(href,location.origin).href)+";end";
  }
  return <div style={{textAlign:"right"}}>
    {android&&<button type="button" disabled={busy} onClick={send} style={{background:"#172536",color:"white",borderRadius:8,padding:"12px 16px",fontWeight:650}}>{busy?tr("Sending…"):(el?"Επανάληψη εκτύπωσης A4":"Retry printing A4")}</button>}
    <a target="_blank" rel="noopener" style={{marginLeft:14}} aria-label={"ACS PDF "+number} href={href}>{android?"PDF":tr("Print A4")}</a>
    {android&&<small style={{display:"block",marginTop:6}}>{el?"Ελέγξτε πρώτα αν εκτυπώθηκε. Η επανεκτύπωση δεν επαναλαμβάνει το κλείσιμο.":"Check the printer first. Reprinting this list will not repeat handover."}</small>}
    {error&&<p role="alert">{tr(error)}</p>}
  </div>;
}

