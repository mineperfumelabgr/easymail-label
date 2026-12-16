import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'admin-courier-'));
const mocks={
 'db.server':'export default new Proxy({},{get:(_,key)=>globalThis.__adminCourier.db[key]});',
 'shopify-order-details.server':'export const withOrderContacts=async()=>({data:{order:globalThis.__adminCourier.order}});',
 'courier-workspace.server':'export const issue=(...args)=>globalThis.__adminCourier.issue(...args);export const rulesFor=async()=>({GR:"ACS",CY:"Geniki",BG:"Geniki"});',
 'voucher-operations.server':'export const issueOrderVoucher=(...args)=>globalThis.__adminCourier.additional(...args);',
 'acs-create-label.server':'export const todayYMD=()=>"2026-12-15";export const adminGraphql=(...args)=>globalThis.__adminCourier.graphql(...args);',
 'acs-cancellation.server':'export const cancelAcsLabel=(...args)=>globalThis.__adminCourier.cancel(...args);',
 'geniki.server':'export const isCourierTestShop=()=>false;export const genikiLive={authenticate:async()=>"key",cancel:(...args)=>globalThis.__adminCourier.cancel(...args)};export const genikiSandbox=genikiLive;',
 'geniki-customer-return.server':'export const genikiCustomerReturn=(...args)=>globalThis.__adminCourier.returnCoupon(...args);',
};
await build({entryPoints:['app/services/admin-courier.server.js'],outfile:join(dir,'service.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{name:'mocks',setup(b){b.onResolve({filter:/\/(db\.server|shopify-order-details\.server|courier-workspace\.server|voucher-operations\.server|acs-create-label\.server|acs-cancellation\.server|geniki\.server|geniki-customer-return\.server)$/},a=>({path:a.path.split('/').pop(),namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path]}));}}]});
const {orderIds,runAdminCourier,adminCourierPreview}=await import('file://'+join(dir,'service.mjs'));
const id='gid://shopify/Order/123';
function fixture(){
 const calls=[];
 const f={calls,order:{id,name:'#TEST',sourceName:'web',displayFulfillmentStatus:'UNFULFILLED',shippingAddress:{countryCodeV2:'GR'},tags:[],paymentGatewayNames:[],totalOutstandingSet:{shopMoney:{amount:'0',currencyCode:'EUR'}},fulfillments:[],fulfillmentOrders:{nodes:[]}},
 shipments:[{id:'row',orderId:id,carrier:'ACS',environment:'live',voucher:'OLD',status:'Ready for pickup'}],
 db:{packingStationPending:{findUnique:async()=>null},acsTrackingSnapshot:{updateMany:async()=>({count:1})},employee:{findMany:async()=>[{id:'emp',name:'Employee'}],findFirst:async()=>({id:'emp',name:'Employee'})},courierShipment:{findMany:async({where})=>{assert.equal(where.shop,'shop');return f.shipments;},updateMany:async args=>{calls.push(['update',args]);return {count:1};}}},
 issue:async(...args)=>{calls.push(['issue',...args]);return {id:'newrow',carrier:'ACS',voucher:'NEW'};},
 additional:async(...args)=>{calls.push(['additional',...args]);return {id:'newrow',carrier:'ACS',voucher:'NEW'};},
 cancel:async(...args)=>{calls.push(['cancel',...args]);return 'Voucher cancelled';},
 graphql:async(...args)=>{calls.push(['graphql',...args]);return {data:{}};},
 returnCoupon:async()=>({ok:true,message:'Return ready'}),
 };
 globalThis.__adminCourier=f;return f;
}
const input=(patch={})=>({orderId:id,operation:'create',confirm:true,employee:'emp',carrier:'ACS',pieces:2,weight:1.5,cod:'0',pickupDate:'2026-12-15',token:'12345678-1234-1234-1234-123456789abc',...patch});
test('bulk selection accepts up to 50, deduplicates and rejects foreign resource IDs or empty selections',()=>{
 assert.deepEqual(orderIds([id,id]),[id]);
 for(const ids of [[],['gid://shopify/Customer/123'],Array(51).fill(id)])assert.throws(()=>orderIds(ids));
});
test('preview preserves rules, employee choices, pickup flag and every voucher while omitting contacts',async()=>{
 const f=fixture();f.order.fulfillmentOrders.nodes=[{deliveryMethod:{methodType:'PICK_UP'}}];f.shipments.push({...f.shipments[0],id:'extra',voucher:'SECOND'});
 const result=await adminCourierPreview({},'shop',[id]);
 assert.equal(result.orders[0].pickup,true);assert.equal(result.orders[0].courier,'ACS');assert.equal(result.orders[0].shipments.length,2);assert.equal(result.employees[0].id,'emp');assert.equal(result.orders[0].cod,0);
});
test('create delegates to the shared packing-aware issuer with the per-order settings',async()=>{
 const f=fixture();f.shipments=[];const r=await runAdminCourier({},'shop',input());assert.equal(r.shipmentId,'newrow');
 const call=f.calls.find(c=>c[0]==='issue');assert.equal(call[3],id);assert.equal(call[4],'ACS');assert.equal(call[5],1.5);assert.equal(call[6].pieces,2);assert.equal(call[6].employeeName,'Employee');assert.equal(call[6].codOverride,false);
});
test('fulfilled orders, POS, unconfirmed pickup and invalid amounts or dates never issue a voucher',async()=>{
 for(const patch of [{confirm:false},{pieces:0},{cod:''},{weight:0},{pickupDate:'2026-12-14'},{pickupDate:'2026-02-30'}]){
  const f=fixture();f.shipments=[];await assert.rejects(runAdminCourier({},'shop',input(patch)));assert.ok(!f.calls.some(c=>c[0]==='issue'));
 }
 for(const patch of [{displayFulfillmentStatus:'FULFILLED'},{sourceName:'pos'},{cancelledAt:'2026-12-15'},{fulfillmentOrders:{nodes:[{deliveryMethod:{methodType:'PICK_UP'}}]}}]){
  const f=fixture();f.shipments=[];Object.assign(f.order,patch);await assert.rejects(runAdminCourier({},'shop',input()));assert.ok(!f.calls.some(c=>c[0]==='issue'));
 }
});
test('additional and replacement retain the existing service idempotency token and are distinct operations',async()=>{
 for(const operation of ['additional','replace']){
  const f=fixture();await runAdminCourier({},'shop',input({operation,shipmentId:'row',fulfillmentId:'fulfillment'}));
  const args=f.calls.find(c=>c[0]==='additional')[3];assert.equal(args.mode,operation==='replace'?'replace':'new');assert.equal(args.token,input().token);assert.equal(args.confirm,'on');assert.equal(args.fulfillmentId,'fulfillment');
  assert.ok(!f.calls.some(c=>c[0]==='issue'||c[0]==='cancel'));
 }
});
test('a shipment outside the chosen order cannot be cancelled or replaced',async()=>{
 for(const operation of ['cancel','replace']){const f=fixture();await assert.rejects(runAdminCourier({},'shop',input({operation,shipmentId:'other-row'})));assert.equal(f.calls.length,0);}
});
test('cancellation targets the selected voucher and only archives the shop-scoped carrier record',async()=>{
 const f=fixture();await runAdminCourier({},'shop',input({operation:'cancel',shipmentId:'row'}));
 assert.deepEqual(f.calls.find(c=>c[0]==='cancel').slice(2),['OLD',id]);
 assert.deepEqual(f.calls.find(c=>c[0]==='update')[1].where,{shop:'shop',id:'row'});
 assert.ok(!f.calls.some(c=>c[0]==='issue'||c[0]==='additional'));
});
test('carrier cancellation refusal cannot mark the voucher cancelled',async()=>{
 const f=fixture();f.cancel=async()=>{throw new Error('Already finalized');};
 await assert.rejects(runAdminCourier({},'shop',input({operation:'cancel',shipmentId:'row'})),/Already finalized/);
 assert.ok(!f.calls.some(c=>c[0]==='update'));
});
test('Geniki return uses the existing coupon flow without creating a Shopify return or refund',async()=>{
 const f=fixture();f.shipments[0].carrier='Geniki';let args;
 f.returnCoupon=async(shop,form)=>{args=[shop,form.get('id'),form.get('days')];return {message:'Return ready'};};
 const result=await runAdminCourier({},'shop',input({operation:'return',shipmentId:'row',days:30}));
 assert.deepEqual(args,['shop','row','30']);assert.equal(result.returnCoupon,true);assert.equal(f.calls.length,0);
});
test('a Packing Station reservation blocks admin writes without contacting the carrier',async()=>{
 const f=fixture();f.db.packingStationPending.findUnique=async()=>({id:'reserved'});
 await assert.rejects(runAdminCourier({},'shop',input()),/Packing Station/);assert.equal(f.calls.length,0);
});
test('create rechecks active vouchers and refuses issuance even if the preview was stale',async()=>{
 const f=fixture();await assert.rejects(runAdminCourier({},'shop',input()),/active voucher already exists/);
 assert.equal(f.calls.length,0);
 f.shipments[0].status='Cancelled';await runAdminCourier({},'shop',input());
 assert.equal(f.calls.filter(c=>c[0]==='issue').length,1);
});
test.after(async()=>{delete globalThis.__adminCourier;await rm(dir,{recursive:true,force:true});});
