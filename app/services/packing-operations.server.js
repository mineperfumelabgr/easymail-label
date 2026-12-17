import {queuePdf} from "./a4-jobs.server";
import {cancelAcsLabel} from "./acs-cancellation.server";
import {cancelPackingShipment} from "./packing-fulfillment.server";
import {genikiLive,genikiSandbox} from "./geniki.server";
import db from "../db.server";
import {adminGraphql} from "./acs-create-label.server";
import {dailyAcsLabels} from "./acs-daily.server";
import {getAcsPickupLists,extractPickupLists,issueAcsPickupList,extractIssuePickupListResult,printAcsPickupList,extractPdfBytesFromAcsResponse} from "./acs.server";
import {finalizeGenikiDay,validHandoverDate} from "./geniki-handover.server";
import {isCourierTestShop} from "./geniki.server";
import {packingToday,labelPdf} from "./packing-station.server";
import {isPosOrder,isStorePickup,matchesFulfillmentScope} from "./order-display";
import {nextPickupDay,PICKUP,packingDelivery} from "./packing-station";

const historyCutoff=()=>new Date(Date.now()-90*86400000);
const athensDay=date=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date(date));
const validDay=date=>/^\d{4}-\d{2}-\d{2}$/.test(date)&&Number.isFinite(Date.parse(date+"T12:00:00Z"))&&new Date(date+"T12:00:00Z").toISOString().slice(0,10)===date;
const dateRange=date=>{const noon=Date.parse(date+"T12:00:00Z");return {gte:new Date(noon-36*3600000),lt:new Date(noon+36*3600000)}};
const active={voucher:{not:null},status:{notIn:["Cancelled","Superseded"]}};
const readAcs=async fn=>{try{return {rows:await fn(),error:null};}catch(e){return {rows:[],error:e.message||"ACS data unavailable."};}};
const scope=shop=>({shop,environment:isCourierTestShop(shop)?"test":"live",AND:[{OR:[{orderSourceName:null},{orderSourceName:{not:"pos"}}]}]});
const pieces=row=>Math.max(1,Number(row.pieces)||row.labels?.length||1);
const stats=rows=>({orders:rows.length,parcels:rows.reduce((n,r)=>n+pieces(r),0)});
const audit=(identity,action,details={},extra={})=>({shop:identity.shop,employeeId:identity.employee.id,employeeName:identity.employee.name,action,details,...extra});
async function openChecks(shop,carrier,date,tx=db){
  // A queued order has no voucher; an issuing/review/label order must be resolved.
  // Geniki uses creation date, so conservatively block if any Geniki request is unresolved.
  return tx.packingStationPending.findMany({where:{shop,carrier,state:{not:"queued"},...(carrier==="ACS"?{OR:[{pickupDate:date},{pickupDate:null}]}:{})},select:{orderName:true,state:true}});
}
function parseNumbers(value){try{return JSON.parse(value);}catch{return [];}}
function summary(row){
  return {key:row.key||"shipment:"+row.id,voucher:String(row.voucher),orderName:row.orderName||"",name:row.recipientName||row.customerName||"",numbers:[...new Set((Array.isArray(row.labels)?row.labels:[]).map(String).filter(n=>n&&n!==String(row.voucher)))]};
}
async function queuedForDay(shop,date){
  return db.packingStationPending.count({where:{shop,state:"queued",carrier:{in:["ACS","Geniki"]},OR:[{pickupDate:date},{pickupDate:null}]}});
}
export async function loadHandover(admin,shop,date){
  if(!validDay(date))throw new Error("Choose a valid date.");
  const today=packingToday(),sandbox=isCourierTestShop(shop),environment=sandbox?"test":"live";
  const [storedAcs,genikiRows,manual,legacy,lists,genikiRecord,locks,acsBlocked,genikiBlocked,acsAudit,genikiAudit]=await Promise.all([
    db.courierShipment.findMany({where:{...scope(shop),...active,carrier:"ACS",pickupDate:date},select:{id:true,recipientName:true,customerName:true,voucher:true,pieces:true,labels:true,orderName:true}}),
    db.courierShipment.findMany({where:{...scope(shop),...active,carrier:"Geniki",createdAt:dateRange(date)},select:{id:true,recipientName:true,customerName:true,voucher:true,pieces:true,labels:true,orderName:true,createdAt:true,pickupDate:true}}),
    sandbox?[]:db.acsManualShipment.findMany({where:{shop,pickupDate:date},select:{id:true,reference:true,recipientName:true,voucherNo:true,pieces:true,shipmentNumbers:true}}),
    sandbox?{rows:[],error:null}:readAcs(()=>dailyAcsLabels(admin,date)),
    sandbox?{rows:[],error:null}:readAcs(()=>getAcsPickupLists(date).then(extractPickupLists)),
    db.genikiDailyHandover.findUnique({where:{shop_date_environment:{shop,date,environment}}}),
    db.packingHandoverLock.findMany({where:{shop,date}}),
    openChecks(shop,"ACS",date),openChecks(shop,"Geniki",date),
    db.packingAudit.findFirst({where:{shop,carrier:"ACS",pickupDate:date,action:"handover"},orderBy:{createdAt:"desc"},select:{employeeName:true,createdAt:true}}),
    db.packingAudit.findFirst({where:{shop,carrier:"Geniki",pickupDate:date,action:"handover"},orderBy:{createdAt:"desc"},select:{employeeName:true,createdAt:true}})
  ]);
  const acsRows=[...new Map([...legacy.rows.map(r=>({...r,key:"legacy:"+r.orderId,voucher:r.voucherNumber,labels:r.shipmentNumbers})),...manual.map(r=>({...r,key:"manual:"+r.id,orderName:r.reference,voucher:r.voucherNo,labels:parseNumbers(r.shipmentNumbers)})),...storedAcs].filter(r=>r.voucher).map(r=>[r.voucher,r])).values()];
  const geniki=genikiRows.filter(r=>athensDay(r.createdAt)===date);
  const lastGenikiClose=genikiRecord?.finalizedAt||genikiAudit?.createdAt||null;
  const future=geniki.filter(r=>(!lastGenikiClose||r.createdAt>lastGenikiClose)&&r.pickupDate&&r.pickupDate>today).map(r=>({orderName:r.orderName,pickupDate:r.pickupDate}));
  const acsList=lists.rows.filter(r=>/^\d+$/.test(r.pickupListNo));
  return {date,today,sandbox,queued:await queuedForDay(shop,date),acs:{...stats(acsRows),vouchers:acsRows.map(summary),warning:[legacy.error,lists.error].filter(Boolean).join(" · "),lists:acsList,blocked:acsBlocked,lock:locks.find(r=>r.carrier==="ACS")?.state||null,last:acsAudit},geniki:{...stats(geniki),vouchers:geniki.map(summary),blocked:genikiBlocked,future,lock:locks.find(r=>r.carrier==="Geniki")?.state||null,record:genikiRecord|| (lastGenikiClose?{finalizedAt:lastGenikiClose}:null),last:genikiAudit,newAfterClose:lastGenikiClose?geniki.filter(r=>r.createdAt>lastGenikiClose).length:0}};
}
async function beginHandover(shop,carrier,date,firstOnly){
  // Serializable with the packing claim: no new station voucher can start while closing.
  await db.$transaction(async tx=>{
    const existing=await tx.packingHandoverLock.findUnique({where:{shop_carrier_date:{shop,carrier,date}}});
    if(firstOnly&&existing?.state==="done")throw new Error("ACS already closed. Review the existing list.");
    if(existing&&["issuing","review"].includes(existing.state))throw new Error("A previous handover is in progress or uncertain. Check Daily Labels in Shopify before retrying.");
    const blockers=await openChecks(shop,carrier,date,tx);
    if(blockers.length)throw new Error("Verify all pending shipping labels first: "+blockers.map(x=>x.orderName).join(", "));
    await tx.packingHandoverLock.upsert({where:{shop_carrier_date:{shop,carrier,date}},create:{shop,carrier,date,state:"issuing"},update:{state:"issuing"}});
  },{isolationLevel:"Serializable"});
}
async function finishHandover(identity,carrier,date,details){
  await db.$transaction(async tx=>{
    await tx.packingAudit.create({data:audit(identity,"handover",details,{carrier,pickupDate:date})});
    await tx.packingHandoverLock.update({where:{shop_carrier_date:{shop:identity.shop,carrier,date}},data:{state:"done"}});
  });
}
async function acsPdf(number,date){
  const bytes=extractPdfBytesFromAcsResponse(await printAcsPickupList(number,date));
  if(!bytes?.length)throw new Error("ACS returned no pickup list PDF. Reprint the existing list.");
  return {pdf:Buffer.from(bytes).toString("base64"),documentName:"ACS pickup list "+number};
}
export async function operationsAction(admin,identity,form,combined=false,snapshot=null){
  const shop=identity.shop,intent=String(form.get("intent")||""),date=String(form.get("date")||"");
  if(intent==="historyReprint"){
    const id=String(form.get("auditId")||"");
    const entry=await db.packingAudit.findFirst({where:{shop,id,action:"completed",createdAt:{gte:historyCutoff()}}});
    if(!entry||entry.details?.pickup)throw new Error("No printable shipping label for this history record.");
    const row=await db.courierShipment.findFirst({where:{...scope(shop),...active,id:String(entry.details?.shipmentId||""),voucher:entry.details?.voucher||"invalid"}});
    if(!row)throw new Error("Voucher is no longer active. Ask your administrator to review it.");
    const pdf=await labelPdf(row);
    await db.packingAudit.create({data:audit(identity,"reprint",{voucher:row.voucher},{orderId:entry.orderId,orderName:entry.orderName,carrier:row.carrier,pickupDate:row.pickupDate})});
    return {pdf,documentName:"Shipping label",message:"Existing voucher retrieved; no new shipment created."};
  }
  if(!validDay(date)||date>packingToday())throw new Error("Choose today or a past handover date.");
  const data=intent==="acsPrintList"?null:snapshot??await loadHandover(admin,shop,date);
  if(intent==="closeDay"){
    if(form.get("confirmed")!=="yes")throw new Error("Confirm the day first.");
    const {acs,geniki}=data;
    if(acs.warning||[acs,geniki].some(c=>c.blocked.length||["issuing","review"].includes(c.lock))||geniki.future.length)
      throw new Error("Resolve the courier warnings below first.");
    const queued=data.queued;
    if(queued)throw new Error("Complete or release "+queued+" assigned orders first.");
    const issue=!!acs.orders&&!acs.last&&!acs.lists.length&&!data.sandbox;
    const finalize=!!geniki.orders&&(!geniki.record||!!geniki.newAfterClose);
    const key=form.get("job")||"";
    if(!issue&&!finalize)throw new Error("Nothing pending. Review existing lists.");
    if(issue!==(form.get("issue")==="yes")||finalize!==(form.get("finalize")==="yes"))throw new Error("Courier status changed. Refresh and check again.");
    if(issue&&!/^[0-9a-f]{48}$/.test(key))throw new Error("Use the Android station for A4.");
    if(finalize&&!validHandoverDate(date,packingToday()))throw new Error("Check Geniki date.");
    const run=intent=>operationsAction(admin,identity,new URLSearchParams({intent,date,confirmed:"yes"}),true,intent==="acsGenerate"?data:null);
    let issuedNumber;
    try{
      if(issue){
        const result=await run("acsGenerate");
        issuedNumber=result.issuedNumber;
        const {pdf}=await acsPdf(issuedNumber,date);
        queuePdf(key,Buffer.from(pdf,"base64"));
        if(result.warnings?.length)return {...result,error:"Check unprinted ACS vouchers before finalizing Geniki."};
      }
      const result=finalize?await run("genikiFinalize"):null;
      return {day:true,issuedNumber,message:[
        issue?"ACS #"+issuedNumber+" · PDF prepared. Check the Brother printout.":acs.orders?"ACS list already issued. Check for additional vouchers separately.":"No ACS vouchers.",
        finalize?"Geniki · "+result.message:geniki.record?"Geniki already finalized.":"No Geniki vouchers."
      ].join(" ")};
    }catch(e){return {issuedNumber,error:(issuedNumber?"ACS #"+issuedNumber+" issued. Check paper and use Print A4 if needed. ":"")+e.message};}
  }
  if(intent==="voucherCopy"||intent==="voucherCancel"){
    const carrier=String(form.get("carrier"));
    const card=carrier==="ACS"?data.acs:carrier==="Geniki"?data.geniki:null;
    const item=card?.vouchers.find(v=>v.key===form.get("key")&&v.voucher===form.get("voucher"));
    if(!item||carrier==="ACS"&&data.sandbox)throw new Error("Voucher no longer available. Refresh.");
    const {voucher,key}=item;
    const stored=key.startsWith("shipment:");
    const row=stored?await db.courierShipment.findFirst({where:{...scope(shop),...active,id:key.slice(9),carrier,voucher}}):null;
    if(stored&&!row)throw new Error("Shipment changed. Refresh.");
    const orderId=row?.sourceOrderId||row?.orderId||(key.startsWith("legacy:")?key.slice(7):null);
    const meta={orderId,orderName:item.orderName,carrier,pickupDate:date};
    if(intent==="voucherCopy"){
      const pdf=await labelPdf(row||{carrier,voucher,environment:"live"});
      await db.packingAudit.create({data:audit(identity,"reprint",{voucher},meta)});
      return {pdf,thermal:true,documentName:"Shipping label"};
    }
    if(form.get("confirmed")!=="yes")throw new Error("Confirm voucher cancellation.");
    if(orderId&&await db.packingRework.findFirst({where:{shop,openOrderId:orderId}}))throw new Error("Resolve the linked rework first.");
    const api=data.sandbox?genikiSandbox:genikiLive;
    if(carrier==="Geniki"&&!row?.jobId)throw new Error("Missing Geniki job.");
    const token=carrier==="Geniki"?await api.authenticate():null;
    const cancel=async()=>{
      if(carrier==="ACS")return cancelAcsLabel(admin,voucher,orderId);
      await api.cancel(token,row.jobId);
      return "Voucher cancelled";
    };
    const locked={shop,carrier,date};
    await db.$transaction(async tx=>{
      const prior=await tx.packingHandoverLock.findUnique({where:{shop_carrier_date:locked}});
      if(["issuing","review"].includes(prior?.state))throw new Error("Handover busy or under review.");
      await tx.packingHandoverLock.upsert({where:{shop_carrier_date:locked},create:{...locked,state:"issuing"},update:{state:"issuing"}});
    },{isolationLevel:"Serializable"});
    let attempted=false;
    try{
      const execute=()=>{attempted=true;return cancel();};
      const current=stored?await db.courierShipment.findFirst({where:{shop,id:row.id,voucher,status:row.status}}):null;
      if(stored&&!current)throw new Error("Shipment changed. Refresh.");
      const handled=current&&await cancelPackingShipment(current,execute);
      const message=handled||await execute();
      await db.$transaction(async tx=>{
        if(!handled&&stored)await tx.courierShipment.update({where:{id:row.id},data:{status:"Cancelled"}});
        if(key.startsWith("manual:"))await tx.acsManualShipment.deleteMany({where:{shop,id:key.slice(7),voucherNo:voucher}});
        await tx.packingAudit.create({data:audit(identity,"voucher_cancelled",{voucher},meta)});
        await tx.packingHandoverLock.update({where:{shop_carrier_date:locked},data:{state:"done"}});
      });
      return {message:voucher+" · "+message};
    }catch(e){
      await db.packingHandoverLock.updateMany({where:locked,data:{state:attempted?"review":"done"}});
      throw new Error(attempted?"Check cancellation in Daily Labels before retrying. "+e.message:e.message);
    }
  }
  if(intent==="acsPrintList"){
    if(isCourierTestShop(shop))throw new Error("ACS is disabled in the test store.");
    const number=String(form.get("number")||"");
    if(!/^\d+$/.test(number))throw new Error("Invalid number.");
    const issued=await db.packingAudit.findFirst({where:{shop,action:"handover",carrier:"ACS",pickupDate:date,details:{path:["number"],equals:number}},select:{id:true}});
    if(!issued&&!extractPickupLists(await getAcsPickupLists(date)).some(l=>String(l.pickupListNo)===number))throw new Error("Pickup list not found for this date.");
    const result=await acsPdf(number,date);
    await db.packingAudit.create({data:audit(identity,"handover_reprint",{number},{carrier:"ACS",pickupDate:date})});
    return result;
  }
  const carrier=intent==="acsGenerate"?"ACS":intent==="genikiFinalize"?"Geniki":null;
  if(!carrier)throw new Error("Unknown operation.");
  if(form.get("confirmed")!=="yes")throw new Error("Confirm the handover first.");
  if(carrier==="ACS"&&data.acs.warning)throw new Error("ACS counts or existing pickup lists are unavailable. Refresh before issuing.");
  if(carrier==="ACS"&&(data.sandbox||!data.acs.orders))throw new Error("No live ACS vouchers for this pickup date.");
  if(carrier==="Geniki"&&(!data.geniki.orders||!validHandoverDate(date,packingToday())))throw new Error("No Geniki vouchers for this creation date.");
  if(carrier==="Geniki"&&data.geniki.record&&!data.geniki.newAfterClose)throw new Error("Geniki already confirmed this date. No newer vouchers are recorded.");
  if(carrier==="Geniki"&&data.geniki.future.length)throw new Error("Some vouchers were prepared for a future pickup. Geniki closes by creation date; finalize this creation date when all parcels are ready for collection.");
  if(combined&&carrier==="ACS"&&(data.acs.last||data.acs.lists.length))throw new Error("ACS list already exists. Review it before proceeding.");
  await beginHandover(shop,carrier,date,combined&&carrier==="ACS");
  let result;
  try{
    if(carrier==="ACS"){
      result=extractIssuePickupListResult(await issueAcsPickupList(date));
      if(!result.pickupListNo||!/^\d+$/.test(result.pickupListNo))throw new Error(result.errorMessage||"ACS did not return a pickup list number.");
      await finishHandover(identity,carrier,date,{number:result.pickupListNo,orders:data.acs.orders,parcels:data.acs.parcels,unprinted:result.unprintedVouchers});
    }else{
      result=await finalizeGenikiDay(shop,date,data.sandbox?"test":"live",packingToday());
      // The service itself reports when the courier accepted but the history write failed.
      await finishHandover(identity,carrier,date,{messages:result.messages,orders:data.geniki.orders,parcels:data.geniki.parcels});
    }
  }catch(e){
    await db.packingHandoverLock.updateMany({where:{shop,carrier,date,state:"issuing"},data:{state:"review"}});
    throw new Error("Handover requires review: "+e.message+" Check Shopify Daily Labels before retrying.");
  }
  if(carrier==="Geniki")return {message:result.messages.join(" ")};
  return {issuedNumber:String(result.pickupListNo),message:"ACS pickup list "+result.pickupListNo+" issued.",warnings:result.unprintedVouchers||[]};
}
function foldName(value){
  return String(value||"").normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/ς/g,"σ").trim();
}

