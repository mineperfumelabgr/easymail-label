import {dailyAcsLabels} from "../services/acs-daily.server";
import {cancelPackingShipment,WAIT} from "../services/packing-fulfillment.server";
import {cancelAcsLabel} from "../services/acs-cancellation.server";
import {runAcsTrackingSync} from "../services/acs-tracking-sync.server";
import {printAcsPickupList,getAcsPickupLists, extractPickupLists, issueAcsPickupList, extractIssuePickupListResult, makeAcsPickupListPdfUrl} from "../services/acs.server";
import {matchingShopifyOrders, shipmentSearchWhere, enrichShipmentOrders} from "../services/shopify-order-details.server";
import {acsShipmentDate,newestShipmentsFirst} from "../services/shipment-date";
import {shipmentStatus,trackingStatusFilters,matchesTrackingStatus,trackingStatusWhere} from "../services/shipment-status";
import {OrderIdentity} from "../components/OrderIdentity";
import {OrderSelection, SelectAllOrders} from "../components/OrderSelection";
import {TrackingNumber} from "../components/TrackingNumber";
import {TrackingStatusChips} from "../components/TrackingStatusChips";
import {finalizeGenikiDay} from "../services/geniki-handover.server";
import {DailyVoucherActions,CustomerReturnLink} from "../components/VoucherActions";
import {DailyHandover} from "../components/DailyHandover";
import {renderPdf} from "../services/packing-slips.server";
import {PrintDocuments} from "../components/PrintDocuments";
import {
  Form,
  Link,
  useLoaderData,
  useActionData,
  useNavigation,
  useSearchParams,
} from "react-router";
import { syncGenikiFulfillment } from "../services/geniki-operations.server";
import {dispatchVoucher} from "../services/packing-rework.server";
import db from "../db.server";
import { authenticate } from "../shopify.server";
import {
  defaults,
  rulesFor,
} from "../services/courier-workspace.server";
import { genikiLive, genikiSandbox, isCourierTestShop, readGenikiTracking } from "../services/geniki.server";
import {
  extractPdfBytesFromAcsResponse,

} from "../services/acs.server";
import "../styles/courier.css";

const countries = { GR: "Greece", CY: "Cyprus", BG: "Bulgaria" };
const views = {
  daily: "Daily labels",
  tracking: "Tracking",
  rules: "Courier rules",
};
const athensDay = (date) =>
  new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Athens",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
const activeLabel = row => Boolean(row.voucher) && !["Cancelled","Superseded"].includes(row.status);
const genikiFor = (row) =>
  row.environment === "test" ? genikiSandbox : genikiLive;

async function legacyDaily(admin,shop,date){
 const labels=await dailyAcsLabels(admin,date);
 const manual=await db.acsManualShipment.findMany({where:{shop,pickupDate:date}});
 return [...labels.map(r=>({id:"legacy:"+r.orderId+":"+r.voucherNumber,orderId:r.orderId,orderName:r.orderName,carrier:"ACS",voucher:r.voucherNumber,pieces:r.pieces,labels:r.shipmentNumbers,recipientName:r.customerName,addressPreview:r.addressPreview,country:r.country,status:"Issued",createdAt:r.createdAt})),
 ...manual.map(r=>({id:"manual:"+r.id,manualId:r.id,orderName:r.reference||"Manual shipment",carrier:"ACS",voucher:r.voucherNo,labels:JSON.parse(r.shipmentNumbers),recipientName:r.recipientName,recipientPhone:r.phone,customerEmail:r.email,addressPreview:[r.address,r.zip,r.city].filter(Boolean).join(", "),country:r.countryCode,status:"Issued",createdAt:r.createdAt}))];
}
async function addAddresses(admin, rows, shop){
 const result=await enrichShipmentOrders(admin,db,shop,rows);
 rows.splice(0,rows.length,...result.rows);
 return result;
}

