// Only repeat the read. The preparation mutation can notify the customer.
export async function confirmPickup(read, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)), accepted=false){
  for(const ms of [0,1000,2000,3000,4000]){
    if(ms)await wait(ms);
    let order;
    try{order=await read()}catch(error){if(ms===4000)throw error;continue}
    if(!order||order.cancelledAt)return false;
    if(pickupGroupsReady(order,accepted)||["READY_FOR_PICKUP","FULFILLED"].includes(order.displayFulfillmentStatus))return true;
  }
  return false;
}

// Never infer readiness from IN_PROGRESS alone or from just one pickup group.
export function pickupGroupsReady(order,accepted=false){
  const groups=order?.fulfillmentOrders;
  if(order?.cancelledAt||groups?.pageInfo?.hasNextPage!==false||!Array.isArray(groups.nodes))return false;
  const active=groups.nodes.filter(g=>g.status!=="CANCELLED");
  return active.length>0&&active.every(g=>g.deliveryMethod?.methodType==="PICK_UP"&&
    g.status==="IN_PROGRESS"&&(accepted||g.supportedActions?.some(a=>a.action==="MARK_AS_PICKED_UP")));
}

export const pickupStatusQuery=`query PackingPickupStatus($id:ID!){
  order(id:$id){
    id cancelledAt displayFulfillmentStatus
    fulfillmentOrders(first:10){
      pageInfo{hasNextPage}
      nodes{status deliveryMethod{methodType} supportedActions{action}}
    }
  }
}`;

// Older builds emitted this specific review message only after an empty userErrors array.
export function acceptedPickupReview(pending,check){
  return pending.state==="review"&&check?.details?.pickup===true&&
    check.sessionId===pending.id&&check.orderId===pending.orderId&&
    (check.details.pickupAccepted===true||pending.message==="Shopify has not yet confirmed Ready for pickup.");
}

export function assertPickupAccepted(data){
  const errors=data?.fulfillmentOrderLineItemsPreparedForPickup?.userErrors;
  if(!Array.isArray(errors))throw Error("Pickup response uncertain.");
  if(errors.length)throw Error("Shopify: "+errors.map(e=>e.message).join(" · "));
}
