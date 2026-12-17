import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {PDFDocument} from 'pdf-lib';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
const dir=await mkdtemp(join(tmpdir(),'admin-result-print-'));
const pdf=await PDFDocument.create();pdf.addPage([288,432]);const bytes=Buffer.from(await pdf.save());
const state={rows:[],calls:[],bytes};globalThis.__printResult=state;
await build({entryPoints:['app/services/admin-courier-print.server.js'],outfile:join(dir,'pdf.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{name:'read-only-boundaries',setup(b){b.onResolve({filter:/\/(admin-courier\.server|acs\.server|geniki\.server)$/},a=>({path:a.path.split('/').pop(),namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='admin-courier.server'?`export const orderIds=ids=>{if(!ids.length||ids.length>50)throw Error('Invalid selection');return ids;};export const courierOrder=async(admin,shop,id)=>{globalThis.__printResult.calls.push(['order',shop,id]);return {shipments:globalThis.__printResult.rows};};`:a.path==='acs.server'?`export const printAcsVoucher=async(number)=>{globalThis.__printResult.calls.push(['print',number]);return globalThis.__printResult.read?globalThis.__printResult.read('print','ACS',number):globalThis.__printResult.bytes;};export const extractPdfBytesFromAcsResponse=x=>x;`:`const client=environment=>({authenticate:async()=>{const s=globalThis.__printResult;s.calls.push(['auth',environment]);return s.authenticate?s.authenticate(environment):environment+'-key';},pdf:async(key,number)=>{const s=globalThis.__printResult;s.calls.push(['print',number]);return s.read?s.read('print',environment,number,key):s.bytes;},returnPdf:async(key,serial)=>{const s=globalThis.__printResult;s.calls.push(['return',serial]);return s.read?s.read('return',environment,serial,key):s.bytes;}});export const genikiLive=client('live');export const genikiSandbox=client('test');`}));}}]});
const {savedVoucherPdf}=await import('file://'+join(dir,'pdf.mjs'));
test('saved-voucher print uses exact issued IDs, merges every parcel and does not issue shipments',async()=>{
 state.calls=[];state.rows=[{id:'one',carrier:'ACS',voucher:'ACS-1',status:'Ready for pickup'},{id:'two',carrier:'Geniki',voucher:'GEN-1',labels:['GEN-1','GEN-2'],status:'Ready for pickup'}];
 const output=await savedVoucherPdf({},'shop',[{orderId:'order1',shipmentId:'one'},{orderId:'order2',shipmentId:'two'}]);
 assert.equal((await PDFDocument.load(output)).getPageCount(),3);
 assert.deepEqual(state.calls.filter(c=>c[0]==='print').map(c=>c[1]),['ACS-1','GEN-1','GEN-2']);
 assert.ok(state.calls.filter(c=>c[0]==='order').every(c=>c[1]==='shop'));
});
test('cancelled or unrelated voucher cannot be printed through the result link',async()=>{
 state.calls=[];state.rows=[{id:'one',carrier:'ACS',voucher:'OLD',status:'Cancelled'}];
 for(const shipmentId of ['one','foreign'])await assert.rejects(savedVoucherPdf({},'shop',[{orderId:'order1',shipmentId}]),/unavailable/);
 assert.equal(state.calls.filter(c=>c[0]==='print').length,0);
});
test('Geniki return result prints the stored coupon rather than the outbound voucher',async()=>{
 state.calls=[];state.rows=[{id:'one',carrier:'Geniki',voucher:'OUT',returnSerial:'RETURN',status:'Ready for pickup'}];
 await savedVoucherPdf({},'shop',[{orderId:'order1',shipmentId:'one',returnCoupon:true}]);
 assert.deepEqual(state.calls.filter(c=>c[0]!=='order'&&c[0]!=='auth'),[['return','RETURN']]);
});
async function tick(){await new Promise(setImmediate);}
async function until(predicate){for(let i=0;i<100&&!predicate();i++)await tick();assert.ok(predicate(),'Expected asynchronous work to advance');}
function acsRows(count){return Array.from({length:count},(_,i)=>({id:'s'+i,carrier:'ACS',voucher:'V'+i,status:'Issued'}));}
function chosen(rows){return rows.map((r,i)=>({orderId:'order'+i,shipmentId:r.id}));}
test.afterEach(()=>{state.read=undefined;state.authenticate=undefined;});
test('parallel downloads are limited to three and merged in selection order despite reversed completion',async()=>{
 state.calls=[];state.rows=acsRows(6);
 const pages=await Promise.all(state.rows.map(async(_,i)=>{const d=await PDFDocument.create();d.addPage([101+i,200]);return Buffer.from(await d.save());}));
 const pending=new Map(),starts=[],finished=[];let active=0,peak=0;
 state.read=async(kind,env,number)=>{starts.push(number);active++;peak=Math.max(peak,active);await new Promise(resolve=>pending.set(number,resolve));active--;finished.push(number);return pages[Number(number.slice(1))];};
 const work=savedVoucherPdf({},'shop',chosen(state.rows));
 await until(()=>starts.length===3);assert.equal(active,3);
 while(finished.length<6){
  await until(()=>pending.size>0);
  const [number,release]=[...pending].at(-1);pending.delete(number);release();await tick();
 }
 const output=await PDFDocument.load(await work);
 assert.equal(peak,3);assert.notDeepEqual(finished,starts);
 assert.deepEqual(output.getPages().map(p=>p.getWidth()),[101,102,103,104,105,106]);
});
test('one Geniki authentication per environment per request, shared by parcels and returns without cross-request reuse',async()=>{
 state.calls=[];state.rows=[{id:'one',carrier:'Geniki',environment:'live',voucher:'G1',labels:['G1','G1B'],returnSerial:'R1',status:'Issued'},{id:'two',carrier:'Geniki',environment:'live',voucher:'G2',status:'Issued'},{id:'test',carrier:'Geniki',environment:'test',voucher:'TEST',status:'Issued'}];
 state.authenticate=async env=>{await tick();return env+'-key';};
 const reads=[];state.read=async(kind,env,number,key)=>{assert.equal(key,env+'-key');reads.push([kind,env,number]);return bytes;};
 const selection=[{orderId:'same',shipmentId:'one'},{orderId:'same',shipmentId:'one',returnCoupon:true},{orderId:'second',shipmentId:'two'},{orderId:'sandbox',shipmentId:'test'}];
 const output=await savedVoucherPdf({},'shop',selection);
 assert.equal((await PDFDocument.load(output)).getPageCount(),5);
 assert.deepEqual(state.calls.filter(c=>c[0]==='auth').map(c=>c[1]).sort(),['live','test']);
 assert.equal(state.calls.filter(c=>c[0]==='order'&&c[2]==='same').length,1);
 assert.ok(reads.some(c=>c[0]==='return'&&c[2]==='R1'));
 await savedVoucherPdf({},'another-shop',selection);
 assert.deepEqual(state.calls.filter(c=>c[0]==='auth').map(c=>c[1]).sort(),['live','live','test','test']);
});
test('a later invalid voucher blocks the entire selection before any carrier authentication or PDF read',async()=>{
 for(const invalid of [{id:'bad',carrier:'ACS',voucher:'OLD',status:'Cancelled'},{id:'bad',carrier:'ACS',voucher:'OLD',status:'Superseded'},{id:'other',carrier:'ACS',voucher:'OTHER',status:'Issued'}]){
  state.calls=[];state.rows=[...acsRows(1),invalid];
  await assert.rejects(savedVoucherPdf({},'shop',[{orderId:'first',shipmentId:'s0'},{orderId:'second',shipmentId:'bad'}]),/unavailable/);
  assert.ok(state.calls.every(c=>c[0]==='order'));
 }
});
test('a failed download stops queued reads, drains in-flight reads and never returns a partial PDF',async()=>{
 state.calls=[];state.rows=acsRows(5);const pending=new Map();let settled=false;
 state.read=(kind,env,number)=>new Promise((resolve,reject)=>pending.set(number,{resolve,reject}));
 const work=savedVoucherPdf({},'shop',chosen(state.rows)).then(()=>{settled=true;throw Error('Partial PDF returned');},e=>{settled=true;return e;});
 await until(()=>pending.size===3);pending.get('V0').reject(Error('Carrier offline'));await tick();
 assert.equal(settled,false,'wait for in-flight reads to settle');
 assert.equal(state.calls.filter(c=>c[0]==='print').length,3,'no queued voucher requested after failure');
 pending.get('V1').resolve(bytes);pending.get('V2').resolve(bytes);
 assert.match((await work).message,/Carrier offline/);
 assert.equal(state.calls.filter(c=>c[0]==='print').length,3);
});
test('corrupt or empty PDFs fail the whole batch instead of silently omitting a label',async()=>{
 for(const bad of [Buffer.from('not a PDF'),Buffer.from(await (await PDFDocument.create()).save({addDefaultPage:false}))]){
  state.calls=[];state.rows=acsRows(2);state.read=async(kind,env,number)=>number==='V1'?bad:bytes;
  await assert.rejects(savedVoucherPdf({},'shop',chosen(state.rows)));
 }
});
test('a Geniki shipment with an empty parcel list still prints its master voucher',async()=>{
 state.calls=[];state.rows=[{id:'one',carrier:'Geniki',environment:'live',voucher:'MASTER',labels:[],status:'Issued'}];
 const output=await savedVoucherPdf({},'shop',[{orderId:'order',shipmentId:'one'}]);
 assert.equal((await PDFDocument.load(output)).getPageCount(),1);
 assert.deepEqual(state.calls.filter(c=>c[0]==='print'),[['print','MASTER']]);
});
test('Geniki authentication failures are shared and cannot trigger PDF reads or a partial result',async()=>{
 state.calls=[];state.rows=Array.from({length:5},(_,i)=>({id:'g'+i,carrier:'Geniki',environment:'live',voucher:'G'+i,status:'Issued'}));
 state.authenticate=async()=>{await tick();throw Error('Authentication refused');};
 await assert.rejects(savedVoucherPdf({},'shop',chosen(state.rows)),/Authentication refused/);
 assert.equal(state.calls.filter(c=>c[0]==='auth').length,1);
 assert.equal(state.calls.filter(c=>c[0]==='print').length,0);
});
await build({entryPoints:['extensions/admin-courier/src/Action.tsx'],outfile:join(dir,'ui.mjs'),bundle:true,format:'esm',platform:'node',jsx:'automatic',jsxImportSource:'preact',plugins:[{name:'ui',setup(b){b.onResolve({filter:/^(preact(?:\/.*)?|@shopify\/ui-extensions\/preact|\.\/api)$/},a=>({path:a.path,namespace:'ui'}));b.onLoad({filter:/.*/,namespace:'ui'},a=>({contents:a.path==='preact'?'export const render=node=>{globalThis.__resultUI.root=node;};':a.path==='preact/hooks'?`export const useState=initial=>{const g=globalThis.__resultUI,i=g.index++;if(!(i in g.values))g.values[i]=initial;return [g.values[i],v=>g.values[i]=typeof v==='function'?v(g.values[i]):v];};export const useEffect=fn=>{if(!globalThis.__resultUI.seen){globalThis.__resultUI.effect=fn;globalThis.__resultUI.seen=true;}};`:a.path==='preact/jsx-runtime'?`export const Fragment='fragment';export const jsx=(type,props)=>({type,props});export const jsxs=jsx;`:a.path==='./api'?`export const preview=async()=>globalThis.__resultUI.fixture;export const call=(path,input)=>globalThis.__resultUI.call(path,input);`:'export {};'}));}}]});
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return [];if(typeof node.type==='function')return nodes(node.type(node.props));return [node,...nodes(node.props?.children)];}
const text=node=>Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):node==null?'':String(node);
test('batch result print link includes successful vouchers and retains them across retry of failed orders',async()=>{
 const calls=[];
 globalThis.document={body:{}};
 const fixture={date:'2026-12-16',employees:[{id:'emp',name:'Employee'}],orders:[1,2].map(n=>({id:'o'+n,name:'#'+n,country:'GR',status:'UNFULFILLED',courier:'ACS',cod:0,token:'token'+n,fulfillments:[{id:'fulfillment',numbers:[]}],shipments:[]}))};
 const g=globalThis.__resultUI={values:[],index:0,seen:false,fixture,call:async(path,input)=>{calls.push(input.orderId);if(input.orderId==='o2'&&calls.filter(id=>id==='o2').length===1)throw Error('Refused');return {ok:true,message:'Ready',shipmentId:'issued-'+input.orderId};}};
 const {default:mount}=await import('file://'+join(dir,'ui.mjs'));mount();
 const render=()=>{g.index=0;return nodes(g.root.type());};
 render();g.effect();await new Promise(setImmediate);let tree=render();
 tree.find(n=>n.type==='s-select'&&n.props.label==='Action').props.onChange({currentTarget:{value:'additional'}});tree=render();
 assert.equal(tree.filter(n=>n.type==='s-button'&&n.props.href?.startsWith('app:/app/admin-voucher-print')).length,0);
 tree.find(n=>n.type==='s-select'&&n.props.label==='Prepared by').props.onChange({currentTarget:{value:'emp'}});tree=render();
 tree.find(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Confirm ')).props.onChange({currentTarget:{checked:true}});tree=render();
 await tree.find(n=>n.props?.slot==='primary-action').props.onClick();tree=render();
 const selection=()=>JSON.parse(new URL(tree.find(n=>n.type==='s-button'&&n.props.href?.startsWith('app:/app/admin-voucher-print')).props.href).searchParams.get('selection'));
 assert.deepEqual(selection(),[{orderId:'o1',shipmentId:'issued-o1',returnCoupon:false}]);
 tree.find(n=>n.type==='s-button'&&text(n).startsWith('Review and retry')).props.onClick();tree=render();
 assert.equal(selection().length,1);
 tree.find(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Confirm ')).props.onChange({currentTarget:{checked:true}});tree=render();
 await tree.find(n=>n.props?.slot==='primary-action').props.onClick();tree=render();
 assert.deepEqual(calls,['o1','o2','o2']);assert.equal(selection().length,2);
});
test('Print voucher requires existing-voucher confirmation and creates only missing vouchers in a compact mixed batch',async()=>{
 const calls=[];
 const fixture={date:'2026-12-16',employees:[{id:'emp',name:'Employee'}],orders:[1,2].map(n=>({id:'o'+n,name:'#'+n,country:'GR',status:n===1?'FULFILLED':'UNFULFILLED',courier:'ACS',cod:0,token:'token'+n,fulfillments:[],shipments:n===1?[{id:'saved',carrier:'ACS',voucher:'OLD',active:true,status:'Issued'}]:[]}))};
 const g=globalThis.__resultUI={values:[],index:0,seen:false,fixture,call:async(path,input)=>{calls.push(input);return {ok:true,message:'Ready',shipmentId:'new'};}};
 const {Actions}=await import('file://'+join(dir,'ui.mjs'));
 const render=()=>{g.index=0;return nodes(Actions({printMode:true}));};
 render();g.effect();await new Promise(setImmediate);let tree=render();
 const button=()=>tree.find(n=>n.type==='s-button'&&text(n).startsWith('Prepare vouchers'));
 assert.equal(tree[0].type,'s-admin-print-action');assert.equal(tree[0].props.src,undefined);
 assert.equal(tree.filter(n=>n.type==='s-select'&&n.props.label==='Courier').length,0,'batch rows start collapsed');
 tree.find(n=>n.type==='s-select'&&n.props.label==='Prepared by').props.onChange({currentTarget:{value:'emp'}});tree=render();
 tree.find(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Confirm ')).props.onChange({currentTarget:{checked:true}});tree=render();
 assert.equal(button().props.disabled,true,'global confirmation cannot bypass the existing voucher warning');
 tree.find(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Voucher already exists')).props.onChange({currentTarget:{checked:true}});tree=render();
 tree.find(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Confirm ')).props.onChange({currentTarget:{checked:true}});tree=render();
 assert.equal(button().props.disabled,false);await button().props.onClick();tree=render();
 assert.deepEqual(calls.map(c=>[c.orderId,c.operation]),[['o2','create']]);
 const selection=JSON.parse(new URL(tree[0].props.src,'https://app.test').searchParams.get('selection'));
 assert.deepEqual(selection,[{orderId:'o1',shipmentId:'saved',returnCoupon:false},{orderId:'o2',shipmentId:'new',returnCoupon:false}]);
 const descriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator');
 try{
  Object.defineProperty(globalThis,'navigator',{value:{userAgent:'Android Redmi Pad SE'},configurable:true});tree=render();
  assert.equal(tree[0].props.src,undefined,'Android must not get stuck in the native PDF preview');
  const link=tree.find(n=>n.type==='s-button'&&n.props.href?.startsWith('app:/app/admin-voucher-print'));
  assert.ok(link,'Android still opens the exact saved voucher selection inside the app');
  assert.deepEqual(JSON.parse(new URL(link.props.href).searchParams.get('selection')),selection);
 }finally{Object.defineProperty(globalThis,'navigator',descriptor);}

});
async function actionHarness(call){
 globalThis.document={body:{}};
 const fixture={date:'2026-12-17',employees:[{id:'emp',name:'Employee'}],orders:[{id:'o1',name:'#WB-1',country:'GR',status:'FULFILLED',courier:'ACS',cod:0,token:'issue-token',fulfillments:[{id:'fulfillment',numbers:['OLD']}],shipments:[{id:'old',carrier:'ACS',voucher:'OLD',active:true,status:'Issued'}]}]};
 const g=globalThis.__resultUI={values:[],index:0,seen:false,fixture,call};
 const {default:mount}=await import('file://'+join(dir,'ui.mjs'));mount();
 const render=()=>{g.index=0;return nodes(g.root.type());};
 render();g.effect();await new Promise(setImmediate);return {g,render};
}
const reworkData=shipmentId=>({orders:[{orderId:'o1',name:'#WB-1',shipmentId,voucher:shipmentId==='old'?'OLD':'NEW',carrier:'ACS',token:'request-token',items:[{id:'variant',title:'Perfume',variantTitle:'20 ml',quantity:1}]}]});
test('existing voucher offers direct Reprint here or Send to Packing Station without a reprint confirmation or issuance',async()=>{
 const calls=[];let resolvePost;
 const {render}=await actionHarness(async(path,input)=>{calls.push({path,input});return input?new Promise(resolve=>{resolvePost=resolve;}):reworkData('old');});
 let tree=render();const primary=()=>tree.find(n=>n.props?.slot==='primary-action');
 assert.match(text(primary()),/Reprint here/);assert.equal(primary().props.disabled,false);
 assert.deepEqual(JSON.parse(new URL(primary().props.href).searchParams.get('selection')),[{orderId:'o1',shipmentId:'old',returnCoupon:false}]);
 assert.ok(!tree.some(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Confirm ')));
 await tree.find(n=>n.type==='s-button'&&text(n)==='Send to Packing Station').props.onClick();tree=render();
 const request=tree.find(n=>n.type==='s-button'&&text(n)==='Confirm · Send to Packing Station').props.onClick();tree=render();
 assert.equal(primary().props.disabled,true,'cannot navigate to print while the packing request is in flight');
 assert.equal(tree.find(n=>n.props?.slot==='secondary-actions').props.disabled,true,'cannot close while sending');
 resolvePost({ok:true,message:'Sent to Packing Station'});await request;tree=render();
 assert.equal(calls.filter(c=>c.input).length,1);assert.equal(calls[1].path,'/api/admin-rework');assert.equal(calls[1].input.shipmentId,'old');
 assert.ok(!calls.some(c=>c.path==='/api/admin-courier'),'sending never generates a voucher');
 assert.ok(tree.some(n=>n.type==='s-banner'&&text(n).includes('Sent to Packing Station')));
});
test('new voucher must be generated before offering destinations, and both destinations use the newly returned voucher id',async()=>{
 const calls=[];
 const {render}=await actionHarness(async(path,input)=>{calls.push({path,input});if(path==='/api/admin-courier')return {ok:true,message:'New voucher generated',shipmentId:'new'};return input?{ok:true,message:'Sent to Packing Station'}:reworkData('new');});
 let tree=render();tree.find(n=>n.type==='s-select'&&n.props.label==='Action').props.onChange({currentTarget:{value:'additional'}});tree=render();
 assert.ok(!tree.some(n=>n.type==='s-button'&&text(n)==='Send to Packing Station'),'old voucher must not be sent while preparing a new one');
 assert.ok(!tree.some(n=>n.props?.href?.startsWith('app:/app/admin-voucher-print')));
 tree.find(n=>n.type==='s-select'&&n.props.label==='Prepared by').props.onChange({currentTarget:{value:'emp'}});tree=render();
 tree.find(n=>n.type==='s-checkbox'&&n.props.label.startsWith('Confirm Generate new voucher')).props.onChange({currentTarget:{checked:true}});tree=render();
 const generate=tree.find(n=>n.props?.slot==='primary-action');assert.match(text(generate),/Generate new voucher/);await generate.props.onClick();tree=render();
 assert.deepEqual(calls.map(c=>c.path),['/api/admin-courier'],'generation does not open or fetch any PDF');
 const print=tree.find(n=>n.props?.slot==='primary-action');assert.match(text(print),/Print here/);assert.equal(JSON.parse(new URL(print.props.href).searchParams.get('selection'))[0].shipmentId,'new');
 await tree.find(n=>n.type==='s-button'&&text(n)==='Send to Packing Station').props.onClick();tree=render();
 assert.equal(JSON.parse(new URL(calls[1].path,'https://app.test').searchParams.get('selection'))[0].shipmentId,'new');
 await tree.find(n=>n.type==='s-button'&&text(n)==='Confirm · Send to Packing Station').props.onClick();
 assert.equal(calls[2].path,'/api/admin-rework');assert.equal(calls[2].input.shipmentId,'new');
 assert.equal(calls.filter(c=>c.path==='/api/admin-courier').length,1,'no repeat issuance after sending');
});
test.after(async()=>{delete globalThis.__printResult;delete globalThis.__resultUI;delete globalThis.document;await rm(dir,{recursive:true,force:true});});
