import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir = await mkdtemp(join(tmpdir(), 'acs-fulfillment-'));
await build({entryPoints:['app/services/acs-create-label.server.js'],outfile:join(dir,'service.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{
  name:'boundaries',setup(b) {
    b.onResolve({filter:/\/(db\.server|acs\.server)$/},a=>({path:a.path.split('/').at(-1),namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='db.server'?'export default {};':
      'export const createAcsVoucher=()=>{},extractAcsMultipartNumbers=()=>{},extractAcsVoucherNo=()=>{},getAcsMultipartVouchers=()=>{},makeAcsLabelUrl=()=>{},splitStreetAndNumber=()=>{};'}));
  },
}]});
const {syncAcsOrderFulfillment, getAcsOrder} = await import('file://'+join(dir,'service.mjs'));
function fixture(status='UNFULFILLED', oldStatus='CANCELLED') {
  const calls=[];
  const admin={graphql:async(query,{variables})=>{
    calls.push({query,variables});
    return {json:async()=>({data:query.includes('GetOrder')?{order:{}}:query.includes('UpdateTracking')
      ?{fulfillmentTrackingInfoUpdateV2:{userErrors:[]}}
      :{fulfillmentCreateV2:{fulfillment:{id:'NEW-FULFILLMENT'},userErrors:[]}}})};
  }};
  const group=(id,state,quantity)=>({node:{id,status:state,lineItems:{edges:[{node:{id:'item-'+id,remainingQuantity:quantity}}]}}});
  const order={displayFulfillmentStatus:status,fulfillments:[{id:'OLD-FULFILLMENT',status:oldStatus,trackingInfo:[{number:'OLD-VOUCHER'}]}],
    fulfillmentOrders:{edges:[group('old','CLOSED',0),group('held','ON_HOLD',2),group('empty','OPEN',0),group('new','OPEN',2)]}};
  return {calls,admin,order};
}
test('new ACS label recreates an unfulfilled order fulfillment using only the new tracking and remaining items',async()=>{
  const f=fixture();
  const result=await syncAcsOrderFulfillment(f.admin,f.order,['NEW-VOUCHER']);
  assert.deepEqual(result,{fulfillmentCreated:true,fulfillmentWarning:null});
  assert.equal(f.calls.length,1);
  const input=f.calls[0].variables.fulfillment;
  assert.deepEqual(input.lineItemsByFulfillmentOrder,[{fulfillmentOrderId:'new',fulfillmentOrderLineItems:[{id:'item-new',quantity:2}]}]);
  assert.deepEqual(input.trackingInfo.numbers,['NEW-VOUCHER']);
  assert.equal(input.notifyCustomer,true);
  assert.doesNotMatch(f.calls[0].query,/UpdateTracking/);
});
test('unfulfilled status takes precedence over historical fulfillment records',async()=>{
  const f=fixture('UNFULFILLED','SUCCESS');
  await syncAcsOrderFulfillment(f.admin,f.order,['NEW']);
  assert.ok(f.calls[0].variables.fulfillment);
  assert.deepEqual(f.calls[0].variables.fulfillment.trackingInfo.numbers,['NEW']);
});
test('an active fulfilled order updates tracking without creating another fulfillment or restoring cancelled tracking',async()=>{
  const f=fixture('FULFILLED');
  f.order.fulfillments.push({id:'ACTIVE',status:'SUCCESS',trackingInfo:[{number:'ACTIVE-VOUCHER'}]});
  assert.deepEqual(await syncAcsOrderFulfillment(f.admin,f.order,['NEW']),{fulfillmentCreated:false,fulfillmentWarning:null});
  assert.equal(f.calls.length,1);
  assert.equal(f.calls[0].variables.fulfillmentId,'ACTIVE');
  assert.deepEqual(f.calls[0].variables.trackingInfoInput.numbers,['ACTIVE-VOUCHER','NEW']);
});
test('missing fulfillable items or Shopify validation errors stay visible without reporting success',async()=>{
  const f=fixture();f.order.fulfillmentOrders.edges=[];
  assert.match((await syncAcsOrderFulfillment(f.admin,f.order,['NEW'])).fulfillmentWarning,/no fulfillable items/);
  assert.equal(f.calls.length,0);
  const g=fixture();g.admin.graphql=async()=>({json:async()=>({data:{fulfillmentCreateV2:{fulfillment:null,userErrors:[{message:'Fulfillment order changed'}]}}})});
  assert.deepEqual(await syncAcsOrderFulfillment(g.admin,g.order,['NEW']),{fulfillmentCreated:false,fulfillmentWarning:'Fulfillment order changed'});
});
test('ACS order query fetches both order and fulfillment status',async()=>{
  const f=fixture();await getAcsOrder(f.admin,'gid://shopify/Order/1');
  assert.match(f.calls[0].query,/displayFulfillmentStatus/);
  assert.match(f.calls[0].query,/fulfillments\(first: 10\)\s*\{\s*id\s*status/);
});
test.after(async()=>rm(dir,{recursive:true,force:true}));
