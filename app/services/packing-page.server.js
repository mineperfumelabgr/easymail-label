import db from "../db.server";
import { packingOrder, packingLines, packingAction, packingToday, packingQueue, packingOrderSummary } from "../services/packing-station.server";
import { rulesFor } from "../services/courier-workspace.server";
import { withOrderContacts } from "../services/shopify-order-details.server";
import { isPosOrder, isStorePickup, matchesFulfillmentScope } from "../services/order-display";
import { orderCod } from "../services/order-cod";

export async function loadPackingPage(request,admin,shop,lockedEmployeeId=null) {
  const p=new URL(request.url).searchParams;
  const country=p.get("country")||"", carrier=p.get("carrier")||"";
  const employeeId=lockedEmployeeId||p.get("employee")||"";
  const [rules,employees,queue,reservations]=await Promise.all([
    rulesFor(shop),
    db.employee.findMany({where:{shop,...(lockedEmployeeId?{id:lockedEmployeeId}:{})},select:{id:true,name:true},orderBy:{name:"asc"}}),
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
  if(current){
    selected={id:current.orderId,name:current.orderName,carrier:current.carrier,pickupDate:current.pickupDate||today,country:"",recipient:"",customerName:"",cod:{enabled:false,amount:0},note:"",tags:[]};
    try{
      const summary=await packingOrderSummary(admin,current.orderId);
      if(!summary||!summary.shippingAddress)throw new Error("Order or shipping address no longer available.");
      Object.assign(selected,{country:summary.shippingAddress.countryCodeV2,recipient:summary.shippingAddress.name,customerName:summary.customer?.displayName||summary.shippingAddress.name||"",cod:orderCod(summary),financialStatus:summary.displayFinancialStatus,test:summary.test,note:summary.note||"",tags:summary.tags||[]});
      if(!pending){
        const order=await packingOrder(admin,current.orderId);
        selected.note=order.note||"";selected.tags=order.tags||[];
        lines=await packingLines(admin,order,{guides:true});
      }else{
        const shipment=await db.courierShipment.findFirst({where:{shop,OR:[{orderId:current.orderId},{sourceOrderId:current.orderId}],carrier:current.carrier,status:{notIn:["Cancelled","Superseded"]}},orderBy:{createdAt:"desc"},select:{codAmount:true,voucher:true}});
        if(shipment?.voucher&&shipment.codAmount!=null)selected.cod={...selected.cod,enabled:Number(shipment.codAmount)>0,amount:Number(shipment.codAmount)};
      }
    }catch(e){warning=e.message;}
  }
  return {orders,selected,lines,warning,employees,country,carrier,today,pending,own:reservations.own,assigned:(lockedEmployeeId?reservations.own:reservations.assigned).map(r=>({orderId:r.orderId,orderName:r.orderName,employeeId:r.employeeId,state:r.state})),employee:reservations.employee,next:queue.data.orders.pageInfo.hasNextPage?queue.data.orders.pageInfo.endCursor:null,after:p.get("after")};
}