export async function loader({ request }) {
  const {
    admin,
    session: { shop },
  } = await authenticate.admin(request);
  const p = new URL(request.url).searchParams;
  const view = Object.hasOwn(views, p.get("view")) ? p.get("view") : "daily";
  const rules = await rulesFor(shop);
  const country = p.get("country") || "",
    carrier = p.get("carrier") || "",
    date = p.get("date") || athensDay(new Date());
  let rows=[];
  let dailyTotals={ACS:0,Geniki:0};
  let pickupLists=[],pickupWarning="";
  const genikiHandovers=view==="daily"?await db.genikiDailyHandover.findMany({where:{shop,environment:isCourierTestShop(shop)?"test":"live"},orderBy:{date:"desc"},take:366}):[];
  const sandbox=isCourierTestShop(shop);
  const query=String(p.get("q")||"").trim().slice(0,200);
  const statusFilter=view==="tracking" && Object.hasOwn(trackingStatusFilters,p.get("status")) ? p.get("status") : "";
  let contactAccessLimited=false;
  if (view === "daily" || view === "tracking") {
    const search=view==="tracking" ? await matchingShopifyOrders(admin,query) : {orders:[]};
    contactAccessLimited ||= search.contactAccessLimited;
    const orderIds=search.orders.map(order=>order.id);
    const where = {
      shop,
      AND:[{OR:[{orderSourceName:null},{orderSourceName:{not:"pos"}}]}, ...(view==="tracking"?[shipmentSearchWhere(query,orderIds,true)]:[])],
      ...(country && view!=="daily" ? { country } : {}),
      ...(carrier ? { carrier } : {}),
    };
    if (view === "daily") {
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date))
        throw new Response("Invalid date", { status: 400 });
      const noon = new Date(date + "T12:00:00Z").getTime();
      where.createdAt = {
        gte: new Date(noon - 36 * 3600000),
        lt: new Date(noon + 36 * 3600000),
      };
    }
    const shipmentQuery={where,orderBy:{createdAt:"desc"},...(view==="tracking"?{take:250}:{})};
    if(statusFilter){
      // Keep one courier's recent records from pushing the other's older
      // matching shipments past the result cap.
      const groups=await Promise.all([
        carrier!=="ACS"?db.courierShipment.findMany({...shipmentQuery,where:{...where,carrier:"Geniki",AND:[...where.AND,trackingStatusWhere(statusFilter,"geniki")]}}):[],
        carrier!=="Geniki"?db.courierShipment.findMany({...shipmentQuery,where:{...where,carrier:"ACS"}}):[],
      ]);
      rows=groups.flat();
    }else rows=await db.courierShipment.findMany(shipmentQuery);
    if (view === "daily")
      rows = rows.filter((r) => athensDay(r.createdAt) === date);
    if (view === "tracking" && carrier !== "Geniki") {
      const matchingSnapshots = await db.acsTrackingSnapshot.findMany({
        where: { shop, AND:[{OR:[{orderSourceName:null},{orderSourceName:{not:"pos"}}]}, shipmentSearchWhere(query,orderIds),trackingStatusWhere(statusFilter,"acs")] },
        orderBy: [{fulfillmentCreatedAt:{sort:"desc",nulls:"last"}},{orderCreatedAt:{sort:"desc",nulls:"last"}},{lastCheckedAt:"desc"}],
        take: 250,
      });
      const byVoucher = new Map(
        rows.filter((r) => r.carrier === "ACS").map((r) => [r.voucher, r]),
      );
      // Always reconcile the native ACS rows with their actual state, even
      // when that state does not match the selected snapshot query.
      const linked=statusFilter && byVoucher.size ? await db.acsTrackingSnapshot.findMany({where:{shop,voucherNo:{in:[...byVoucher.keys()].filter(Boolean)}}}) : [];
      const snapshots=[...new Map([...matchingSnapshots,...linked].map(row=>[row.voucherNo,row])).values()];
      for (const s of snapshots) {
        const existing = byVoucher.get(s.voucherNo);
        if (existing) {
          if(!["Cancelled","Superseded"].includes(existing.status)) {
            existing.statusCode=s.status;
            existing.checkpointStatus=s.lastShopifyEventStatus;
          }
          for(const field of ["customerId","customerName","customerEmail","recipientName","recipientPhone","addressPreview","country","orderSourceName"])existing[field] ||= s[field];
          continue;
        }
        rows.push({
            id: "snapshot:"+s.id,
            orderId:s.orderId,recipientName:s.recipientName,
            customerId:s.customerId,customerName:s.customerName,customerEmail:s.customerEmail,recipientPhone:s.recipientPhone,addressPreview:s.addressPreview,orderSourceName:s.orderSourceName,
            orderName: s.orderName,
            country: s.country,
            carrier: "ACS",
            voucher: s.voucherNo,
            status: s.statusLabel,
            statusCode:s.status,checkpointStatus:s.lastShopifyEventStatus,
            trackingDetailsPurgedAt:s.trackingDetailsPurgedAt,completedAt:s.completedAt,
            createdAt: acsShipmentDate(s),
          });
      }
      rows.sort(newestShipmentsFirst);
    }
    if(view==="daily" && carrier!=="Geniki"){
      const seen=new Set(rows.filter(r=>r.carrier==="ACS").map(r=>r.voucher));
      const legacy=await legacyDaily(admin,shop,date);
      rows.push(...legacy.filter(r=>!seen.has(r.voucher)));
      if(!sandbox)try{pickupLists=extractPickupLists(await getAcsPickupLists(date)).map(l=>({...l,url:makeAcsPickupListPdfUrl(l.pickupListNo,date)}))}catch(e){pickupWarning=e.message}
    }
    if(statusFilter) rows=rows.filter(row=>matchesTrackingStatus(row,statusFilter)).slice(0,250);
    const enriched=await enrichShipmentOrders(admin,db,shop,rows,search.orders);
    rows=enriched.rows;
    contactAccessLimited ||= enriched.contactAccessLimited;
    if(view==="daily")for(const row of rows)if(activeLabel(row) && (row.carrier!=="Geniki" || row.environment===(sandbox?"test":"live")))dailyTotals[row.carrier]++;
    if(country) rows=rows.filter(r=>r.country===country);
    if(view==="tracking") rows=rows.slice(0,250);
  }
  return { station:await db.packingRework.findMany({where:{shop},orderBy:{updatedAt:"desc"},take:50,select:{id:true,orderName:true,workflow:true,status:true,printError:true,voucher:true}}),view, rules, rows, country, carrier, date, pickupLists,pickupWarning,sandbox,dailyTotals,shop,contactAccessLimited,statusFilter,genikiHandovers };
}

