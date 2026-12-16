import {randomUUID} from 'node:crypto';
import db from '../db.server';
import {withOrderContacts} from './shopify-order-details.server';
import {issue, rulesFor} from './courier-workspace.server';
import {issueOrderVoucher} from './voucher-operations.server';
import {adminGraphql,todayYMD} from './acs-create-label.server';
import {cancelAcsLabel} from './acs-cancellation.server';
import {genikiLive,genikiSandbox,isCourierTestShop} from './geniki.server';
import {isPosOrder,isStorePickup} from './order-display';
import {orderCod} from './order-cod';

export function orderIds(value) {
  if(!Array.isArray(value)||!value.length||value.length>50||value.some(id=>!/^gid:\/\/shopify\/Order\/\d+$/.test(id)))throw new Error('Select 1–50 Shopify orders.');
  return [...new Set(value)];
}
const orderQuery=fields=>`query AdminCourierOrder($id:ID!){order(id:$id){id name sourceName test cancelledAt displayFulfillmentStatus tags paymentGatewayNames totalOutstandingSet{shopMoney{amount currencyCode}} ${fields} shippingLine{deliveryCategory} fulfillmentOrders(first:10){nodes{deliveryMethod{methodType}}} fulfillments(first:100){id status trackingInfo{number}} acs:metafield(namespace:"acs",key:"voucher_number"){value}}}`;
export async function courierOrder(admin,shop,id) {
  const {data}=await withOrderContacts(admin,orderQuery,{id});
  const order=data.order;
  if(!order)throw new Error('Order unavailable.');
  const environment=order.test||isCourierTestShop(shop)?'test':'live';
  const shipments=await db.courierShipment.findMany({where:{shop,environment,OR:[{orderId:id},{sourceOrderId:id}],voucher:{not:null}},orderBy:{createdAt:'desc'}});
  if(order.acs?.value&&!shipments.some(s=>s.voucher===order.acs.value)){
    const voucher=order.acs.value;
    const fulfillment=order.fulfillments.find(f=>f.status!=='CANCELLED'&&f.trackingInfo.some(t=>t.number===voucher));
    if(fulfillment)shipments.push({id:'legacy:'+voucher,voucher,carrier:'ACS',status:'Issued',orderId:id,environment,fulfillmentId:fulfillment.id});
  }
  return {order,shipments,environment};
}
const active=row=>!['Cancelled','Superseded'].includes(row.status);
export async function adminCourierPreview(admin,shop,ids) {
  orderIds(ids);
  const [employees,rules]=await Promise.all([db.employee.findMany({where:{shop},orderBy:{name:'asc'},select:{id:true,name:true}}),rulesFor(shop)]);
  const orders=[];
  for(const id of ids){
    try{
      const {order,shipments}=await courierOrder(admin,shop,id);
      const cod=orderCod(order);
      orders.push({id,name:order.name,status:order.displayFulfillmentStatus,country:order.shippingAddress?.countryCodeV2||'',pickup:isStorePickup(order),
        blocked:order.cancelledAt?'Order cancelled':isPosOrder(order)?'POS orders excluded':null,
        courier:rules[order.shippingAddress?.countryCodeV2]||'ACS',cod:cod.enabled?cod.amount:0,token:randomUUID(),
        fulfillments:order.fulfillments.filter(f=>!['CANCELLED','ERROR','FAILURE'].includes(f.status)).map(f=>({id:f.id,numbers:f.trackingInfo.map(t=>t.number)})),
        shipments:shipments.map(s=>({id:s.id,voucher:s.voucher,carrier:s.carrier,status:s.status,pieces:s.pieces||1,weight:s.weight||1,fulfillmentId:s.fulfillmentId,returnSerial:s.returnSerial,active:active(s)}))});
    }catch(error){orders.push({id,name:id.split('/').pop(),blocked:error.message,shipments:[],fulfillments:[]});}
  }
  return {orders,employees,date:todayYMD()};
}

