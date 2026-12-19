import {metrics} from "./packing-metrics";
import {isPosOrder} from './order-display';
import {randomUUID} from 'node:crypto';
import db from '../db.server';
import {courierOrder,orderIds} from './admin-courier.server';
import {adminGraphql} from './acs-create-label.server';
import {savedVoucherPdf} from './admin-courier-print.server';
import {verifyPackingChecks,giftSampleCount,scanLabel,scanCode} from './packing-station';

const live=row=>row?.voucher&&!['Cancelled','Superseded'].includes(row.status);
const item=(line,quantity=line.quantity)=>({id:line.variant?.id||line.id,title:line.title,variantTitle:line.variantTitle||'',quantity,codes:(line.variant?.barcodes?.nodes||[]).map(b=>b.value).filter(Boolean),image:line.image?.url||null,productType:line.variant?.product?.productType||'',sku:line.variant?.sku||''});
function combine(lines){const result=new Map();for(const line of lines){const prior=result.get(line.id);if(prior)prior.quantity+=line.quantity;else result.set(line.id,{...line});}return [...result.values()];}
async function products(admin,id){
  const {data}=await adminGraphql(admin,`query ReworkProducts($id:ID!){order(id:$id){lineItems(first:100){pageInfo{hasNextPage} nodes{id title variantTitle quantity image{url} variant{id sku product{productType} barcodes(first:20){nodes{value}}}}}}}`,{id});
  if(!data.order||data.order.lineItems.pageInfo.hasNextPage)throw new Error('Order products unavailable or too many lines. Review this order separately.');
  return combine(data.order.lineItems.nodes.map(line=>item(line)));
}
const catalogFields='id title sku image{url} product{title productType} barcodes(first:20){nodes{value}}';
const catalogItem=variant=>({id:variant.id,title:variant.product.title,variantTitle:variant.title,quantity:1,codes:variant.barcodes.nodes.map(b=>b.value).filter(Boolean),image:variant.image?.url||null,productType:variant.product.productType||'',sku:variant.sku||''});
export async function searchReworkProducts(admin,query){
  const q=String(query||'').trim().slice(0,100);if(q.length<2)throw new Error('Enter at least two characters.');
  const {data}=await adminGraphql(admin,`query ReworkCatalog($q:String!){productVariants(first:20,query:$q){nodes{${catalogFields}}}}`,{q});
  return {items:data.productVariants.nodes.map(catalogItem)};
}
export async function reworkPreview(admin,shop,selection){
  orderIds(selection.map(s=>s.orderId));const result=[];
  for(const entry of selection){
    const {order,shipments}=await courierOrder(admin,shop,entry.orderId);
    const row=shipments.find(s=>s.id===entry.shipmentId);
    if(order.cancelledAt||isPosOrder(order)||!live(row))throw new Error('Select an active saved voucher for '+order.name+'.');
    const queued=await db.packingRework.findFirst({where:{shop,openOrderId:order.id},select:{id:true,status:true}});
    result.push({queued,orderId:order.id,name:order.name,shipmentId:row.id,voucher:row.voucher,carrier:row.carrier,items:await products(admin,order.id),token:randomUUID()});
  }
  return {orders:result};
}
async function validateItems(admin,input,available,printOnly){
  if(!printOnly&&input.same===true){
    const signature=items=>JSON.stringify(items.map(i=>[i.id,Number(i.quantity)]).sort((a,b)=>a[0].localeCompare(b[0])));
    if(!Array.isArray(input.items)||signature(input.items)!==signature(available))throw new Error('Order products changed. Reload the packing request before sending.');
  }
  const requested=input.same===true?available:input.items;
  if(!Array.isArray(requested)||(!printOnly&&!requested.length)||requested.length>100)throw new Error('Choose products to prepare.');
  if(input.same!==true){
    const extra=[...new Set(requested.filter(i=>!available.some(line=>line.id===i.id)).map(i=>i.id))];
    if(extra.some(id=>!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(id)))throw new Error('Choose a product from the Shopify catalog.');
    for(let i=0;i<extra.length;i+=25){
      const {data}=await adminGraphql(admin,`query ReworkVariants($ids:[ID!]!){nodes(ids:$ids){... on ProductVariant{${catalogFields}}}}`,{ids:extra.slice(i,i+25)});
      if(data.nodes.some(node=>!node))throw new Error('A selected product is no longer available.');
      available.push(...data.nodes.map(catalogItem));
    }
  }
  const seen=new Set(),items=[];
  for(const chosen of requested){
    const source=available.find(line=>line.id===chosen.id),quantity=Number(chosen.quantity);
    if(!source||seen.has(chosen.id)||!Number.isInteger(quantity)||quantity<1||quantity>100)throw new Error('Review products and quantities.');
    seen.add(chosen.id);items.push({...source,quantity});
  }
  if(items.reduce((n,line)=>n+line.quantity,0)>100)throw new Error('Maximum 100 units per packing request.');
  const instruction=String(input.note||'').trim();if(instruction.length>2000)throw new Error('Packing note must be at most 2000 characters.');
  return {items,instruction};
}

