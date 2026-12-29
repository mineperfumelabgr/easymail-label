import {reviewOwner,moveReview} from "./packing-review";
import {confirmPickup,pickupStatusQuery,acceptedPickupReview,assertPickupAccepted} from "./pickup-confirmation";
import {selectedGifts,packedGifts} from "./gift-profile";
import {priorLabel,matchesChoice,acceptsPackedParcel,packedContents} from "./reopened-order";
import {metrics,pickupCode} from "./packing-metrics";
import db from "../db.server";
import {adminGraphql,parseCodAmountOverride} from "./acs-create-label.server";
import {issue,rulesFor} from "./courier-workspace.server";
import {withOrderContacts} from "./shopify-order-details.server";
import {matchesFulfillmentScope} from "./order-display";
import {batchPickupDate} from "./batch-pickup-date";
import {genikiLive,genikiSandbox,isCourierTestShop} from "./geniki.server";
import {extractPdfBytesFromAcsResponse,printAcsVoucher} from "./acs.server";
import {isPosOrder,isStorePickup} from "./order-display";
import {currentGroups,remainingLines,verifyPackingChecks,giftSampleCount,scanLabel,scanCode,PICKUP,packingDelivery,readyPickupGroups} from "./packing-station";
import {PDFDocument} from "pdf-lib";

export const packingToday=()=>new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"}).format(new Date());

export async function packingOrder(admin,id,{allowPickup=false}={}){
  const {data}=await adminGraphql(admin,`query($id:ID!){order(id:$id){id name test sourceName cancelledAt note tags displayFulfillmentStatus shippingLine{deliveryCategory} acs:metafield(namespace:"acs",key:"voucher_number"){value} fulfillments(first:100){id status trackingInfo{number}} fulfillmentOrders(first:10){pageInfo{hasNextPage} nodes{id status deliveryMethod{methodType} assignedLocation{location{id}} lineItems(first:50){pageInfo{hasNextPage} nodes{id remainingQuantity totalQuantity lineItem{id title variantTitle image{url} variant{id}}}}}}}}`,{id});
  const order=data.order;
  if(!order||order.cancelledAt||isPosOrder(order)||(!allowPickup&&isStorePickup(order)))throw new Error("Cancelled, pickup or unavailable order.");
  return order;
}

export async function packingLines(admin,order,{guides=false,pickup=false}={}){
  const ids=[...new Set(currentGroups(order.fulfillmentOrders).flatMap(g=>g.lineItems.nodes.filter(i=>i.remainingQuantity>0).map(i=>i.lineItem.variant?.id)).filter(Boolean))];
  const byId=new Map();
  for(let i=0;i<ids.length;i+=25){
    const variables={ids:ids.slice(i,i+25)};
    const basicQuery=`query($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id product{productType} barcodes(first:20){nodes{value}}}}}`;
    let response;
    if(guides){
      try{
        response=await adminGraphql(admin,`query($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{id product{productType main:inCollection(id:"gid://shopify/Collection/656458744156") last:inCollection(id:"gid://shopify/Collection/656458875228")} barcodes(first:20){nodes{value}}}}}`,variables);
        if(!Array.isArray(response.data?.nodes)||response.errors?.length)response=null;
      }catch{console.warn("Packing guide collection lookup unavailable; continuing without guide.");}
    }
    response ||= await adminGraphql(admin,basicQuery,variables);
    for(const variant of response.data.nodes.filter(Boolean))byId.set(variant.id,variant);
  }
  for(const group of order.fulfillmentOrders.nodes)for(const item of group.lineItems.nodes)if(item.lineItem.variant)item.lineItem.variant=byId.get(item.lineItem.variant.id)||item.lineItem.variant;
  return remainingLines(order,{pickup});
}

const environmentFor=(shop,order)=>order.test||isCourierTestShop(shop)?"test":"live";
async function shipmentFor(shop,order){
  const row=await db.courierShipment.findFirst({where:{shop,environment:environmentFor(shop,order),OR:[{orderId:order.id},{sourceOrderId:order.id}],status:{notIn:["Cancelled","Superseded"]}},orderBy:{createdAt:"desc"}});
  if(row?.carrier==="ACS"&&row.voucher&&order.displayFulfillmentStatus==="UNFULFILLED"){
    const snapshot=await db.acsTrackingSnapshot.findFirst({where:{shop,voucherNo:row.voucher},select:{status:true}});
    row.trackingState=snapshot?.status;
  }
  return row;
}

