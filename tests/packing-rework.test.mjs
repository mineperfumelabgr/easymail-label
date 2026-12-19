import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const dir=await mkdtemp(join(tmpdir(),'packing-rework-'));
const mocks={
 'acs-cancellation.server':`export const cancelAcsLabel=async(_,number)=>{globalThis.__rework.calls.push(number);if(globalThis.__rework.fail)throw Error('timeout');return 'Voucher cancelled'};`,
 'geniki.server':`export const genikiLive={authenticate:async()=>'token',cancel:async(_,job)=>globalThis.__rework.calls.push(job)},genikiSandbox=genikiLive;`,
 'db.server':`export default new Proxy({},{get:(_,key)=>globalThis.__rework.db[key]});`,
 'admin-courier.server':`export const orderIds=ids=>{if(!ids.length||ids.length>50||ids.some(id=>!/^gid:\\/\\/shopify\\/Order\\/\\d+$/.test(id)))throw Error('Invalid orders');return ids;};export const courierOrder=async(admin,shop,id)=>{const s=globalThis.__rework;assertShop(shop);return {order:s.order,shipments:s.shipments,environment:'live'};};function assertShop(shop){if(shop!=='shop')throw Error('Foreign shop');}`,
 'acs-create-label.server':`export const adminGraphql=async(admin,query,variables)=>query.includes('ReworkVariants')?({data:{nodes:variables.ids.map(id=>globalThis.__rework.catalog?.find(i=>i.id===id)||null)}}):({data:{order:{lineItems:{pageInfo:{hasNextPage:false},nodes:globalThis.__rework.products}}}});`,
 'admin-courier-print.server':`export const savedVoucherPdf=async(admin,shop,selection)=>{globalThis.__rework.reads.push(selection);if(globalThis.__rework.pdfError)throw Error('Carrier PDF unavailable');return Buffer.from('%PDF-test');};`,
};
await build({stdin:{contents:"export * from './app/services/packing-rework.server.js';export * from './app/services/rework-cancel.server.js';",resolveDir:process.cwd()},outfile:join(dir,'service.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{name:'rework-boundaries',setup(b){b.onResolve({filter:/\/(acs-cancellation\.server|geniki\.server|db\.server|admin-courier\.server|acs-create-label\.server|admin-courier-print\.server)$/},a=>({path:a.path.split('/').pop(),namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path]}));}}]});
const {dispatchNewShipment,planShipment,cancelRework,queueRework,reworkAction,reworkPreview}=await import('file://'+join(dir,'service.mjs'));
const orderId='gid://shopify/Order/123',shipmentId='saved',token='12345678-1234-1234-1234-123456789abc';
function fixture(){
 const s={order:{id:orderId,name:'#WB-123',sourceName:'web',note:'Original instructions'},shipments:[{id:shipmentId,voucher:'VOUCHER',carrier:'ACS',status:'Issued',labels:['VOUCHER']}],products:[{id:'line1',title:'Perfume',quantity:2,variantTitle:'20 ml',variant:{id:'variant1',product:{productType:'EAU DE PARFUM'},barcodes:{nodes:[{value:'0001'}]}}},{id:'line2',title:'Other perfume',quantity:1,variantTitle:'50 ml',variant:{id:'variant2',product:{productType:'EAU DE PARFUM'},barcodes:{nodes:[{value:'0002'}]}}}],tasks:[],pending:[],audits:[],reads:[],clock:0};
 const matches=(row,where)=>Object.entries(where).every(([key,v])=>key==='updatedAt'?row[key]===v:v&&typeof v==='object'&&'in' in v?v.in.includes(row[key]):row[key]===v);
 const table=rows=>({findFirst:async({where})=>rows.find(r=>matches(r,where))||null,findUnique:async({where})=>{const values=Object.values(where)[0];return rows.find(r=>matches(r,values))||null;},create:async({data})=>{const row={id:'row'+(++s.clock),createdAt:new Date(),updatedAt:s.clock,status:'queued',state:'queued',employeeId:null,labels:[],verified:[],...data};rows.push(row);return row;},updateMany:async({where,data})=>{let count=0;for(const row of rows)if(matches(row,where)){Object.assign(row,data,{updatedAt:++s.clock});count++;}return {count};},deleteMany:async({where})=>{const found=rows.filter(r=>matches(r,where));for(const row of found)rows.splice(rows.indexOf(row),1);return {count:found.length};}});
 s.db={packingRework:table(s.tasks),packingStationPending:table(s.pending),packingAudit:{create:async({data})=>{s.audits.push(data);return data;}},$transaction:async fn=>fn(s.db)};
 globalThis.__rework=s;return s;
}
const input=(patch={})=>({orderId,shipmentId,token,confirm:true,same:true,items:[{id:'variant1',quantity:2},{id:'variant2',quantity:1}],note:'Repack carefully',...patch});
const identity={shop:'shop',employee:{id:'employee',name:'Operator'}};
const form=(intent,task,extra={})=>new URLSearchParams({intent,reworkId:task.id,...extra});
async function claimed(s){await queueRework({},'shop',input());const task=s.tasks[0];await reworkAction({},identity,form('reworkClaim',task));return task;}
test('original-order rework snapshots products, notes and exact voucher while reserving the order without issuing or fulfilling',async()=>{
 const s=fixture();await queueRework({},'shop',input());const task=s.tasks[0];assert.equal(task.voucher,'VOUCHER');assert.equal(task.shipmentId,shipmentId);assert.deepEqual(task.items.map(i=>i.quantity),[2,1]);assert.deepEqual(task.items[0].codes,['0001']);assert.match(task.note,/Original instructions.*Repack carefully/s);assert.equal(s.pending[0].message,'ADMIN_REWORK');assert.equal(s.pending[0].employeeId,'__admin_rework__');assert.equal(s.reads.length,0);
 const again=await queueRework({},'shop',input());assert.equal(again.reworkId,task.id);assert.equal(s.tasks.length,1);
});
test('custom products and quantities are validated against the current order, never trusting client descriptions or codes',async()=>{
 const s=fixture();await queueRework({},'shop',input({same:false,items:[{id:'variant1',quantity:1,title:'FORGED',codes:['bad']}]}));assert.equal(s.tasks[0].items[0].title,'Perfume');assert.deepEqual(s.tasks[0].items[0].codes,['0001']);assert.equal(s.tasks[0].items.length,1);
 for(const items of [[],[{id:'foreign',quantity:1}],[{id:'variant1',quantity:101}],[{id:'variant1',quantity:1},{id:'variant1',quantity:1}]]){fixture();await assert.rejects(queueRework({},'shop',input({same:false,items})));}
});
test('a different catalog product is reloaded from Shopify and validated before reaching the station',async()=>{
 const s=fixture(),id='gid://shopify/ProductVariant/999';s.catalog=[{id,title:'100 ml',product:{title:'Replacement fragrance',productType:'EAU DE PARFUM'},barcodes:{nodes:[{value:'0099'}]}}];
 await queueRework({},'shop',input({same:false,items:[{id,quantity:1,title:'FORGED'}]}));assert.equal(s.tasks[0].items[0].title,'Replacement fragrance');assert.deepEqual(s.tasks[0].items[0].codes,['0099']);
 fixture();await assert.rejects(queueRework({},'shop',input({same:false,items:[{id,quantity:1}]})),/no longer available/);
});
test('same-as-original requires the products and quantities still to match the reviewed preview',async()=>{
 const s=fixture();s.products[0].quantity=3;await assert.rejects(queueRework({},'shop',input()),/products changed/);assert.equal(s.tasks.length,0);
});
test('unavailable vouchers, foreign shops and an existing station reservation cannot create rework',async()=>{
 for(const status of ['Cancelled','Superseded']){const s=fixture();s.shipments[0].status=status;await assert.rejects(queueRework({},'shop',input()));assert.equal(s.tasks.length,0);}
 fixture();await assert.rejects(queueRework({},'foreign',input()),/Foreign shop/);
 const s=fixture();s.pending.push({shop:'shop',orderId});await assert.rejects(queueRework({},'shop',input()),/reserved/);assert.equal(s.tasks.length,0);
});
test('claiming is exclusive and prevents a second operator or an operator with another batch taking the task',async()=>{
 const s=fixture();const task=await claimed(s);assert.equal(task.status,'packing');assert.equal(s.pending[0].employeeId,'employee');
 await assert.rejects(reworkAction({}, {...identity,employee:{id:'other',name:'Other'}},form('reworkClaim',task)),/already claimed/);
 await assert.rejects(reworkAction({}, {...identity,employee:{id:'other',name:'Other'}},form('reworkPrint',task)),/another operator|first assigned/);
});
test('product checks and packing checklist are replayed before printing the exact saved voucher',async()=>{
 const s=fixture(),task=await claimed(s);
 await assert.rejects(reworkAction({},identity,form('reworkPrint',task,{checks:'[]',note:task.note,samples:'2',flyer:'yes',wishes:'yes'})),/required products/);assert.equal(s.reads.length,0);
 const checks=[{type:'scan',code:'0001'},{type:'scan',code:'0001'},{type:'scan',code:'0002'}];
 const output=await reworkAction({},identity,form('reworkPrint',task,{checks:JSON.stringify(checks),note:task.note,samples:'2',flyer:'yes',wishes:'yes'}));
 assert.ok(output.pdf);assert.equal(task.status,'label');assert.deepEqual(s.reads,[[{orderId,shipmentId}]]);assert.equal(s.pending[0].state,'label');
 await assert.rejects(reworkAction({},identity,form('reworkScan',task,{barcode:'OTHER'})),/Wrong shipping label/);
 const done=await reworkAction({},identity,form('reworkScan',task,{barcode:'VOUCHER'}));assert.equal(done.completed,true);assert.equal(task.status,'completed');assert.equal(task.openOrderId,null);assert.equal(s.pending.length,0);assert.equal(s.audits.at(-1).action,'completed');assert.equal(s.audits.at(-1).details.rework,true);
});
test('a print retrieval error preserves label state for reprint and never creates another voucher',async()=>{
 const s=fixture(),task=await claimed(s);s.pdfError=true;
 const checks=[{type:'manual',id:'variant1',reason:'missing'},{type:'manual',id:'variant1',reason:'missing'},{type:'manual',id:'variant2',reason:'damaged'}];
 await assert.rejects(reworkAction({},identity,form('reworkPrint',task,{checks:JSON.stringify(checks),note:task.note,samples:'2',flyer:'yes',wishes:'yes'})),/PDF unavailable/);
 assert.equal(task.status,'label');s.pdfError=false;await reworkAction({},identity,form('reworkPrint',task));assert.equal(s.audits.filter(a=>a.action==='product_check').length,1);assert.equal(s.reads.length,2);
});
test('admin withdrawal releases the reservation and stops future operator actions without cancelling the voucher',async()=>{
 const s=fixture(),task=await claimed(s);await queueRework({},'shop',input({cancel:true,reworkId:task.id}));assert.equal(task.status,'cancelled');assert.equal(s.pending.length,0);assert.equal(s.shipments[0].status,'Issued');await assert.rejects(reworkAction({},identity,form('reworkPrint',task)),/unavailable/);
});
test('the linked voucher is rechecked at the station and cannot be replaced silently by a newer one',async()=>{
 const s=fixture(),task=await claimed(s);s.shipments[0].status='Cancelled';s.shipments.push({id:'newer',voucher:'NEW',carrier:'ACS',status:'Issued'});await assert.rejects(reworkAction({},identity,form('reworkPrint',task)),/linked voucher changed/);assert.equal(s.reads.length,0);
});
test.after(async()=>{delete globalThis.__rework;await rm(dir,{recursive:true,force:true});});
for(const workflow of ['replace','reprint','create'])test(workflow+' enforces the correct completion rule and reuses the saved voucher on retry',async()=>{
 const s=fixture();await queueRework({},'shop',input({workflow,items:[]}));
 const t=s.tasks[0];await reworkAction({},identity,form('reworkClaim',t));
 const run=intent=>reworkAction({},identity,form(intent,t));
 await assert.rejects(run('reworkSent'));
 assert.equal((await run('reworkPrint')).printOnly,workflow==='create');
 await run('reworkError');assert.equal(t.printError,true);
 await run('reworkPrint');assert.deepEqual(s.reads,[[{orderId,shipmentId}],[{orderId,shipmentId}]]);
 if(workflow==='create')await run('reworkSent');
 else{
   await assert.rejects(run('reworkSent'));
   const scan=barcode=>reworkAction({},identity,form('reworkScan',t,{barcode}));
   await assert.rejects(scan('OLD'),/Wrong shipping label/);
   assert.equal(t.status,'label');assert.equal(s.pending.length,1);
   await scan('VOUCHER');assert.equal(s.audits.at(-1).action,'completed');
 }
 assert.equal(t.status,'completed');assert.equal(s.pending.length,0);
});
test('already packed skips product checks but requires the right parcel',async()=>{
 const s=fixture(),t=await claimed(s);
 await reworkAction({},identity,form('reworkPrint',t,{packed:'yes'}));
 await assert.rejects(reworkAction({},identity,form('reworkSent',t)));
 await reworkAction({},identity,form('reworkScan',t,{barcode:'VOUCHER'}));assert.equal(t.status,'completed');
});
test('changed order or custom contents cannot skip checks',async()=>{
 for(const same of [true,false]){
 const s=fixture();await queueRework({},'shop',input({same}));const t=s.tasks[0];
 await reworkAction({},identity,form('reworkClaim',t));s.products[0].quantity++;
 await assert.rejects(reworkAction({},identity,form('reworkPrint',t,{packed:'yes'})));assert.equal(s.reads.length,0);
 }
});
async function cancellation(workflow,carrier='ACS',assigned=false){
 const s=fixture();s.calls=[];
 const row=s.shipments[0];
 Object.assign(row,{shop:'shop',carrier,environment:'live',sourceOrderId:orderId,orderId:workflow==='create'?orderId:workflow==='replace'?'replace:abc':'new:abc',jobId:'job-5',preparedBy:'Admin',pickupDate:'2026-12-18'});
 s.db.courierShipment={...s.db.packingRework,findFirst:async()=>row,updateMany:async({data})=>{Object.assign(row,data);return {count:1}}};
 s.db.acsTrackingSnapshot={updateMany:async()=>({count:0})};
 await queueRework({},'shop',input({workflow,same:workflow!=='repack'}));
 const t=s.tasks[0];if(assigned)await reworkAction({},identity,form('reworkClaim',t));
 const cancel=(cancelMode,extra={},who=identity)=>cancelRework({},who,form('reworkCancel',t,{cancelMode,stage:t.status,scope:assigned?'assigned':'queue',voucher:t.voucher,confirmed:'yes',...extra}));
 return {s,t,row,cancel};
}
test('remove only never calls a carrier, including queued reprint and new shipments',async()=>{
 for(const flow of ['reprint','choice','replace','create','repack']){
 const {s,t,row,cancel}=await cancellation(flow);
 if(flow==='reprint')await assert.rejects(cancel('voucher'));
 await cancel('task');assert.equal(s.pending.length,0);assert.equal(t.status,'cancelled');assert.equal(row.status,'Issued');assert.deepEqual(s.calls,[]);
 }
});
for(const flow of ['choice','repack','create','replace'])for(const carrier of ['ACS','Geniki'])test('cancel exact '+carrier+' voucher for '+flow,async()=>{
 const {s,t,row,cancel}=await cancellation(flow,carrier,true);
 if(flow==='choice')await reworkAction({},identity,form('reworkPrint',t,{packed:'yes'}));
 await assert.rejects(cancel('voucher',{confirmed:'no'}));
 await assert.rejects(cancel('voucher',{voucher:'OLD'}));
 await assert.rejects(cancel('voucher',{}, {...identity,employee:{id:'another'}}));
 const results=await Promise.allSettled([cancel('voucher'),cancel('voucher')]);
 assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
 assert.deepEqual(s.calls,[carrier==='ACS'?'VOUCHER':'job-5']);assert.equal(row.status,'Cancelled');assert.equal(t.openOrderId,null);assert.equal(s.pending.length,0);
});
test('original, stale and delivered vouchers cannot be cancelled by a repack',async()=>{
 const {s,row,cancel}=await cancellation('repack');
 row.orderId=orderId;await assert.rejects(cancel('voucher'));row.orderId='new:abc';
 row.status='DELIVERED';await assert.rejects(cancel('voucher'));assert.deepEqual(s.calls,[]);
});
test('uncertain response blocks automatic retry and printing but allows removing the task',async()=>{
 const {s,t,cancel}=await cancellation('choice','ACS',true);s.fail=true;
 assert.equal((await cancel('voucher')).review,true);
 await assert.rejects(cancel('voucher'));await assert.rejects(reworkAction({},identity,form('reworkPrint',t,{packed:'yes'})));
 await cancel('task');assert.equal(s.calls.length,1);assert.equal(s.pending.length,0);
});
test('new shipment rejects existing IDs, missing results and mismatched references; only issued shipment queues once',async()=>{
 const s=fixture(),request=input(),plan=await planShipment({},request);
 const send=result=>dispatchNewShipment({},'shop',request,result,plan);
 await assert.rejects(send({ok:false,shipmentId}));
 await assert.rejects(send({ok:true}));
 await assert.rejects(send({ok:true,shipmentId}));
 const row={...s.shipments[0],sourceOrderId:orderId,orderId:'new:'+token,id:'just-issued',voucher:'NEW',reference:'wrong'};
 s.shipments.push(row);const result={ok:true,shipmentId:row.id};
 await assert.rejects(send(result));assert.equal(s.tasks.length,0);
 row.reference=token;await send(result);await send(result);
 assert.equal(s.tasks.length,1);assert.equal(s.tasks[0].voucher,'NEW');assert.equal(s.tasks[0].workflow,'choice');
});
test('custom quantities are checked before issuance and force repacking',async()=>{
 const s=fixture(),request=input({packing:{same:false,items:[]}});
 await assert.rejects(planShipment({},request));request.packing.items=[{id:'variant1',quantity:1}];
 const plan=await planShipment({},request);
 Object.assign(s.shipments[0],{sourceOrderId:orderId,orderId:'new:'+token,reference:token});
 await dispatchNewShipment({},'shop',request,{ok:true,shipmentId},plan);
 assert.equal(s.tasks[0].workflow,'repack');assert.equal(s.tasks[0].items.length,1);
});
test('customer returns never create a packing task',async()=>{
 const s=fixture();
 await assert.rejects(queueRework({},'shop',input({workflow:'return'})),/only sent to customers/);
 assert.equal(s.tasks.length,0);
 assert.equal(s.pending.length,0);
});
for(const workflow of ['replace','reprint'])test(workflow+' requires each parcel exactly once across retries',async()=>{
 const s=fixture();Object.assign(s.shipments[0],{labels:['VOUCHER','SECOND'],pieces:2});
 await queueRework({},'shop',input({workflow,items:[]}));
 const t=s.tasks[0],run=(intent,barcode='')=>reworkAction({},identity,form(intent,t,{barcode}));
 await run('reworkClaim');await run('reworkPrint');
 assert.equal((await run('reworkScan','SECOND')).completed,false);
 await run('reworkPrint');
 await assert.rejects(run('reworkScan','SECOND'),/already verified/);
 await assert.rejects(run('reworkSent'));
 assert.equal(s.pending.length,1);
 assert.equal((await run('reworkScan','VOUCHER')).completed,true);
 assert.equal(s.pending.length,0);assert.deepEqual(t.verified,['SECOND','VOUCHER']);
});
