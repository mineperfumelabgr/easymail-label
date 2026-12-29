// Only repeat the read. The preparation mutation can notify the customer.
export async function confirmPickup(read, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  for(const ms of [0,1000,2000,3000,4000]){
    if(ms)await wait(ms);
    let order;
    try{order=await read()}catch(error){if(ms===4000)throw error;continue}
    if(!order||order.cancelledAt)return false;
    if(pickupGroupsReady(order)||["READY_FOR_PICKUP","FULFILLED"].includes(order.displayFulfillmentStatus))return true;
  }
  return false;
}

// Never infer readiness from IN_PROGRESS alone or from just one pickup group.
export function pickupGroupsReady(order){
  const groups=order?.fulfillmentOrders;
  if(order?.cancelledAt||groups?.pageInfo?.hasNextPage!==false||!Array.isArray(groups.nodes))return false;
  const active=groups.nodes.filter(g=>g.status!=="CANCELLED");
  return active.length>0&&active.every(g=>g.deliveryMethod?.methodType==="PICK_UP"&&
    g.status==="IN_PROGRESS"&&g.supportedActions?.some(a=>a.action==="MARK_AS_PICKED_UP"));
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
