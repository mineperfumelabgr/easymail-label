import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'cancelled-voucher-'));
const mocks={
 'db.server':'export default new Proxy({},{get:(_,key)=>globalThis.__cancelled.db[key]});',
 'acs-create-label.server':'export const buildAcsTrackingPayload=()=>({});export const adminGraphql=()=>{}; export const todayYMD=()=>"2026-12-09"; export const createOrReuseAcsLabel=o=>globalThis.__cancelled.issue(o);',
 'geniki.server':'export const genikiLive={};export const genikiSandbox={};export const genikiParcelNumbers=()=>{};export const isCourierTestShop=()=>false;export const genikiJobFromLookup=()=>null;',
 'shopify-order-details.server':'export const withOrderContacts=async()=>({data:{order:globalThis.__cancelled.order}});',
};
await build({entryPoints:['app/services/courier-workspace.server.js'],outfile:join(dir,'issue.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{name:'mock',setup(b){b.onResolve({filter:/\/(db\.server|acs-create-label\.server|geniki\.server|shopify-order-details\.server)$/},a=>({path:a.path.split('/').at(-1),namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path]}));}}]});
const {issue}=await import('file://'+join(dir,'issue.mjs'));
function fixture({cancelledAt=null,metadata=null,active=false,claim=true,archived=false}={}){
 const old={id:'old',orderId:archived?'cancelled:old':'gid://shopify/Order/1',sourceOrderId:archived?'gid://shopify/Order/1':null,status:'Cancelled',voucher:'OLD',carrier:'ACS',reference:'old-reference'};
 const calls=[],rows=[old];
 const f={calls,rows,order:{id:'gid://shopify/Order/1',name:'#WB-5050',cancelledAt,displayFulfillmentStatus:'UNFULFILLED',shippingAddress:{name:'Customer',countryCodeV2:'GR'},acs:metadata?{value:metadata}:null,totalOutstandingSet:{shopMoney:{amount:'0'}},tags:[],fulfillments:[],fulfillmentOrders:{nodes:[],pageInfo:{hasNextPage:false}}},
 db:{packingStationPending:{findUnique:async()=>null},courierShipment:{findUnique:async()=>archived?null:old,findFirst:async({where})=>where.status==='Cancelled'?old:active?{id:'active',voucher:'ACTIVE'}:null,
 updateMany:async({data})=>{if(claim)Object.assign(old,data);return {count:claim?1:0};},
 create:async({data})=>{const r={id:'new',...data};rows.push(r);return r;},
 update:async({where,data})=>{const r=rows.find(r=>r.id===where.id);Object.assign(r,data);return r;}}},
 issue:async options=>{calls.push(options);return {voucherNumber:'NEW',shipmentNumbers:['NEW'],message:'Issued'};}};
 globalThis.__cancelled=f;return f;
}
test('cancelled voucher is archived, then a new ACS request is allowed on the still-open order',async()=>{
 const f=fixture();const result=await issue({},'shop','gid://shopify/Order/1','ACS',1);
 assert.equal(result.voucher,'NEW');assert.equal(f.calls.length,1);assert.equal(f.calls[0].forceNew,true);
 assert.equal(f.rows[0].status,'Cancelled');assert.equal(f.rows[0].voucher,'OLD');assert.equal(f.rows[0].orderId,'cancelled:old');assert.equal(f.rows[0].sourceOrderId,'gid://shopify/Order/1');assert.equal(f.rows[1].orderId,'gid://shopify/Order/1');
});
test('a genuinely cancelled Shopify order is still rejected without touching history or carrier',async()=>{
 const f=fixture({cancelledAt:'2026-12-09'});await assert.rejects(issue({},'shop','gid://shopify/Order/1','ACS',1),/cannot be shipped/);assert.equal(f.calls.length,0);assert.equal(f.rows[0].orderId,'gid://shopify/Order/1');
});
test('an existing active voucher or changed record prevents duplicate issuance',async()=>{
 for(const options of [{active:true},{claim:false}]){const f=fixture(options);await assert.rejects(issue({},'shop','gid://shopify/Order/1','ACS',1),/active voucher|changed/);assert.equal(f.calls.length,0);}
});
test('unrelated current ACS tracking is not overwritten',async()=>{
 const f=fixture({metadata:'OTHER'});await assert.rejects(issue({},'shop','gid://shopify/Order/1','ACS',1),/different ACS voucher/);assert.equal(f.calls.length,0);
});
test('a retry after archival cannot reuse stale metadata for the cancelled voucher',async()=>{
 const f=fixture({metadata:'OLD',archived:true});await issue({},'shop','gid://shopify/Order/1','ACS',1);assert.equal(f.calls[0].forceNew,true);assert.equal(f.rows[0].voucher,'OLD');
});
test.after(async()=>{delete globalThis.__cancelled;await rm(dir,{recursive:true,force:true});});
