// Use a separate queue owner like the admin rework queue. Keep the unique shop/order
// reservation, original session, timestamps of checks, labels and verification state.
export const reviewOwner=id=>"__packing_review__:"+id;

export function canPark(row,now=Date.now()){
  return !!row&&row.message!=="ADMIN_REWORK"&&(
    row.state==="review"||row.state==="label"||
    (row.state==="issuing"&&now-new Date(row.updatedAt).getTime()>=120000));
}

export async function moveReview(tx,shop,employeeId,sessionId,resume,progress){
  const queue=tx.packingStationPending;
  const active=await queue.findFirst({where:{shop,employeeId},orderBy:[{position:"asc"},{createdAt:"asc"}]});
  const owner=reviewOwner(employeeId);
  if(resume&&active)throw Error("Finish the current queue before resuming.");
  const row=resume?await queue.findFirst({where:{shop,employeeId:owner,id:sessionId}}):active;
  if(!row||row.id!==sessionId||(!resume&&!canPark(row))||row.message==="ADMIN_REWORK")
    throw Error("Packing session changed. Refresh.");
  if(!resume){
    const saved=await tx.packingAudit.findFirst({where:{shop,sessionId,orderId:row.orderId,action:"product_check"}});
    if(saved?.details?.early){
      const giftNames=Array.isArray(progress.giftNames)?progress.giftNames:[];
      const confirmed=progress.samples===saved.details.samples&&giftNames.length>=saved.details.samples;
      const snapshot={
        wishes:!!progress.wishes,flyer:!!progress.flyer,
        note:typeof progress.note==="string"?progress.note:"",
        ...(confirmed?{samples:progress.samples,giftNames}:{}),
        qr:saved.details.packed&&["sent","continue","error"].includes(progress.qr)?progress.qr:null
      };
      await tx.packingAudit.update({where:{id:saved.id},data:{details:{...saved.details,reviewProgress:snapshot}}});
    }
  }
  const moved=await queue.updateMany({
    where:{shop,id:sessionId,employeeId:resume?owner:employeeId,state:row.state,updatedAt:row.updatedAt},
    data:{employeeId:resume?employeeId:owner,position:0,updatedAt:row.updatedAt}
  });
  if(moved.count!==1)throw Error("Packing session changed. Refresh.");
  return resume?{resumed:true}:{parked:true};
}