function numbersFor(row){
  if(!row?.voucher)throw new Error("No issued voucher found. Review the shipment in Daily Labels.");
  const numbers=[...new Set((Array.isArray(row.labels)&&row.labels.length?row.labels:[row.voucher]).map(scanCode).filter(Boolean))];
  if(numbers.length<Number(row.pieces||1))throw new Error("Not all parcel numbers are available.");
  return numbers;
}
import {WAIT,finishShipment} from "./packing-fulfillment.server";
async function confirmedShipment(admin,shop,pending,strict=false){
  const order=await packingOrder(admin,pending.orderId);
  const row=await shipmentFor(shop,order);
  if(!row?.voucher||row.carrier!==pending.carrier)throw new Error("The issued voucher could not be confirmed. Review Daily Labels.");
  if(pending.voucherChoice?.mode==="new"&&row.id===pending.voucherChoice.id)throw new Error("New label not issued. Check Daily Labels.");
  const labels=numbersFor(row);
  if(!strict&&[WAIT,"Submitting fulfillment"].includes(row.status))return {row,labels,order};
  const tracking=new Set(order.fulfillments.filter(f=>f.status!=="CANCELLED").flatMap(f=>f.trackingInfo.map(t=>scanCode(t.number))));
  if(order.displayFulfillmentStatus!=="FULFILLED"||!labels.every(n=>tracking.has(n)))throw new Error("Voucher exists but Shopify fulfillment or tracking is incomplete. Review the existing shipment before continuing.");
  return {row,labels};
}
export async function sessionVoucher(admin,shop,pending){
  const {row,labels}=await confirmedShipment(admin,shop,pending,true);
  if(JSON.stringify(labels)!==JSON.stringify(pending.labels))throw Error("Shipment changed.");
  return labelPdf(row);
}
export async function labelPdf(row){
  const pdf=await PDFDocument.create();
  const api=row.environment==="test"?genikiSandbox:genikiLive;
  const key=row.carrier==="Geniki"?await api.authenticate():null;
  for(const number of row.carrier==="ACS"?[row.voucher]:numbersFor(row)){
    const bytes=row.carrier==="Geniki"?await api.pdf(key,number):extractPdfBytesFromAcsResponse(await printAcsVoucher(number,{printType:1,startPosition:1}));
    const source=await PDFDocument.load(bytes);
    for(const page of await pdf.copyPages(source,source.getPageIndices()))pdf.addPage(page);
  }
  if(!pdf.getPageCount())throw new Error("No printable label was returned.");
  return Buffer.from(await pdf.save()).toString("base64");
}

async function orderTag(admin,id,tag,add){
  const field=add?"tagsAdd":"tagsRemove";
  const {data}=await adminGraphql(admin,`mutation($id:ID!,$tags:[String!]!){${field}(id:$id,tags:$tags){userErrors{message}}}`,{id,tags:[tag]});
  if(data[field].userErrors.length)throw new Error(data[field].userErrors.map(e=>e.message).join(", "));
}

async function readyToPrint(admin,shop,pending){
  const {row,labels,order}=await confirmedShipment(admin,shop,pending);
  const check=await db.packingAudit.findFirst({where:{shop,sessionId:pending.id,action:"product_check"}});
  const early=check?.details?.early;
  if(early){
    if(row.environment!=="live")throw Error("Live voucher required.");
    if(order)await finishShipment(admin,row,order,labels);
    const verified=await confirmedShipment(admin,shop,pending,true);
    if(verified.row.id!==row.id)throw Error("Shipment changed.");
  }
  const saved=await db.packingStationPending.updateMany({where:{id:pending.id,shop,state:{in:["issuing","review"]}},data:{state:"label",labels,verified:[],message:null}});
  if(!saved.count)throw new Error("Packing session changed. Reload.");
  if(early)return {prepared:true};
  try{return {printSession:pending.id,pdf:await labelPdf(row),documentName:"Shipping label"};}
  catch(e){return {error:"Voucher issued. Printing failed: "+e.message+". Reprint the existing label."};}
}

