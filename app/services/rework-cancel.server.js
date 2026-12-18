import db from '../db.server';
import {courierOrder} from './admin-courier.server';
import {cancelAcsLabel} from './acs-cancellation.server';
import {genikiLive,genikiSandbox} from './geniki.server';

export function cancellationInfo(task,row){
  const review=task.workflow==='review'||task.status==='cancelling';
  const linked=row&&row.id===task.shipmentId&&row.carrier===task.carrier&&row.voucher===task.voucher;
  const additional=['choice','repack'].includes(task.workflow)&&row?.orderId?.startsWith('new:')&&row.sourceOrderId===task.orderId;
  const replacement=task.workflow==='replace'&&row?.orderId?.startsWith('replace:')&&row.sourceOrderId===task.orderId;
  const created=task.workflow==='create'&&row?.orderId===task.orderId&&row.preparedBy&&row.pickupDate;
  const issued=Boolean(linked&&(additional||replacement||created));
  const active=issued&&!/cancel|superseded|delivered|return to sender|returned|in transit/i.test(row.status);
  return {cancelStage:task.status,workflow:task.workflow,voucher:task.voucher,rework:task.id,issued,canVoid:active&&!review,
    review,waiting:task.status==='cancelling'&&Date.now()-Number(task.updatedAt)<120000};
}

export async function cancelRework(admin,{shop,employee},form){
  const id=String(form.get('reworkId')||''),mode=form.get('cancelMode');
  const task=await db.packingRework.findFirst({where:{shop,id,status:{in:['queued','packing','label','cancelling']}}});
  if(!task||task.status!==form.get('stage')||task.openOrderId!==task.orderId||task.voucher!==form.get('voucher')||
    form.get('confirmed')!=='yes'||!['task','voucher'].includes(mode))throw Error('Refresh and confirm the exact voucher.');
  const queued=!task.employeeId;
  if((queued?task.status!=='queued'&&task.status!=='cancelling':task.employeeId!==employee.id)||
    form.get('scope')!==(queued?'queue':'assigned'))throw Error('Rework assignment changed. Refresh.');
  const pendingOwner=queued?'__admin_rework__':employee.id;
  const pending={shop,id:task.pendingId,employeeId:pendingOwner,message:'ADMIN_REWORK',orderId:task.orderId};
  if(!await db.packingStationPending.findFirst({where:pending}))throw Error('Rework reservation changed.');
  if(!queued){
    const first=await db.packingStationPending.findFirst({where:{shop,employeeId:employee.id},orderBy:[{position:'asc'},{createdAt:'asc'}]});
    if(first?.id!==task.pendingId)throw Error('Complete the first assigned order first.');
  }
  const info=cancellationInfo(task);
  if(info.waiting)throw Error('Cancellation in progress.');
  const guard={shop,id,status:task.status,updatedAt:task.updatedAt,employeeId:task.employeeId};
  const audit=(action,details={})=>({shop,employeeId:employee.id,employeeName:employee.name,sessionId:task.pendingId,
    orderId:task.orderId,orderName:task.orderName,carrier:task.carrier,action,
    details:{reworkId:id,shipmentId:task.shipmentId,voucher:task.voucher,workflow:task.workflow,...details}});
  const close=async(tx,where,voided)=>{
    const changed=await tx.packingRework.updateMany({where,data:{status:'cancelled',openOrderId:null,printError:false}});
    if(!changed.count)throw Error('Rework changed. Refresh.');
    const removed=await tx.packingStationPending.deleteMany({where:pending});
    if(!removed.count)throw Error('Reservation changed. Refresh.');
    await tx.packingAudit.create({data:audit('rework_cancelled',{voucherCancelled:voided,review:info.review})});
  };
  if(mode==='task'){
    await db.$transaction(tx=>close(tx,guard,false));
    return {cancelled:true,review:info.review,orderName:task.orderName,voucher:task.voucher};
  }
  if(info.review||['reprint','return'].includes(task.workflow))throw Error('Only the rework can be removed.');
  const {shipments,environment}=await courierOrder(admin,shop,task.orderId);
  const row=shipments.find(s=>s.id===task.shipmentId);
  if(!cancellationInfo(task,row).canVoid||row.environment!==environment)throw Error('Voucher unavailable. Check Daily Labels.');
  const acs=row.carrier==='ACS';
  if(acs?environment!=='live':row.carrier!=='Geniki'||!row.jobId)throw Error('Invalid courier or environment.');
  const api=environment==='test'?genikiSandbox:genikiLive;
  const token=acs?null:await api.authenticate();
  const exact={shop,id:row.id,voucher:row.voucher,carrier:row.carrier,environment};
  await db.$transaction(async tx=>{
    const claim=await tx.packingRework.updateMany({where:guard,data:{status:'cancelling'}});
    if(!claim.count||!await tx.courierShipment.findFirst({where:{...exact,status:row.status}}))throw Error('Rework changed. Refresh.');
    await tx.packingAudit.create({data:audit('rework_cancel_requested')});
  },{isolationLevel:'Serializable'});
  const claimed={shop,id,status:'cancelling'};
  try{
    const message=acs?await cancelAcsLabel(admin,row.voucher,task.orderId,true):await api.cancel(token,row.jobId);
    await db.$transaction(async tx=>{
      const saved=await tx.courierShipment.updateMany({where:exact,data:{status:'Cancelled'}});
      if(!saved.count)throw Error('Voucher changed.');
      if(acs)await tx.acsTrackingSnapshot.updateMany({where:{shop,voucherNo:row.voucher},data:{status:'CANCELLED',statusLabel:'Cancelled',error:null}});
      await close(tx,claimed,true);
      await tx.packingAudit.create({data:audit('voucher_cancelled')});
    });
    return {cancelled:true,voided:true,orderName:task.orderName,voucher:row.voucher,warning:acs&&message!=='Voucher cancelled'?message:null};
  }catch(error){
    await db.packingRework.updateMany({where:claimed,data:{status:task.status,workflow:'review',printError:true}});
    return {error:'Check cancellation in Daily Labels. Do not use this label.',review:true};
  }
}