async function historyNames(shop,ids,admin){
  const names=new Map();
  for(let i=0;i<ids.length;i+=500){
    const batch=ids.slice(i,i+500);
    const rows=await db.courierShipment.findMany({
      where:{shop,OR:[{orderId:{in:batch}},{sourceOrderId:{in:batch}}]},
      select:{orderId:true,sourceOrderId:true,customerName:true,recipientName:true},orderBy:{createdAt:"desc"}
    });
    for(const row of rows){
      const name=row.customerName?.trim()||row.recipientName?.trim();
      if(name)for(const id of [row.orderId,row.sourceOrderId])if(id&&!names.has(id))names.set(id,name);
    }
  }
  const missing=ids.filter(id=>!names.has(id)&&/^gid:\/\/shopify\/Order\/\d+$/.test(id));
  for(let i=0;i<missing.length;i+=100){
    try{
      const {data}=await adminGraphql(admin,`query PackingNames($ids:[ID!]!){nodes(ids:$ids){... on Order{id customer{displayName} shippingAddress{name}}}}`,{ids:missing.slice(i,i+100)});
      for(const o of data.nodes)if(o)names.set(o.id,o.customer?.displayName||o.shippingAddress?.name||"");
    }catch{console.warn("Packing history name lookup unavailable");break;}
  }
  return names;
}