export async function action({ request }) {
  const {
    admin,
    session: { shop },
  } = await authenticate.admin(request);
  const f = await request.formData(),
    intent = f.get("intent");
  if (intent === "addEmployee") {
    const name=String(f.get("name")||"").trim().replace(/\s+/g," ");
    if (!name || name.length>100) return {messages:["Enter an employee name (1–100 characters)."]};
    const normalizedName=name.toLocaleLowerCase();
    await db.employee.upsert({where:{shop_normalizedName:{shop,normalizedName}},create:{shop,name,normalizedName},update:{}});
    return {messages:["Employee available in Prepared by."]};
  }
  if (intent === "rules") {
    const entries = Object.keys(defaults).map((country) => ({
      shop,
      country,
      carrier: f.get(country),
    }));
    if (entries.some((r) => !["ACS", "Geniki"].includes(r.carrier)))
      throw new Response("Invalid rule", { status: 400 });
    await db.$transaction(
      entries.map((r) =>
        db.courierRule.upsert({
          where: { shop_country: { shop, country: r.country } },
          create: r,
          update: { carrier: r.carrier },
        }),
      ),
    );
    return { messages: ["Courier rules saved."] };
  }
  if(intent==="manifest" || intent==="printPickup"){
    const date=String(f.get("dailyDate")||"");
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date))return {messages:["Invalid handover date."]};
    try{
      if(intent==="printPickup"){
        if(isCourierTestShop(shop))throw new Error("ACS pickup lists use the live account.");
        const number=String(f.get("number")||"");
        if(!/^\d+$/.test(number))throw new Error("Invalid pickup list number");
        const bytes=extractPdfBytesFromAcsResponse(await printAcsPickupList(number,date));
        if(!bytes?.length)throw new Error("ACS returned no pickup list PDF.");
        return {pdf:Buffer.from(bytes).toString("base64"),documentName:"ACS pickup list"};
      }
      const noon=Date.parse(date+"T12:00:00Z");
      const environment=isCourierTestShop(shop)?"test":"live";
      const found=await db.courierShipment.findMany({where:{shop,carrier:"Geniki",environment,createdAt:{gte:new Date(noon-36*3600000),lt:new Date(noon+36*3600000)}},orderBy:{createdAt:"asc"}});
      const rows=found.filter(r=>athensDay(r.createdAt)===date && activeLabel(r));
      if(!rows.length)throw new Error("No active Geniki shipments for this date.");
      await addAddresses(admin,rows,shop);
      return {pdf:await renderPdf("scripts/geniki-handover.py",{date,environment,rows:rows.map(r=>[r.orderName,r.voucher,r.recipientName,r.country,String(r.pieces||r.labels?.length||1)])}),documentName:"Geniki handover list"};
    }catch(error){return {messages:[error.message]}}
  }
  if (intent === "close") {
    try{
      const {record,messages}=await finalizeGenikiDay(shop,String(f.get("closeDate")||""),String(f.get("environment")||""),athensDay(new Date()));
      return {messages,genikiHandover:record};
    }catch(error){return {messages:[error.message]};}
  }
  const rowCancel=typeof intent==="string" && intent.startsWith("cancel-row:");
  const ids = rowCancel?[intent.slice(11)]:[...new Set(f.getAll("selected"))];
  const dailyDate=String(f.get("dailyDate")||"");
  if(intent==="acsPickup"){
    if(isCourierTestShop(shop))return {messages:["ACS pickup lists are disabled in the test store."]};
    if(!/^\d{4}-\d{2}-\d{2}$/.test(dailyDate))return {messages:["Invalid pickup date."]};
    try{const r=extractIssuePickupListResult(await issueAcsPickupList(dailyDate));return {messages:[r.pickupListNo?"ACS pickup list "+r.pickupListNo:r.errorMessage||"ACS did not issue a list.",...(r.unprintedVouchers||[])]}}catch(e){return {messages:[e.message]}}
  }
  const messages=[];
  if (!ids.length || ids.length > 50)
    return { messages: ["Select 1–50 rows."] };

  async function send(rows,workflow){
    for(const row of rows){
      try{
        if(row.manualId)throw new Error("Manual shipment has no Shopify order. Use the manual shipment screen.");
        const saved=row.id?.startsWith("legacy:")?{...row,id:"legacy:"+row.voucher}:row;
        const result=await dispatchVoucher(admin,shop,saved,workflow);
        messages.push(row.orderName+" · "+result.message);
      }catch(error){messages.push(row.orderName+" · "+row.voucher+" · Not queued: "+error.message+" Check Daily Labels before retrying. Do not issue again.");}
    }
  }
  if(["issue","both","packing"].includes(intent))return {messages:["Prepare orders on the packing tablet."]};
  const rows = await db.courierShipment.findMany({
    where: { shop, id: { in: ids } },
  });
  if(ids.some(id=>id.startsWith("legacy:")||id.startsWith("manual:")) && /^\d{4}-\d{2}-\d{2}$/.test(dailyDate)){
    const legacy=await legacyDaily(admin,shop,dailyDate);rows.push(...legacy.filter(r=>ids.includes(r.id)));
  }
  if(intent==="refresh" && ids.some(id=>id.startsWith("snapshot:"))){
    const snapshots=await db.acsTrackingSnapshot.findMany({where:{shop,id:{in:ids.filter(id=>id.startsWith("snapshot:")).map(id=>id.slice(9))}}});
    rows.push(...snapshots.map(r=>({carrier:"ACS",orderId:r.orderId,orderName:r.orderName,voucher:r.voucherNo})));
  }
  if (rows.length !== ids.length)
    return { messages: ["Selection expired. Reload the page."] };
  const keys = new Map();
  async function credentials(row) {
    const api = genikiFor(row);
    if (!keys.has(api)) keys.set(api, await api.authenticate());
    return keys.get(api);
  }
  if(intent==="print"){await send(rows,"reprint");return {messages};}
  for (const row of rows) {
    try {
      if((rowCancel||intent==="cancel")&&await db.packingRework.findFirst({where:{shop,shipmentId:row.id,status:"cancelling"}}))throw Error("Cancellation in progress.");
      if(row.carrier==="ACS"){
        if(isCourierTestShop(shop))throw new Error("ACS operations are disabled in the test store.");
        if(rowCancel){
          if(row.status==="Cancelled")throw new Error("Voucher already cancelled");
          const cancelled=await cancelPackingShipment(row,()=>cancelAcsLabel(admin,row.voucher,row.sourceOrderId||row.orderId));
          if(cancelled){messages.push(row.orderName+" · "+cancelled);continue;}
          const message=await cancelAcsLabel(admin,row.voucher,row.sourceOrderId||row.orderId);
          if(row.manualId)await db.acsManualShipment.deleteMany({where:{shop,id:row.manualId}});
          else if(!row.id.startsWith("legacy:"))await db.courierShipment.updateMany({where:{shop,id:row.id},data:{status:"Cancelled"}});
          messages.push(row.orderName+" · "+message);
        }else if(intent==="refresh" && row.orderId){
          if(row.status==="Cancelled")throw new Error("Voucher cancelled");
          const sync=await runAcsTrackingSync(admin,shop,[row.orderId]);
          if(sync.errors.length)throw new Error(sync.errors.map(e=>e.message).join(", "));
          messages.push(row.orderName+(sync.checked?" updated":" · No active ACS tracking found"));
        }else throw new Error("No linked Shopify order.");
        continue;
      }
      if (row.carrier !== "Geniki" || !row.voucher)
        throw new Error("Select a Geniki voucher");
      const api = genikiFor(row),
        key = await credentials(row);
      if (rowCancel || intent === "cancel") {
        if (!rowCancel && f.get("confirmCancel") !== "on")
          throw new Error("Confirm cancellation first");
        const cancelled=await cancelPackingShipment(row,async()=>{await api.cancel(key,row.jobId);});
        if(cancelled){messages.push(row.orderName+" · "+cancelled);continue;}
        await api.cancel(key, row.jobId);
        await db.courierShipment.update({
          where: { id: row.id },
          data: { status: "Cancelled" },
        });
      } else if (intent === "refresh") {
        if ([WAIT,"Packing cancellation pending","Cancelled","Superseded","Submitting fulfillment","Label issued"].includes(row.status))
          throw new Error("Shipment not ready for tracking");
        const r = await readGenikiTracking(api,key,row);
        if(r.Status)await syncGenikiFulfillment(admin,row,r);
        await db.courierShipment.updateMany({
          where: { id: row.id, status:row.status, genikiTerminalSynced:false },
          data: { status: r.Status || row.status },
        });
      } else throw new Error("Unknown action");
      messages.push(row.orderName + " updated");
    } catch (e) {
      messages.push(row.orderName + " · " + e.message);
    }
  }
  return { messages };
}