export async function planShipment(admin,input){
  orderIds([input.orderId]);
  const available=await products(admin,input.orderId);
  const same=input.packing?.same!==false;
  const {items,instruction}=await validateItems(admin,{same,items:input.packing?.items??(same?available:[]),note:input.packing?.note},available,false);
  return {same,items,note:instruction};
}

export async function dispatchNewShipment(admin,shop,input,result,plan){
  if(!result.ok||!result.shipmentId)throw Error('No new voucher was issued.');
  return queueRework(admin,shop,{...plan,orderId:input.orderId,shipmentId:result.shipmentId,token:input.token,confirm:true,newOnly:true});
}

export async function dispatchVoucher(admin,shop,row,workflow,orderId=row.sourceOrderId||row.orderId){
  const shipmentId=row.id||'legacy:'+row.voucher;
  const items=workflow==='choice'?await products(admin,orderId):[];
  return queueRework(admin,shop,{orderId,shipmentId,workflow,items,same:true,confirm:true,token:randomUUID()});
}
export async function queueRework(admin,shop,input){
  orderIds([input.orderId]);if(input.confirm!==true||!/^[-a-f0-9]{36}$/i.test(input.token||''))throw new Error('Confirm the packing request.');
  if(input.cancel===true){
    const task=await db.packingRework.findFirst({where:{shop,id:String(input.reworkId||''),orderId:input.orderId,status:{in:['queued','packing','label']}}});
    if(!task)throw new Error('Rework request unavailable. Refresh.');
    await db.$transaction(async tx=>{
      const changed=await tx.packingRework.updateMany({where:{shop,id:task.id,updatedAt:task.updatedAt,status:task.status},data:{status:'cancelled',printError:false,openOrderId:null}});
      if(!changed.count)throw new Error('Rework changed. Refresh before cancelling.');
      await tx.packingStationPending.deleteMany({where:{shop,id:task.pendingId,message:'ADMIN_REWORK'}});
      await tx.packingAudit.create({data:{shop,employeeId:'admin',employeeName:'Admin',sessionId:task.pendingId,orderId:task.orderId,orderName:task.orderName,action:'rework_cancelled',details:{reworkId:task.id,previousState:task.status}}});
    },{isolationLevel:'Serializable'});
    return {ok:true,message:'Rework request cancelled. Voucher and fulfillment unchanged.'};
  }
  if(input.workflow==='return')throw Error('Return labels are only sent to customers.');
  const prior=await db.packingRework.findUnique({where:{shop_requestToken:{shop,requestToken:input.token}}});
  if(prior){if(prior.orderId!==input.orderId||prior.shipmentId!==input.shipmentId)throw new Error('This request token belongs to another packing request.');return {ok:true,message:'Already sent to Packing Station.',reworkId:prior.id};}
  const printOnly=['reprint','replace','create'].includes(input.workflow);
  const workflow=printOnly?input.workflow:input.same===true?'choice':'repack';
  if(printOnly&&input.same!==true)throw new Error('Print requests cannot modify products.');
  const [{order,shipments},available]=await Promise.all([courierOrder(admin,shop,input.orderId),printOnly?[]:products(admin,input.orderId)]);
  const shipment=shipments.find(s=>s.id===input.shipmentId);
  if(order.cancelledAt||isPosOrder(order)||!live(shipment))throw new Error('The selected voucher is no longer active.');

  if(input.newOnly&&(shipment.orderId!=='new:'+input.token||shipment.sourceOrderId!==order.id||shipment.reference!==input.token))throw Error('New voucher not found for this request.');
  const {items,instruction}=await validateItems(admin,input,available,printOnly);
  const note=[order.note?'Original order notes:\n'+order.note:'',instruction?'Rework instructions:\n'+instruction:''].filter(Boolean).join('\n\n');
  try{
    const created=await db.$transaction(async tx=>{
      const existing=await tx.packingStationPending.findUnique({where:{shop_orderId:{shop,orderId:order.id}}});
      if(existing)throw new Error('This order is already reserved in Packing Station. Complete or release it first.');
      const pending=await tx.packingStationPending.create({data:{shop,orderId:order.id,orderName:order.name,employeeId:'__admin_rework__',carrier:shipment.carrier,position:0,state:'rework',message:'ADMIN_REWORK',pickupDate:shipment.pickupDate||null}});
      const row=await tx.packingRework.create({data:{shop,orderId:order.id,orderName:order.name,openOrderId:order.id,requestToken:input.token,pendingId:pending.id,shipmentId:shipment.id,voucher:shipment.voucher,carrier:shipment.carrier,workflow,items,note}});
      await tx.packingAudit.create({data:{shop,employeeId:'admin',employeeName:'Admin',sessionId:pending.id,orderId:order.id,orderName:order.name,carrier:shipment.carrier,action:'rework_requested',details:{reworkId:row.id,shipmentId:shipment.id,voucher:shipment.voucher,items,note}}});
      return row;
    },{isolationLevel:'Serializable'});
    return {ok:true,message:'Sent to Packing Station · Rework · '+shipment.voucher,reworkId:created.id};
  }catch(e){if(['P2002','P2034'].includes(e.code))throw new Error('This order was just reserved. Refresh Packing Station before sending again.');throw e;}
}
export async function loadReworks(shop,employeeId){
  return db.packingRework.findMany({where:{shop,status:{in:['queued','packing','label']},OR:[{employeeId:null},{employeeId}]},orderBy:{createdAt:'asc'}});
}
async function exactShipment(admin,shop,rework){
  const {order,shipments}=await courierOrder(admin,shop,rework.orderId);
  const row=shipments.find(s=>s.id===rework.shipmentId);
  if(order.cancelledAt||isPosOrder(order)||!live(row)||row.voucher!==rework.voucher)throw new Error('The linked voucher changed or was cancelled. Ask admin to review the packing request.');
  const labels=[...new Set((row.labels?.length?row.labels:[row.voucher]).map(scanCode).filter(Boolean))];
  if(labels.length<Number(row.pieces||1))throw new Error('Not all parcel numbers are available.');
  return {row,labels};
}
export async function reworkAction(admin,identity,form){
  const {shop,employee}=identity,id=String(form.get('reworkId')||''),intent=String(form.get('intent')||'');
  const task=await db.packingRework.findFirst({where:{shop,id,status:{in:['queued','packing','label']}}});
  if(!task)throw new Error('Packing request unavailable. Refresh.');
  if(task.workflow==='return'&&!intent.toLowerCase().includes('cancel'))throw Error('Cancel this old return task. Return labels are for customers only.');
  if(task.workflow==='review')throw new Error('Check cancellation in Daily Labels. Do not use this label.');
  if(intent==='reworkClaim'){
    await exactShipment(admin,shop,task);
    await db.$transaction(async tx=>{
      if(await tx.packingStationPending.findFirst({where:{shop,employeeId:employee.id}})||await tx.packingRework.findFirst({where:{shop,employeeId:employee.id,status:{in:['packing','label']}}}))throw new Error('Finish your current packing work first.');
      const claimed=await tx.packingRework.updateMany({where:{shop,id,status:'queued',employeeId:null},data:{status:'packing',employeeId:employee.id}});
      if(!claimed.count)throw new Error('Another operator already claimed this request.');
      const reserved=await tx.packingStationPending.updateMany({where:{shop,id:task.pendingId,employeeId:'__admin_rework__',message:'ADMIN_REWORK'},data:{employeeId:employee.id}});
      if(!reserved.count)throw new Error('Packing reservation changed. Ask admin to review.');
    },{isolationLevel:'Serializable'});return {claimed:true};
  }
  const first=await db.packingStationPending.findFirst({where:{shop,employeeId:employee.id},orderBy:[{position:"asc"},{createdAt:"asc"}]});
  if(first?.id!==task.pendingId)throw new Error("Complete the first assigned order first.");
  if(task.employeeId!==employee.id)throw new Error('This packing request belongs to another operator.');
  if(intent==='reworkRelease'&&task.status==='packing'){
    await db.$transaction(async tx=>{const released=await tx.packingRework.updateMany({where:{shop,id,employeeId:employee.id,status:'packing',updatedAt:task.updatedAt},data:{status:'queued',employeeId:null}});if(!released.count)throw new Error('Packing request changed. Refresh.');await tx.packingStationPending.updateMany({where:{shop,id:task.pendingId,employeeId:employee.id,message:'ADMIN_REWORK'},data:{employeeId:'__admin_rework__'}});await tx.packingAudit.create({data:{shop,employeeId:employee.id,employeeName:employee.name,action:'skip',orderId:task.orderId,orderName:task.orderName,details:{...metrics(form),rework:true}}});});return {released:true};
  }
  const {row,labels}=await exactShipment(admin,shop,task);
  const printOnly=task.workflow==='create';
  const skipProductChecks=printOnly||task.workflow==='reprint'||task.workflow==='replace';
  if(intent==='reworkError'&&task.status==='label'){
    await db.packingRework.updateMany({where:{shop,id,employeeId:employee.id,status:'label'},data:{printError:true}});
    return {failed:true};
  }
  if(intent==='reworkPrint'){
    const shortcut=form.get('packed')==='yes';
    if(shortcut&&task.workflow!=='choice')throw new Error('Repack and verify the products.');
    if(shortcut&&task.status==='packing'){
      const signature=items=>JSON.stringify(items.map(i=>[i.id,i.quantity]).sort());
      if(signature(await products(admin,task.orderId))!==signature(task.items))throw new Error('Order changed. Ask admin to review the request.');
    }
    if(task.status==='packing'){
      if(!skipProductChecks&&!shortcut){
      let checks;try{checks=JSON.parse(String(form.get('checks')||'[]'));}catch{throw new Error('Invalid product checks.');}
      verifyPackingChecks(task.items,checks);
      if(form.get('flyer')!=='yes'||form.get('note')!==String(task.note||'').trim()||form.get('wishes')!=='yes'||Number(form.get('samples'))!==giftSampleCount(task.items))throw new Error('Confirm the packing note, samples and wishes card.');
      }
      await db.$transaction(async tx=>{
        const changed=await tx.packingRework.updateMany({where:{shop,id,employeeId:employee.id,status:'packing',updatedAt:task.updatedAt},data:{status:'label',labels,verified:[]}});
        if(!changed.count)throw new Error('Packing request changed. Refresh.');
        const reserved=await tx.packingStationPending.updateMany({where:{shop,id:task.pendingId,employeeId:employee.id,message:'ADMIN_REWORK',state:'rework'},data:{state:'label',labels}});if(!reserved.count)throw new Error('Packing reservation changed. Refresh.');
        await tx.packingAudit.create({data:{shop,employeeId:employee.id,employeeName:employee.name,sessionId:task.pendingId,orderId:task.orderId,orderName:task.orderName,carrier:task.carrier,action:skipProductChecks?'label_requested':shortcut?'already_packed':'product_check',details:{rework:true,units:task.items.reduce((n,line)=>n+line.quantity,0),samples:giftSampleCount(task.items)}}});
      });
    }else if(JSON.stringify(task.labels)!==JSON.stringify(labels))throw new Error('Voucher parcel numbers changed.');
    let pdf;
    try{pdf=await savedVoucherPdf(admin,shop,[{orderId:task.orderId,shipmentId:task.shipmentId}]);
    }catch(error){
      await db.packingRework.updateMany({where:{shop,id,employeeId:employee.id,status:'label'},data:{printError:true}});
      throw error;
    }
    return {printOnly,printSession:task.pendingId,pdf:pdf.toString('base64'),documentName:'Shipping label',reworkId:id};
  }
  if((printOnly?intent==='reworkSent':intent==='reworkScan')&&task.status==='label'){
    if(JSON.stringify(task.labels)!==JSON.stringify(labels))throw new Error('Voucher parcel numbers changed.');
    const scan=printOnly?{complete:true,verified:[]}:scanLabel(labels,task.verified,String(form.get('barcode')||''));if(scan.error)throw new Error(scan.error);
    await db.$transaction(async tx=>{
      const changed=await tx.packingRework.updateMany({where:{shop,id,employeeId:employee.id,status:'label',updatedAt:task.updatedAt},data:scan.complete?{status:'completed',printError:false,openOrderId:null,verified:scan.verified,completedAt:new Date()}:{verified:scan.verified}});
      if(!changed.count)throw new Error('Packing request changed. Refresh.');
      if(scan.complete){
        await tx.packingStationPending.deleteMany({where:{shop,id:task.pendingId,employeeId:employee.id}});
        await tx.packingAudit.create({data:{shop,employeeId:employee.id,employeeName:employee.name,sessionId:task.pendingId,orderId:task.orderId,orderName:task.orderName,carrier:task.carrier,action:printOnly?'label_sent':'completed',details:{...metrics(form),workflow:task.workflow,rework:true,note:task.note,items:task.items,shipmentId:row.id,voucher:row.voucher,labels,pieces:labels.length,assignedAt:task.createdAt.toISOString()}}});
      }
    });return {printOnly,completed:scan.complete,carrier:task.carrier,orderId:task.orderId,orderName:task.orderName,verified:scan.verified};
  }
  throw new Error('This action is not available for the current packing step.');
}