export async function loadHistory(shop,query="",admin=null){
  const q=String(query||"").trim().slice(0,100);
  const cutoff=historyCutoff();
  const idsFor=records=>[...new Set(records.map(e=>e.orderId).filter(Boolean))];
  const searchNames=admin&&q&&/\p{L}/u.test(q);
  const scope=searchNames?await db.packingAudit.groupBy({by:["orderId"],where:{shop,createdAt:{gte:cutoff},orderId:{not:null}}}):[];
  let names=await historyNames(shop,idsFor(scope),admin);
  const words=foldName(q).split(/\s+/);
  const matched=scope.filter(e=>words.every(w=>foldName(names.get(e.orderId)).includes(w))).map(e=>e.orderId);
  const entries=await db.packingAudit.findMany({where:{shop,createdAt:{gte:cutoff},...(q?{OR:[{orderId:{in:matched}},{orderName:{contains:q,mode:"insensitive"}},{details:{path:["voucher"],string_contains:q}},{employeeName:{contains:q,mode:"insensitive"}}]}:{})},orderBy:{createdAt:"desc"},take:150});
  // Enrich completion with the persisted per-item exceptions and the current voucher state.
  const sessionIds=[...new Set(entries.filter(e=>e.action==="completed"&&e.sessionId).map(e=>e.sessionId))];
  const checks=await db.packingAudit.findMany({where:{shop,sessionId:{in:sessionIds},action:"product_check"},select:{sessionId:true,details:true,createdAt:true}});
  const map=new Map(checks.map(e=>[e.sessionId,e]));
  if(admin&&!searchNames)names=await historyNames(shop,idsFor(entries),admin);
  return entries.map(e=>({...e,customerName:names.get(e.orderId)||"",productCheck:e.action==="completed"?map.get(e.sessionId)||null:null}));
}
async function storePickupSummary(admin,reservedIds){
  // Live Shopify state, including orders prepared outside the Packing Station and on previous days.
  const search="delivery_method:pick-up -status:cancelled -source_name:pos -fulfillment_status:fulfilled";
  let after=null,waiting=0,assigned=0,ready=0,hasMore=false;
  try{
    for(let page=0;page<20;page++){
      const {data}=await adminGraphql(admin,`query($after:String,$search:String!){orders(first:50,after:$after,query:$search){pageInfo{hasNextPage endCursor} nodes{id sourceName cancelledAt displayFulfillmentStatus fulfillmentOrders(first:10){pageInfo{hasNextPage} nodes{status deliveryMethod{methodType}}}}}}`,{after,search});
      for(const o of data.orders.nodes){
        if(o.cancelledAt||isPosOrder(o)||packingDelivery(o)!==PICKUP)continue;
        if(o.displayFulfillmentStatus==="READY_FOR_PICKUP"){ready++;continue;}
        if(!["UNFULFILLED","OPEN"].includes(o.displayFulfillmentStatus)||o.fulfillmentOrders.nodes.some(g=>!["CANCELLED","CLOSED","OPEN"].includes(g.status)))continue;
        if(reservedIds.has(o.id))assigned++;else waiting++;
      }
      hasMore=data.orders.pageInfo.hasNextPage;if(!hasMore)break;after=data.orders.pageInfo.endCursor;
    }
    return {waiting,assigned,ready,hasMore};
  }catch(e){console.warn("STORE_PICKUP_OVERVIEW",e.message);return {waiting:null,assigned:null,ready:null,hasMore:false,error:"Store pickup counts unavailable. Refresh to try again."};}
}
export async function loadOverview(admin,shop){
  const today=packingToday(),tomorrow=nextPickupDay(today);
  const [reserved,packedRows,shipments]=await Promise.all([
    db.packingStationPending.findMany({where:{shop},select:{orderId:true,state:true,pickupDate:true,carrier:true}}),
    db.packingAudit.findMany({where:{shop,action:"completed",createdAt:dateRange(today)},select:{createdAt:true,details:true}}),
    db.courierShipment.findMany({where:{...scope(shop),...active,pickupDate:{in:[today,tomorrow]}},select:{pickupDate:true,pieces:true,labels:true,carrier:true}})
  ]);
  const reservedIds=new Set(reserved.map(r=>r.orderId));
  const storePickupPromise=storePickupSummary(admin,reservedIds);
  let waiting=0,waitingPickup=0,after=null,hasMore=false,waitingError=null;
  try{for(let page=0;page<20;page++){
    const {data}=await adminGraphql(admin,`query($after:String){orders(first:50,after:$after,query:"-source_name:pos -status:cancelled (fulfillment_status:unfulfilled OR fulfillment_status:partial OR fulfillment_status:unshipped)"){pageInfo{hasNextPage endCursor} nodes{id sourceName cancelledAt displayFulfillmentStatus shippingLine{deliveryCategory} shippingAddress{countryCodeV2} fulfillmentOrders(first:10){pageInfo{hasNextPage} nodes{status deliveryMethod{methodType}}}}}}`,{after});
    for(const o of data.orders.nodes){
      if(reservedIds.has(o.id)||isPosOrder(o)||!matchesFulfillmentScope(o,"unfulfilled"))continue;
      const delivery=packingDelivery(o);
      if(delivery===PICKUP&&["UNFULFILLED","OPEN"].includes(o.displayFulfillmentStatus)&&o.fulfillmentOrders.nodes.every(g=>["CANCELLED","CLOSED","OPEN"].includes(g.status))){waitingPickup++;waiting++;}
      else if(delivery==="Shipping"&&!isStorePickup(o)&&["GR","CY","BG"].includes(o.shippingAddress?.countryCodeV2))waiting++;
    }
    hasMore=data.orders.pageInfo.hasNextPage;if(!hasMore)break;after=data.orders.pageInfo.endCursor;
  }}catch(e){waiting=null;waitingPickup=null;hasMore=false;waitingError="Shopify order count unavailable. Open Packing Station or refresh.";}
  return {today,tomorrow,storePickup:await storePickupPromise,waiting,waitingPickup,readyInStore:packedRows.filter(r=>r.details?.pickup&&athensDay(r.createdAt)===today).length,waitingError,hasMore,assigned:reserved.length,awaitingLabel:reserved.filter(r=>r.state!=="queued").length,packed:packedRows.filter(r=>athensDay(r.createdAt)===today).length,pickupToday:stats(shipments.filter(r=>r.pickupDate===today)),pickupTomorrow:stats(shipments.filter(r=>r.pickupDate===tomorrow))};
}