export async function packingQueue(admin,shop,employeeId){
  const employee=employeeId?await db.employee.findFirst({where:{shop,id:employeeId},select:{id:true,name:true}}):null;
  const assigned=await db.packingStationPending.findMany({where:{shop},orderBy:[{position:"asc"},{createdAt:"asc"}]});
  const reviews=employee?assigned.filter(r=>r.employeeId===reviewOwner(employee.id))
    .map(({id,orderName,carrier})=>({id,orderName,carrier})):[];
  return {employee,assigned,reviews,own:employee?assigned.filter(r=>r.employeeId===employee.id):[]};
}

export async function packingOrderSummary(admin,id){
  const {data}=await withOrderContacts(admin,fields=>`query($id:ID!){order(id:$id){id name note tags sourceName test cancelledAt displayFulfillmentStatus displayFinancialStatus shippingLine{deliveryCategory} paymentGatewayNames totalOutstandingSet{shopMoney{amount currencyCode}} ${fields}}}`,{id});
  return data.order;
}

export async function packingAction(admin,shop,f,{defer=false}={}){
  const intent=String(f.get("intent")||"");
  const employeeId=String(f.get("employee")||"");
  const employee=await db.employee.findFirst({where:{shop,id:employeeId},select:{id:true,name:true}});
  if(!employee)throw new Error("Choose an employee.");
  const first=()=>db.packingStationPending.findFirst({where:{shop,employeeId},orderBy:[{position:"asc"},{createdAt:"asc"}]});
  if(intent!=="releaseBatch"&&(await first())?.message==="ADMIN_REWORK")throw new Error("Finish the active rework first.");
  const audit=(pending,action,details={})=>({shop,employeeId,employeeName:employee.name,sessionId:["reprint","skip","release"].includes(action)?null:pending?.id||null,orderId:pending?.orderId||null,orderName:pending?.orderName||null,action,carrier:pending?.carrier||null,pickupDate:pending?.pickupDate||null,details});
  if(intent==="parkReview"||intent==="resumeReview"){
    if(!defer)throw Error("Packing Station only.");
    const sessionId=String(f.get("sessionId")||"");
    const progress=JSON.parse(String(f.get("progress")||"{}"));
    return db.$transaction(tx=>moveReview(tx,shop,employeeId,sessionId,intent==="resumeReview",progress),
      {isolationLevel:"Serializable"});
  }
  if(intent==="assign"){
    const ids=[...new Set(f.getAll("orderIds").map(String))];
    if(!ids.length||ids.length>50||ids.some(id=>!/^gid:\/\/shopify\/Order\/\d+$/.test(id)))throw new Error("Select between 1 and 50 orders.");
    if(await first())throw new Error("Finish or release your current batch first.");
    const pickupDate=batchPickupDate(new URLSearchParams({batchPickupDate:String(f.get("batchPickupDate")||"")}),"",packingToday());
    const rules=await rulesFor(shop);
    const rows=[];
    const conflicts=[];
    const requested=new Set(f.getAll("reworks"));
    for(const id of ids){
      if(defer&&requested.has(id)){
        const task=await db.packingRework.findFirst({where:{shop,orderId:id,status:"queued",employeeId:null}});
        if(!task||f.get("task:"+id)!==task.id)throw new Error("Rework changed. Refresh the list.");
        rows.push({task,orderName:task.orderName,position:rows.length});
        continue;
      }
      const o=await packingOrderSummary(admin,id);
      if(!o||!matchesFulfillmentScope(o,"unfulfilled"))throw new Error("An order is no longer eligible. Refresh the list.");
      const details=await packingOrder(admin,id,{allowPickup:true});
      const delivery=packingDelivery(details);
      if(!delivery)throw new Error("Mixed or unavailable delivery groups. Review in Shopify.");
      if(delivery===PICKUP)readyPickupGroups(details);
      else if(isStorePickup(details)||!o.shippingAddress||!rules[o.shippingAddress.countryCodeV2])throw new Error("Shipping address unavailable. Refresh the list.");
      const existing=await shipmentFor(shop,details);
      let voucherChoice;
      if(details.acs?.value||existing){
        const label=defer&&delivery!==PICKUP&&priorLabel(details,existing);
        if(!label)throw new Error(o.name+" already has a courier request. Review it in Daily Labels.");
        const mode=f.get("mode:"+id);
        const choice={...label,mode};
        if(!matchesChoice(choice,label)||f.get("shipment:"+id)!==label.id||f.get("voucher:"+id)!==label.voucher){
          conflicts.push({orderId:id,name:o.name,...label});
          continue;
        }
        voucherChoice=choice;
      }else if(f.has("mode:"+id))throw new Error(o.name+" · Shipment changed. Refresh.");
      rows.push({shop,orderId:id,orderName:o.name,employeeId,voucherChoice,carrier:voucherChoice?.carrier||(delivery===PICKUP?PICKUP:rules[o.shippingAddress.countryCodeV2]),position:rows.length,pickupDate:delivery===PICKUP?null:pickupDate});
    }
    if(conflicts.length)return {conflicts};
    try{
      await db.$transaction(async tx=>{
        if(await tx.packingStationPending.findFirst({where:{shop,employeeId}}))throw new Error("Employee already has an assigned batch.");
        const normal=rows.filter(r=>!r.task);
        if(normal.length)await tx.packingStationPending.createMany({data:normal});
        for(const {task,position} of rows.filter(r=>r.task)){
          const a=await tx.packingRework.updateMany({where:{shop,id:task.id,status:"queued",employeeId:null},data:{employeeId,status:"packing"}});
          const b=await tx.packingStationPending.updateMany({where:{shop,id:task.pendingId,employeeId:"__admin_rework__",state:"rework",message:"ADMIN_REWORK"},data:{employeeId,position}});
          if(!a.count||!b.count)throw new Error("Rework already assigned. Refresh.");
        }
        await tx.packingAudit.create({data:audit(null,"assign",{orders:rows.map(r=>r.orderName),pickupDate,choices:rows.filter(r=>r.voucherChoice).map(r=>({order:r.orderName,...r.voucherChoice}))})});
      },{isolationLevel:"Serializable"});
    }catch(e){if(["P2002","P2034"].includes(e.code))throw new Error("One or more orders were just assigned to another employee. Refresh and select again.");throw e;}
    return {assigned:true};
  }
  if(intent==="skip"){
    const pending=await first();
    if(!pending||pending.orderId!==String(f.get("orderId"))||pending.state!=="queued")throw new Error("This order cannot be skipped now.");
    await db.$transaction(async tx=>{const removed=await tx.packingStationPending.deleteMany({where:{id:pending.id,shop,employeeId,state:"queued"}});if(!removed.count)throw new Error("Order changed. Reload.");await tx.packingAudit.create({data:audit(pending,"skip",metrics(f))});});
    return {skipped:true};
  }
  if(intent==="releaseBatch"){
    const expected=String(f.get("expectedBatchId")||"");
    const result=await db.$transaction(async tx=>{
      const current=await tx.packingStationPending.findFirst({where:{shop,employeeId},orderBy:[{position:"asc"},{createdAt:"asc"}]});
      if(!current)return {released:true,releasedCount:0};
      if(expected&&current.id!==expected)throw new Error("Your assigned batch changed. Refresh and confirm release again.");
      if(!["queued","rework"].includes(current.state))throw new Error("Resolve the current shipping label before releasing the batch.");
      const blocked=await tx.packingStationPending.count({where:{shop,employeeId,state:{notIn:["queued","rework"]}}});
      if(blocked)throw new Error("Resolve pending shipments before releasing orders.");
      const tasks=await tx.packingRework.updateMany({where:{shop,employeeId,status:"packing"},data:{employeeId:null,status:"queued"}});
      const reset=await tx.packingStationPending.updateMany({where:{shop,employeeId,state:"rework",message:"ADMIN_REWORK"},data:{employeeId:"__admin_rework__",position:0}});
      if(tasks.count!==reset.count)throw new Error("Rework changed. Refresh.");
      const removed=await tx.packingStationPending.deleteMany({where:{shop,employeeId,state:"queued"}});
      removed.count+=reset.count;
      await tx.packingAudit.create({data:audit(null,"release_batch",{count:removed.count})});
      return {released:true,releasedCount:removed.count};
    },{isolationLevel:"Serializable"});
    console.info("PACKING_RELEASE_BATCH",{shop,employeeId,releasedCount:result.releasedCount});
    return result;
  }
  async function checkPickup(pending){
    const id=pending.orderId;
    const check=await db.packingAudit.findFirst({where:{shop,sessionId:pending.id,orderId:id,action:"product_check"}});
    let last;
    const ready=await confirmPickup(async()=>{
      const {data}=await adminGraphql(admin,pickupStatusQuery,{id});
      const order=data?.order;
      if(order?.id!==id)return null;
      last=order;
      return order;
    },undefined,acceptedPickupReview(pending,check));
    if(!ready)console.warn("PACKING_PICKUP_UNCONFIRMED",JSON.stringify({
      status:last?.displayFulfillmentStatus,
      groups:last?.fulfillmentOrders?.nodes?.map(g=>[g.status,g.deliveryMethod?.methodType,g.supportedActions?.map(a=>a.action)])
    }));
    return ready;
  }
  async function finishPickup(pending){
    await db.$transaction(async tx=>{
      const saved=await tx.packingAudit.findFirst({where:{shop,sessionId:pending.id,action:"product_check"}});
      const deleted=await tx.packingStationPending.deleteMany({where:{shop,id:pending.id,employeeId,carrier:PICKUP,state:{in:["issuing","review"]}}});
      if(!deleted.count)throw new Error("Pickup session changed. Refresh.");
      await tx.packingAudit.create({data:audit(pending,"completed",{...metrics(f),giftNames:saved?.details?.giftNames||[],pickup:true,assignedAt:pending.createdAt.toISOString()})});
    });
    return {completed:true,orderName:pending.orderName,pickupReady:true,orderId:pending.orderId};
  }
  if(intent==="complete"){
    const id=String(f.get("orderId")||"");
    const carrier=String(f.get("carrier")||"");
    const pending=await first();
    if(!pending||pending.orderId!==id||pending.state!=="queued")throw new Error("Only the first assigned order can be completed.");
    const alreadyPacked=acceptsPackedParcel(f,pending,defer);
    const early=defer&&f.get("early")==="yes";
    if(early&&(pending.id!==f.get("sessionId")||alreadyPacked||pending.voucherChoice||pending.carrier===PICKUP||!/^#?WB-[1-9]\d{0,14}$/.test(pending.orderName)))throw Error("Invalid early shipment.");
    if(!early&&!alreadyPacked&&defer&&f.get("flyer")!=="yes")throw new Error(pending.carrier===PICKUP?"Scent the bag and add the MINE flyer first.":"Scent the package and add the MINE flyer first.");
    if(pending.carrier===PICKUP){
      if(defer&&String(f.get("pickupBarcode")||"").trim()!==pickupCode(id))throw new Error("Scan the correct pickup label first.");
      if(carrier!==PICKUP)throw new Error("Pickup orders cannot receive a courier voucher.");
      const order=await packingOrder(admin,id,{allowPickup:true});
      const groups=readyPickupGroups(order);
      if(order.acs?.value||await shipmentFor(shop,order))throw new Error("A courier request already exists. Review in Shopify.");
      const lines=await packingLines(admin,order,{pickup:true});
      let checks;try{checks=JSON.parse(String(f.get("checks")||"[]"));}catch{throw new Error("Invalid product checks.");}
      const checked=verifyPackingChecks(lines,checks);
      if(String(order.note||"").trim()!==String(f.get("note")||"").trim())throw new Error("Order notes changed or were not confirmed. Reload.");
      if(Number(f.get("samples")||0)!==giftSampleCount(lines)||f.get("wishes")!=="yes")throw new Error("Confirm samples and wishes card before marking ready.");
      const receipt=await db.$transaction(async tx=>{
        const claimed=await tx.packingStationPending.updateMany({where:{shop,id:pending.id,employeeId,state:"queued",carrier:PICKUP},data:{state:"issuing",pickupDate:null}});
        if(!claimed.count)throw new Error("Pickup already being processed.");
        return tx.packingAudit.create({data:audit(pending,"product_check",{manual:checked.manual,units:checked.units,scanned:checked.scanned,notesConfirmed:true,giftNames:selectedGifts(f,giftSampleCount(lines),true),samples:giftSampleCount(lines),wishesConfirmed:true,pickup:true})});
      });
      try{
        // Shopify sends the native Ready for Pickup notification. Never create a fulfillment or voucher here.
        const {data}=await adminGraphql(admin,`mutation($input:FulfillmentOrderLineItemsPreparedForPickupInput!){fulfillmentOrderLineItemsPreparedForPickup(input:$input){userErrors{field message}}}`,{input:{lineItemsByFulfillmentOrder:groups}});
        assertPickupAccepted(data);
        // Persist successful preparation before local completion. No second Shopify mutation.
        await db.packingAudit.update({where:{id:receipt.id},data:{details:{...receipt.details,pickupAccepted:true}}});
        return await finishPickup(pending);
      }catch(e){await db.packingStationPending.updateMany({where:{shop,id:pending.id,state:"issuing"},data:{state:"review",message:String(e.message).slice(0,1000)}});return {error:e.message};}
    }
    const pieces=Number(f.get("pieces")),weight=Number(f.get("weight"));
    const mode=String(f.get("cod")||"");
    if(!/^gid:\/\/shopify\/Order\/\d+$/.test(id)||!["ACS","Geniki"].includes(carrier)||!Number.isInteger(pieces)||pieces<1||pieces>5||!Number.isFinite(weight)||weight<=0||!["auto","yes","no"].includes(mode))throw new Error("Review shipment settings.");
    if(mode==="yes"&&!String(f.get("amount")||"").trim())throw new Error("Enter COD amount.");
    const pickupDate=pending.voucherChoice?.mode==="reuse"?(pending.voucherChoice.pickupDate||packingToday()):batchPickupDate(new URLSearchParams({"batchPickupDate":String(f.get("pickupDate")||"")}),id,packingToday());
    const codAmount=mode==="yes"?parseCodAmountOverride(f.get("amount")):null;
    const order=await packingOrder(admin,id);
    if(early&&(order.name!==pending.orderName||order.test||isCourierTestShop(shop)))throw Error("Verify the live order before shipment.");
    const existing=await shipmentFor(shop,order);
    const choice=pending.voucherChoice;
    if(choice){
      if(!defer||!matchesChoice(choice,priorLabel(order,existing))||choice.mode==="reuse"&&carrier!==choice.carrier)throw new Error("Voucher changed. Skip and reassign this order.");
    }else if(order.displayFulfillmentStatus==="FULFILLED"||existing||order.acs?.value)throw new Error("This order already has a shipment or pending request. Review it in Daily Labels.");
    if(carrier==="ACS"&&(order.displayFulfillmentStatus!=="UNFULFILLED"||currentGroups(order.fulfillmentOrders).filter(g=>g.lineItems.nodes.some(i=>i.remainingQuantity>0)).length!==1))throw new Error("ACS split or partial fulfillment requires review in Daily Labels.");
    const lines=await packingLines(admin,order);
    let checks;
    try{checks=f.has("checks")?JSON.parse(String(f.get("checks"))):f.getAll("scan").map(code=>({type:"scan",code:String(code)}));}catch{throw new Error("Invalid product checks.");}
    if(alreadyPacked&&(checks.length!==0||!lines.length||f.get("packedContents")!==packedContents(lines)))
      throw new Error("Order contents changed. Reload before printing.");
    const checked=alreadyPacked?{manual:[],units:0,scanned:0}:verifyPackingChecks(lines,checks);
    if(String(order.note||"").trim()!==String(f.get("note")||"").trim())throw new Error("Order notes changed or were not confirmed. Reload and read them.");
    if(!early&&!alreadyPacked&&Number(f.get("samples")||0)!==giftSampleCount(lines))throw new Error("Confirm the required complimentary samples.");
    if(!early&&!alreadyPacked&&f.get("wishes")!=="yes")throw new Error("Confirm that the handwritten wishes card has been written and added to the parcel.");
    pending.carrier=carrier;pending.pickupDate=pickupDate;
    await db.$transaction(async tx=>{
      const lock=await tx.packingHandoverLock.findFirst({where:{shop,carrier,date:carrier==="ACS"?pickupDate:packingToday(),state:{in:["issuing","review"]}}});
      if(lock)throw new Error("Daily handover in progress or awaiting review. Finish it before issuing more vouchers.");
      const claimed=await tx.packingStationPending.updateMany({where:{shop,id:pending.id,employeeId,state:"queued"},data:{state:"issuing",carrier,pickupDate}});
      if(!claimed.count)throw new Error("Order already being processed. Reload.");
      // Replace the previous attempt only if a failed request was explicitly released and a new session created.
      await tx.packingAudit.create({data:audit(pending,"product_check",{manual:checked.manual,units:checked.units,scanned:checked.scanned,early,
        ...(early?{packingItems:lines.map(({title,variantTitle,quantity,image})=>({title,variantTitle:variantTitle||"",quantity,image:image||null}))}:{}),
        giftNames:early||alreadyPacked?[]:selectedGifts(f,giftSampleCount(lines),true),alreadyPacked,notesConfirmed:!early&&!alreadyPacked,samples:alreadyPacked?0:giftSampleCount(lines),wishesConfirmed:!early&&!alreadyPacked,pieces})});
    },{isolationLevel:"Serializable"});
    try{
      const row=await issue(admin,shop,id,carrier,weight,{employeeName:employee.name,pieces,pickupDate,codOverride:mode==="yes"?true:mode==="no"?false:null,codAmount,packingSessionId:pending.id,defer,voucherChoice:choice});
      const warnings=[];
      try{await orderTag(admin,id,carrier.toUpperCase()+"_LABEL_ERROR",false);}catch(e){warnings.push(e.message);}
      if(row.preparedBy)try{await orderTag(admin,id,row.preparedBy,true);}catch(e){warnings.push(e.message);}
      return {...await readyToPrint(admin,shop,pending),warnings};
    }catch(e){
      await db.packingStationPending.updateMany({where:{shop,id:pending.id,state:"issuing"},data:{state:"review",message:String(e.message).slice(0,1000)}});
      try{await orderTag(admin,id,carrier.toUpperCase()+"_LABEL_ERROR",true);}catch{/* original error remains visible */}
      return {error:e.message};
    }
  }
  const pending=await first();
  if(!pending||pending.id!==String(f.get("sessionId")||""))throw new Error("Packing session changed. Reload.");
  if(pending.carrier===PICKUP){
    if(intent!=="recover"||!["issuing","review"].includes(pending.state))throw new Error("Review pickup in Shopify. No courier operation is allowed.");
    if(!await checkPickup(pending))throw new Error("Shopify has not confirmed pickup readiness. Check the order in Shopify; this button does not resend a notification.");
    return finishPickup(pending);
  }
  if(intent==="recover"){
    if(pending.state==="issuing"&&Date.now()-pending.updatedAt.getTime()<120000)throw new Error("Voucher request is still in progress. Do not retry it.");
    if(!["issuing","review"].includes(pending.state))throw new Error("Use Reprint shipping label.");
    return readyToPrint(admin,shop,pending);
  }
  if(intent==="release"){
    if(pending.state!=="review"&&!(pending.state==="issuing"&&Date.now()-pending.updatedAt.getTime()>120000))throw new Error("The active label must be verified.");
    const order=await packingOrder(admin,pending.orderId);
    const currentRow=await shipmentFor(shop,order);
    const unchanged=pending.voucherChoice&&matchesChoice(pending.voucherChoice,priorLabel(order,currentRow));
    if(!unchanged&&(order.acs?.value||currentRow||order.displayFulfillmentStatus==="FULFILLED"))throw new Error("A shipment or unresolved courier request exists. Review it before releasing this order.");
    await db.$transaction(async tx=>{const released=await tx.packingStationPending.deleteMany({where:{shop,id:pending.id,updatedAt:pending.updatedAt}});if(!released.count)throw new Error("Packing session changed. Reload.");await tx.packingAudit.create({data:audit(pending,"release")});});
    return {released:true};
  }
  if(pending.state!=="label")throw new Error("Resolve the current shipment first.");
  if(intent==="reprint"){
    const {row,labels}=await confirmedShipment(admin,shop,pending);
    if(JSON.stringify(labels)!==JSON.stringify(pending.labels))throw new Error("Voucher changed. Review before printing.");
    const check=await db.packingAudit.findFirst({where:{shop,sessionId:pending.id,action:"product_check"}});
    if(check?.details?.early&&!check.details.packed){
      const names=packedGifts(f,check.details.samples);
      if(f.get("flyer")!=="yes"||f.get("wishes")!=="yes"||String((await packingOrderSummary(admin,pending.orderId))?.note||"").trim()!==f.get("note"))throw Error("Confirm packing checks before printing.");
      await db.packingAudit.update({where:{id:check.id},data:{details:{...check.details,packed:true,samples:names.length,giftNames:names,notesConfirmed:true,wishesConfirmed:true}}});
    }
    const prepared=!!check?.details?.early&&f.get("combined")==="yes"&&f.get("prepared")==="yes";
    const pdf=prepared?null:await labelPdf(row);
    await db.packingAudit.create({data:audit(pending,"reprint",{voucher:row.voucher})});
    return {prepared,labels,earlyPrint:!!check?.details?.early,withQR:!!check?.details?.early&&f.get("combined")==="yes",printSession:pending.id,pdf,documentName:"Shipping label"};
  }
  if(intent==="label"){
    const check=await db.packingAudit.findFirst({where:{shop,sessionId:pending.id,action:"product_check"}});
    const requirements=check?.details;
    if(requirements?.early && (!requirements.packed||f.get("wishes")!=="yes"||f.get("samples")!==String(requirements.samples)))
      throw new Error("Finish the packing checklist first.");
    const {row,labels}=await confirmedShipment(admin,shop,pending);
    if(JSON.stringify(labels)!==JSON.stringify(pending.labels))throw new Error("Voucher changed. Review before scanning.");
    if(requirements?.early && String((await packingOrderSummary(admin,pending.orderId))?.note||"").trim()!==f.get("note"))
      throw new Error("Review the current order notes before scanning.");
    const result=scanLabel(labels,pending.verified,String(f.get("barcode")||""));
    if(result.error)return {error:result.error};
    const where={shop,id:pending.id,state:"label",updatedAt:pending.updatedAt};
    if(result.complete){
      if([WAIT,"Submitting fulfillment"].includes(row.status)){
        await finishShipment(admin,row,await packingOrder(admin,pending.orderId),labels);
        const confirmed=await confirmedShipment(admin,shop,pending,true);
        if(confirmed.row.id!==row.id)throw new Error("Shipment changed. Review before continuing.");
      }
      await db.$transaction(async tx=>{
        const deleted=await tx.packingStationPending.deleteMany({where});
        if(!deleted.count)throw new Error("Packing session changed. Reload.");
        await tx.packingAudit.create({data:audit(pending,"completed",{...metrics(f),alreadyPacked:!!requirements?.alreadyPacked,notesConfirmed:!requirements?.alreadyPacked,wishesConfirmed:!requirements?.alreadyPacked,samples:requirements?.giftNames?.length||requirements?.samples,giftNames:requirements?.giftNames||[],shipmentId:row.id,voucher:row.voucher,labels,pieces:row.pieces||labels.length,assignedAt:pending.createdAt.toISOString()})});
      });
      return {completed:true,carrier:pending.carrier,orderName:pending.orderName,orderId:pending.orderId};
    }
    const updated=await db.packingStationPending.updateMany({where,data:{verified:result.verified}});
    if(!updated.count)throw new Error("Packing session changed. Reload.");
    return {verified:true};
  }
  throw new Error("Unknown packing action.");
}