function CountryBadge({code=""}){
  const flag={GR:"🇬🇷",CY:"🇨🇾",BG:"🇧🇬"}[code];
  return <span className="country-chip" data-code={code}>{flag && <span aria-hidden="true">{flag}</span>}{countries[code]||code||"—"}</span>;
}
export default function Workspace() {
  const { station=[],view, rules, rows, country, carrier, date, pickupLists=[],pickupWarning,sandbox,dailyTotals,shop,contactAccessLimited,statusFilter="",genikiHandovers=[] } =
      useLoaderData(),
    result = useActionData(),
    busy = useNavigation().state !== "idle";
  const [p]=useSearchParams();
  const href = (change) => {
    const params = new URLSearchParams(p);
    for (const [k, v] of Object.entries(change))
      v ? params.set(k, v) : params.delete(k);
    return "?" + params;
  };
  const select = (items, value, name) => (
    <select name={name} defaultValue={value}>
      {items.map(([v, l]) => (
        <option key={v} value={v}>
          {l}
        </option>
      ))}
    </select>
  );
  return (
    <main className="courier shipping-console" data-view={view}>
      <header>
        <h1>Courier Label</h1>
        <nav>
          {Object.entries(views).map(([v, l]) => (
            <Link
              aria-current={view === v ? "page" : undefined}
              key={v}
              to={href({ view: v, after: null, country: null, carrier: null, q:null, status:null })}
            >
              <span aria-hidden="true" className="nav-marker"/>{l}
            </Link>
          ))}
        </nav>
      </header>
      <section>

        {contactAccessLimited && <p className="contact-access-notice" role="status">Some customer contact details are restricted by Shopify. Approve the required customer data fields in the app’s access settings to display and search email addresses.</p>}
        <h2>
          {view === "daily" && carrier === "Geniki"
            ? "Geniki Daily Labels"
            : views[view]}
        </h2>
        {["daily", "tracking"].includes(view) && (
          <Form method="get" id={view==="tracking"?"courier-tracking-filters":undefined} key={p.toString()} className={view==="tracking"?"controls tracking-filters":"controls"}>
            {[...p]
              .filter(
                ([k]) => !["country", "carrier", "date", "after", "q", "status"].includes(k),
              )
              .map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
            <label>
              Country{" "}
              {select(
                [["", "All countries"], ...Object.entries(countries)],
                country,
                "country",
              )}
            </label>
            <label>
              Courier{" "}
              {select(
                [
                  ["", "All couriers"],
                  ["ACS", "ACS"],
                  ["Geniki", "Geniki"],
                ],
                carrier,
                "carrier",
              )}
            </label>
            {view === "daily" && (
              <label>
                Date <input type="date" name="date" defaultValue={date} />
              </label>
            )}
            {view === "tracking" && <label className="tracking-search">Find a shipment <input type="search" name="q" defaultValue={p.get("q")||""} maxLength={200} placeholder="Customer name, order number or email"/></label>}
            <button name={view==="tracking"?"status":undefined} value={statusFilter} disabled={busy}>Filter</button>
            {view==="tracking" && (p.get("q")||statusFilter) && <Link className="filter-reset" to={href({q:null,status:null,after:null})}>Clear search and status</Link>}
          </Form>
        )}
        {view==="tracking" && <><TrackingStatusChips selected={statusFilter} disabled={busy}/><p className="result-count">{rows.length} shipments · latest 250 matching results{p.get("q")?" · search across saved shipment history":""}</p></>}
        {view==="daily" && <DailyHandover key={date+carrier} {...{date,carrier,sandbox,dailyTotals,pickupLists,pickupWarning,genikiHandovers}}/>}
        {view==="daily"&&station.length>0&&<details style={{margin:"12px 0"}}>
          <summary>Packing Station · 50 most recent requests · {station.filter(t=>t.printError).length} errors</summary>
          <table><thead><tr><th>Order</th><th>Voucher</th><th>Task</th><th>Status</th></tr></thead><tbody>
          {station.map(t=><tr key={t.id}><td>{t.orderName}</td><td>{t.voucher}</td><td>{({choice:"New shipment",repack:"Repack",review:"Check cancellation",reprint:"Reprint",replace:"Replacement",return:"Return coupon",create:"Label"})[t.workflow]}</td><td>{t.printError?"Error":({queued:"Pending",cancelling:"Cancelling",packing:"In progress",label:"In progress",completed:"Completed",cancelled:"Cancelled"})[t.status]}</td></tr>)}
          </tbody></table><small>Refresh for updates. Print-only jobs complete when Bluetooth transfer finishes.</small>
        </details>}
        {result && <PrintDocuments result={result}/>}
        <Form method="post" key={view + p.toString()}>
          <fieldset disabled={busy}><input type="hidden" name="dailyDate" value={date}/>
            {view === "rules" ? (
              <>
                {Object.entries(countries).map(([k, v]) => (
                  <label key={k}>
                    {v}{" "}
                    {select(
                      [
                        ["ACS", "ACS"],
                        ["Geniki", "Geniki"],
                      ],
                      rules[k],
                      k,
                    )}
                  </label>
                ))}
                <button name="intent" value="rules">
                  Save rules
                </button>
              </>
            ) : (
              <>
                <div className="controls">
                  {view === "daily" ? (
                    <button name="intent" value="print">
                      Send to Packing Station
                    </button>
                  ) : (
                    <button name="intent" value="refresh">
                      Refresh selected shipments
                    </button>
                  )}
                </div>
                <div className="scroll">
                  <table>
                    <thead>
                      <tr>
                        <th>
                          <SelectAllOrders/>
                        </th>
                        <th>Order</th>
                        <th>Country</th>
                        <th>Courier</th>
                        <th>Prepared by · Parcels</th>
                            <th>Voucher</th>
                            <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {rows.map((r) => (
                        <tr key={r.id}>
                          <td>
                            <OrderSelection row={r} view={view} sandbox={sandbox}/>
                          </td>
                          <td>
                            <OrderIdentity row={r} shop={shop}/>
                            <small>{r.addressPreview || "—"}</small>
                            {(r.test || r.environment === "test") && " · Test"}
                          </td>
                          <td>
                            <CountryBadge code={r.country || r.shippingAddress?.countryCodeV2}/>
                          </td>
                          <td>
                            {r.carrier}</td><td>{r.preparedBy||"—"} · {r.pieces||r.labels?.length||"—"}</td>
                              <td><TrackingNumber carrier={r.carrier} number={r.voucher}/>{r.carrier==="Geniki" && r.voucher && <Link className="manage-voucher-link" to={"/app/geniki-operations?"+new URLSearchParams({...Object.fromEntries(p),shipment:r.id})}>Manage voucher</Link>}
                                {view==="daily"&&<DailyVoucherActions row={r} params={p} sandbox={sandbox}/>}
                                {view==="tracking"&&<CustomerReturnLink row={r} params={p}/>}
                              </td>
                              <td><span className="shipment-state" data-tone={shipmentStatus(r).tone}>{shipmentStatus(r).label}</span></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {!rows.length && (
                  <p>No shipments match this view.</p>
                )}
              </>
            )}
          </fieldset>
        </Form>
        {result?.messages && (
          <div role="status">
            {result.messages.map((m, i) => (
              <p key={i}>{m}</p>
            ))}
          </div>
        )}
      </section>
      <footer aria-label="Operations and settings">
        <Link to={"/app/employees?"+p}>Employees · manage and create</Link>
        <Link to={"/app/acs-operations?"+p}>ACS Operations</Link>
        <Link to={"/app/geniki-operations?"+p}>Geniki Operations</Link>
        <Link to={"/app/vouchers?" + p}>Other couriers · EasyMail</Link>
      </footer>
    </main>
  );
}

