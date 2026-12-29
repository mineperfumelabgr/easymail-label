import {cancellationInfo} from "./rework-cancel.server";
import db from "../db.server";
import { packingOrder, packingLines, packingAction, packingToday, packingQueue, packingOrderSummary } from "../services/packing-station.server";
import { rulesFor } from "../services/courier-workspace.server";
import { withOrderContacts } from "../services/shopify-order-details.server";
import { isPosOrder, isStorePickup, matchesFulfillmentScope } from "../services/order-display";
import { orderCod } from "../services/order-cod";
import {PICKUP,packingDelivery,readyPickupGroups,orderThumbnails} from "./packing-station";

export async function loadPackingPage(request,admin,shop,lockedEmployeeId=null) {
  const p=new URL(request.url).searchParams;
  const country=p.get("country")||"", carrier=p.get("carrier")||"";
  const employeeId=lockedEmployeeId||p.get("employee")||"";
  // Filter in Shopify BEFORE pagination, not just the current set of 25 orders.
  const baseSearch="-source_name:pos -status:cancelled (fulfillment_status:unfulfilled OR fulfillment_status:partial OR fulfillment_status:unshipped)";
  const search=baseSearch+(carrier===PICKUP?" delivery_method:pick-up":["Shipping","ACS","Geniki"].includes(carrier)?" -delivery_method:pick-up":"");

  const [rules,employees,queue,reservations]=await Promise.all([
    rulesFor(shop),
    db.employee.findMany({where:{shop,...(lockedEmployeeId?{id:lockedEmployeeId}:{})},select:{id:true,name:true},orderBy:{name:"asc"}}),
    withOrderContacts(admin,fields=>`query($after:String,$search:String!){orders(first:25,after:$after,sortKey:CREATED_AT,query:$search){pageInfo{hasNextPage endCursor} nodes{id name note sourceName cancelledAt test displayFulfillmentStatus displayFinancialStatus shippingLine{deliveryCategory} tags paymentGatewayNames totalOutstandingSet{shopMoney{amount currencyCode}} lineItems(first:4){pageInfo{hasNextPage} nodes{title variantTitle quantity image{url(transform:{maxWidth:100,maxHeight:100})}}} fulfillmentOrders(first:10){pageInfo{hasNextPage} nodes{status deliveryMethod{methodType}}} ${fields}}}}`,{after:p.get("after"),search}),
    packingQueue(admin,shop,employeeId)
  ]);
  const reserved=new Set(reservations.assigned.map(r=>r.orderId));
  const orders=queue.data.orders.nodes.filter(o=>!reserved.has(o.id)&&!isPosOrder(o)&&matchesFulfillmentScope(o,"unfulfilled"))
    .flatMap(o=>{
      const delivery=packingDelivery(o);
      const pickup=delivery===PICKUP;
      if(!delivery||(!pickup&&(isStorePickup(o)||!o.shippingAddress||!rules[o.shippingAddress.countryCodeV2])))return [];
      if(pickup&&(!["UNFULFILLED","OPEN"].includes(o.displayFulfillmentStatus)||o.fulfillmentOrders.nodes.some(g=>!["CANCELLED","CLOSED","OPEN"].includes(g.status))))return [];
      return [{id:o.id,name:o.name,country:pickup?"GR":o.shippingAddress.countryCodeV2,recipient:pickup?(o.customer?.displayName||o.shippingAddress?.name||""):(o.shippingAddress?.name||o.customer?.displayName||""),carrier:pickup?PICKUP:rules[o.shippingAddress.countryCodeV2],pickup,cod:pickup?{enabled:false,amount:0}:orderCod(o),financialStatus:o.displayFinancialStatus,test:o.test,note:o.note||"",tags:o.tags||[],preview:orderThumbnails(o)}];
    }).filter(o=>(!country||o.country===country)&&(!carrier||(carrier==="Shipping"?!o.pickup:o.carrier===carrier)));
  const current=reservations.own[0]||null;
  const tasks=lockedEmployeeId?await db.packingRework.findMany({where:{shop,status:{in:["queued","packing","label","cancelling"]},OR:[{employeeId:null},{employeeId:lockedEmployeeId}]},orderBy:{createdAt:"asc"}}):[];
  if(tasks.length){
    const shipments=await db.courierShipment.findMany({where:{shop,id:{in:tasks.map(t=>t.shipmentId)}},select:{id:true,recipientName:true,country:true,codAmount:true,voucher:true,carrier:true,status:true,orderId:true,sourceOrderId:true,preparedBy:true,pickupDate:true}});
    const byId=new Map(shipments.map(s=>[s.id,s]));
    for(const t of tasks)t.cancelInfo=cancellationInfo(t,byId.get(t.shipmentId));
    if(!current&&!p.get("after")&&carrier!=="Pickup")orders.unshift(...tasks.filter(t=>!t.employeeId&&["queued","cancelling"].includes(t.status)&&(!carrier||carrier==="Shipping"||carrier===t.carrier)&&(!country||country===byId.get(t.shipmentId)?.country)).map(t=>{
      const s=byId.get(t.shipmentId);
      return {id:t.orderId,...t.cancelInfo,name:t.orderName,country:s?.country||"",recipient:s?.recipientName||"",carrier:t.carrier,note:t.note,cod:{enabled:Number(s?.codAmount)>0},preview:orderThumbnails({lineItems:{nodes:t.items.map(i=>({...i,image:{url:i.image}}))}})};
    }));
  }
  const task=tasks.find(t=>t.pendingId===current?.id);
  if(current?.message==="ADMIN_REWORK"&&!task)throw new Error("Refresh packing queue.");
  const pending=current&&!["queued","rework"].includes(current.state)?current:null;
  const today=packingToday();
  let selected=null,lines=[],warning="";
  if(current){
    selected={voucherChoice:current.voucherChoice,id:current.orderId,name:current.orderName,carrier:current.carrier,pickup:current.carrier===PICKUP,pickupDate:current.pickupDate||today,country:"",recipient:"",customerName:"",cod:{enabled:false,amount:0},note:"",tags:[]};
    if(task){
      Object.assign(selected,task.cancelInfo,{rework:task.id,workflow:task.workflow,voucher:task.voucher});
      if(pending)Object.assign(pending,{rework:task.id,labels:task.labels,verified:task.verified});
    }
    try{
      const summary=await packingOrderSummary(admin,current.orderId);
      if(!summary||(!selected.pickup&&!summary.shippingAddress))throw new Error("Order or shipping address no longer available.");
      Object.assign(selected,{country:selected.pickup?"GR":summary.shippingAddress.countryCodeV2,recipient:summary.shippingAddress?.name||summary.customer?.displayName||"",customerName:summary.customer?.displayName||summary.shippingAddress?.name||"",cod:selected.pickup?{enabled:false,amount:0}:orderCod(summary),financialStatus:summary.displayFinancialStatus,test:summary.test,note:summary.note||"",tags:summary.tags||[]});
      if(task){
        selected.note=task.note||"";lines=task.items;
      }else if(!pending){
        const order=await packingOrder(admin,current.orderId,{allowPickup:selected.pickup});
        if(selected.pickup)readyPickupGroups(order);
        selected.note=order.note||"";selected.tags=order.tags||[];
        lines=await packingLines(admin,order,{guides:true,pickup:selected.pickup});
      }else if(!selected.pickup){
        const shipment=await db.courierShipment.findFirst({where:{shop,OR:[{orderId:current.orderId},{sourceOrderId:current.orderId}],carrier:current.carrier,status:{notIn:["Cancelled","Superseded"]}},orderBy:{createdAt:"desc"},select:{codAmount:true,voucher:true}});
        if(shipment?.voucher&&shipment.codAmount!=null)selected.cod={...selected.cod,enabled:Number(shipment.codAmount)>0,amount:Number(shipment.codAmount)};
      }
    }catch(e){warning=e.message;}
  }
  if(pending&&!task&&!selected.pickup){
    const audit=await db.packingAudit.findFirst({where:{shop,sessionId:pending.id,action:"product_check"},orderBy:{createdAt:"desc"}});
    if(audit?.details?.early){
      pending.packingItems=audit.details.packingItems||[];
      if(pending.state==="label")pending.finishSamples=audit.details.samples;
      pending.packed=!!audit.details.packed;
      pending.reviewProgress=audit.details.reviewProgress;
    }
  }
  return {reviews:lockedEmployeeId?reservations.reviews:[],orders,selected,lines,warning,employees,country,carrier,today,pending,own:reservations.own,assigned:(lockedEmployeeId?reservations.own:reservations.assigned).map(r=>({orderId:r.orderId,orderName:r.orderName,employeeId:r.employeeId,state:r.state})),employee:reservations.employee,next:queue.data.orders.pageInfo.hasNextPage?queue.data.orders.pageInfo.endCursor:null,after:p.get("after")};
}
