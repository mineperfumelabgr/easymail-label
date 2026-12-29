// Only repeat the read. The preparation mutation can notify the customer.
export async function confirmPickup(read, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))){
  for(const ms of [0,1000,2000,3000,4000]){
    if(ms)await wait(ms);
    let order;
    try{order=await read()}catch(error){if(ms===4000)throw error;continue}
    if(!order||order.cancelledAt)return false;
    if(["READY_FOR_PICKUP","FULFILLED"].includes(order.displayFulfillmentStatus))return true;
  }
  return false;
}
