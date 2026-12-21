import {currentGroups} from "./packing-station";
import db from "../db.server";
import {adminGraphql,buildAcsTrackingPayload} from "./acs-create-label.server";

export const WAIT="Packing verification pending";
const SENDING="Submitting fulfillment";
const CANCELLING="Packing cancellation pending";

function planKey(plan){
  return JSON.stringify(plan.flatMap(g=>g.fulfillmentOrderLineItems.map(i=>[g.fulfillmentOrderId,i.id,i.quantity])).sort());
}

export async function finishShipment(admin,row,order,labels){
  const where={id:row.id,shop:row.shop,voucher:row.voucher};
  const match=order.fulfillments.find(f=>f.status!=="CANCELLED"&&labels.every(n=>f.trackingInfo.some(t=>t.number===n)));
  if(match&&order.displayFulfillmentStatus==="FULFILLED"){
    if(row.status===SENDING||row.status===WAIT){
      const saved=await db.courierShipment.updateMany({where:{...where,status:row.status},data:{fulfillmentId:match.id,status:"Ready for pickup"}});
      if(!saved.count)throw new Error("Shipment changed. Reload.");
    }
    return;
  }
  if(row.status!==WAIT||row.fulfillmentId)throw new Error("Check fulfillment in Shopify before retrying. Do not issue another voucher.");
  const groups=order.fulfillmentOrders;
  const current=currentGroups(groups);
  const plan=current.map(g=>({fulfillmentOrderId:g.id,fulfillmentOrderLineItems:g.lineItems.nodes.filter(i=>i.remainingQuantity>0).map(i=>({id:i.id,quantity:i.remainingQuantity}))}));
  if(groups.pageInfo.hasNextPage||current.some((g,i)=>g.lineItems.pageInfo.hasNextPage||(plan[i].fulfillmentOrderLineItems.length&&!["OPEN","IN_PROGRESS"].includes(g.status)))||
    !row.fulfillmentPlan?.length||planKey(plan)!==planKey(row.fulfillmentPlan)||
    (row.carrier==="ACS"&&order.acs?.value!==row.voucher))throw new Error("Order or voucher changed. Review in Shopify.");
  const claim=await db.courierShipment.updateMany({where:{...where,status:WAIT,fulfillmentId:null},data:{status:SENDING}});
  if(!claim.count)throw new Error("Shipment changed or already processing. Reload.");
  const trackingInfo=row.carrier==="ACS"?buildAcsTrackingPayload(labels):{company:"Geniki Tachydromiki",numbers:labels,urls:labels.map(n=>"https://www.taxydromiki.com/en/track/"+encodeURIComponent(n))};
  // Unknown transport outcomes remain claimed until Shopify confirms tracking.
  const result=await adminGraphql(admin,'mutation($input:FulfillmentInput!){fulfillmentCreate(fulfillment:$input){fulfillment{id} userErrors{message}}}',{input:{notifyCustomer:row.environment==="live",lineItemsByFulfillmentOrder:row.fulfillmentPlan,trackingInfo}});
  const response=result.data.fulfillmentCreate;
  if(!response.fulfillment){
    if(response.userErrors?.length)await db.courierShipment.updateMany({where:{...where,status:SENDING},data:{status:WAIT}});
    throw new Error(response.userErrors?.map(e=>e.message).join(", ")||"Verify fulfillment in Shopify.");
  }
  await db.courierShipment.updateMany({where:{...where,status:SENDING},data:{status:"Ready for pickup",fulfillmentId:response.fulfillment.id}});
}

export async function cancelPackingShipment(row,cancel){
  if([SENDING,CANCELLING].includes(row.status))throw new Error("Shipment processing. Check Shopify and courier before retrying.");
  if(row.status!==WAIT)return false;
  const where={shop:row.shop,id:row.id,voucher:row.voucher,fulfillmentId:null};
  const pending=await db.packingStationPending.findUnique({where:{shop_orderId:{shop:row.shop,orderId:row.orderId}}});
  if(!pending||!["review","label"].includes(pending.state))throw new Error("Wait for label generation to finish.");
  const claim=await db.courierShipment.updateMany({where:{...where,status:WAIT},data:{status:CANCELLING}});
  if(!claim.count)throw new Error("Shipment changed. Reload.");
  const message=await cancel();
  await db.$transaction(async tx=>{
    const saved=await tx.courierShipment.updateMany({where:{...where,status:CANCELLING},data:{status:"Cancelled"}});
    if(!saved.count)throw new Error("Review cancellation manually.");
    await tx.packingStationPending.deleteMany({where:{id:pending.id,shop:row.shop,orderId:row.orderId}});
  });
  return message||"Voucher cancelled";
}