export async function runAdminCourier(admin,shop,input) {
  const id=orderIds([input.orderId])[0];
  if(!['create','cancel','replace','additional','return'].includes(input.operation)||input.confirm!==true)throw new Error('Confirm the selected action.');
  const {order,shipments,environment}=await courierOrder(admin,shop,id);
  if(order.cancelledAt||isPosOrder(order))throw new Error('Order cannot be processed.');
  const reservation=await db.packingStationPending.findUnique({where:{shop_orderId:{shop,orderId:id}},select:{id:true}});
  if(reservation)throw new Error('Order assigned to Packing Station. Complete or release it there first.');
  const selected=shipments.find(s=>s.id===input.shipmentId);
  let employee;
  if(['create','replace','additional'].includes(input.operation)){
    employee=await db.employee.findFirst({where:{shop,id:String(input.employee||'')}});
    if(!employee)throw new Error('Choose the employee preparing the shipment.');
  }
  if(input.operation==='create'){
    if(shipments.some(active))throw new Error('An active voucher already exists. Reopen Print voucher and confirm reprinting it, or use Create additional voucher in More actions.');
    if(order.displayFulfillmentStatus==='FULFILLED')throw new Error('Order already fulfilled. Choose reprint or additional voucher.');
    if(isStorePickup(order)&&input.forcePickup!==true)throw new Error('Store pickup: confirm shipping this order.');
    const pieces=Number(input.pieces),weight=Number(input.weight),cod=Number(input.cod);
    if(!Number.isInteger(pieces)||pieces<1||pieces>5||!Number.isFinite(weight)||weight<=0||input.cod===''||!Number.isFinite(cod)||cod<0)throw new Error('Review parcels, weight and COD.');
    const date=String(input.pickupDate||'');
    if(!/^\d{4}-\d{2}-\d{2}$/.test(date)||!Number.isFinite(Date.parse(date+'T12:00:00Z'))||new Date(date+'T12:00:00Z').toISOString().slice(0,10)!==date||date<todayYMD())throw new Error('Choose today or a future pickup date.');
    try{
      const row=await issue(admin,shop,id,input.carrier,weight,{pieces,employeeName:employee.name,pickupDate:date,codOverride:cod>0,codAmount:cod||null});
      try{await adminGraphql(admin,`mutation($id:ID!,$tags:[String!]!){tagsRemove(id:$id,tags:$tags){userErrors{message}}}`,{id,tags:[input.carrier.toUpperCase()+'_LABEL_ERROR']});}catch{/* Carrier result remains authoritative. */}
      try{await adminGraphql(admin,`mutation($id:ID!,$tags:[String!]!){tagsAdd(id:$id,tags:$tags){userErrors{message}}}`,{id,tags:[employee.name]});}catch{/* Employee remains recorded on the shipment. */}
      return {ok:true,message:`${row.carrier} voucher ${row.voucher} ready.`,shipmentId:row.id};
    }catch(error){
      try{await adminGraphql(admin,`mutation($id:ID!,$tags:[String!]!){tagsAdd(id:$id,tags:$tags){userErrors{message}}}`,{id,tags:[input.carrier.toUpperCase()+'_LABEL_ERROR']});}catch{/* Preserve the original error. */}
      throw error;
    }
  }
  if(input.operation==='additional'||input.operation==='replace'){
    if(input.operation==='replace'&&(!selected||!active(selected)))throw new Error('Select an active voucher to replace.');
    const row=await issueOrderVoucher(admin,shop,{...input,orderId:id,mode:input.operation==='replace'?'replace':'new',
      shipmentId:selected&&!selected.id.startsWith('legacy:')?selected.id:undefined,voucher:selected?.voucher,carrier:input.operation==='replace'?selected.carrier:input.carrier,
      employee:employee.name,confirm:'on'});
    return {ok:true,message:`${row.carrier} voucher ${row.voucher} ready. Existing fulfillment status preserved.`,shipmentId:row.id};
  }
  if(!selected||!active(selected))throw new Error('Select an active voucher.');
  if(input.operation==='cancel'){
    if(selected.carrier==='ACS'){
      if(environment==='test')throw new Error('ACS operations disabled for test orders.');
      const message=await cancelAcsLabel(admin,selected.voucher,id);
      await db.acsTrackingSnapshot.updateMany({where:{shop,voucherNo:selected.voucher},data:{status:'CANCELLED',statusLabel:'Cancelled',error:null}});
      if(!selected.id.startsWith('legacy:'))await db.courierShipment.updateMany({where:{shop,id:selected.id},data:{status:'Cancelled'}});
      return {ok:true,message:`${selected.voucher}: ${message}. Shopify fulfillment was not cancelled.`};
    }
    if(!selected.jobId)throw new Error('Original Geniki job ID unavailable.');
    const api=environment==='test'?genikiSandbox:genikiLive;
    await api.cancel(await api.authenticate(),selected.jobId);
    await db.courierShipment.updateMany({where:{shop,id:selected.id},data:{status:'Cancelled'}});
    return {ok:true,message:`Voucher ${selected.voucher} cancelled. Shopify fulfillment was not cancelled.`};
  }
  if(selected.carrier!=='Geniki')throw new Error('Customer returns require a Geniki shipment.');
  const {genikiCustomerReturn}=await import('./geniki-customer-return.server');
  const form=new FormData();
  form.set('id',selected.id);form.set('requested','on');form.set('days',String(input.days||30));
  const result=await genikiCustomerReturn(shop,form);
  return {ok:true,message:result.message,shipmentId:selected.id,returnCoupon:true};
}
