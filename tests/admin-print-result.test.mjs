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
await build({entryPoints:['app/services/admin-courier-print.server.js'],outfile:join(dir,'pdf.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{name:'read-only-boundaries',setup(b){b.onResolve({filter:/\/(admin-courier\.server|acs\.server|geniki\.server)$/},a=>({path:a.path.split('/').pop(),namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:a.path==='admin-courier.server'?`export const orderIds=ids=>{if(!ids.length||ids.length>50)throw Error('Invalid selection');return ids;};export const courierOrder=async(admin,shop,id)=>{globalThis.__printResult.calls.push(['order',shop,id]);return {shipments:globalThis.__printResult.rows};};`:a.path==='acs.server'?`export const printAcsVoucher=async(number)=>{globalThis.__printResult.calls.push(['print',number]);return globalThis.__printResult.bytes;};export const extractPdfBytesFromAcsResponse=x=>x;`:`export const genikiLive={authenticate:async()=>'key',pdf:async(key,number)=>{globalThis.__printResult.calls.push(['print',number]);return globalThis.__printResult.bytes;},returnPdf:async(key,serial)=>{globalThis.__printResult.calls.push(['return',serial]);return globalThis.__printResult.bytes;}};export const genikiSandbox=genikiLive;`}));}}]});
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
 assert.deepEqual(state.calls.filter(c=>c[0]!=='order'),[['return','RETURN']]);
});
await build({entryPoints:['extensions/admin-courier/src/Action.tsx'],outfile:join(dir,'ui.mjs'),bundle:true,format:'esm',platform:'node',jsx:'automatic',jsxImportSource:'preact',plugins:[{name:'ui',setup(b){b.onResolve({filter:/^(preact(?:\/.*)?|@shopify\/ui-extensions\/preact|\.\/api)$/},a=>({path:a.path,namespace:'ui'}));b.onLoad({filter:/.*/,namespace:'ui'},a=>({contents:a.path==='preact'?'export const render=node=>{globalThis.__resultUI.root=node;};':a.path==='preact/hooks'?`export const useState=initial=>{const g=globalThis.__resultUI,i=g.index++;if(!(i in g.values))g.values[i]=initial;return [g.values[i],v=>g.values[i]=typeof v==='function'?v(g.values[i]):v];};export const useEffect=fn=>{if(!globalThis.__resultUI.seen){globalThis.__resultUI.effect=fn;globalThis.__resultUI.seen=true;}};`:a.path==='preact/jsx-runtime'?`export const Fragment='fragment';export const jsx=(type,props)=>({type,props});export const jsxs=jsx;`:a.path==='./api'?`export const preview=async()=>globalThis.__resultUI.fixture;export const call=(path,input)=>globalThis.__resultUI.call(path,input);`:'export {};'}));}}]});
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return [];return [node,...nodes(node.props?.children)];}
const text=node=>Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):node==null?'':String(node);
test('batch result print link includes successful vouchers and retains them across retry of failed orders',async()=>{
 const calls=[];
 globalThis.document={body:{}};
 const fixture={date:'2026-12-16',employees:[{id:'emp',name:'Employee'}],orders:[1,2].map(n=>({id:'o'+n,name:'#'+n,country:'GR',status:'UNFULFILLED',courier:'ACS',cod:0,token:'token'+n,fulfillments:[],shipments:[]}))};
 const g=globalThis.__resultUI={values:[],index:0,seen:false,fixture,call:async(path,input)=>{calls.push(input.orderId);if(input.orderId==='o2'&&calls.filter(id=>id==='o2').length===1)throw Error('Refused');return {ok:true,message:'Ready',shipmentId:'issued-'+input.orderId};}};
 const {default:mount}=await import('file://'+join(dir,'ui.mjs'));mount();
 const render=()=>{g.index=0;return nodes(g.root.type());};
 render();g.effect();await new Promise(setImmediate);let tree=render();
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
test.after(async()=>{delete globalThis.__printResult;delete globalThis.__resultUI;delete globalThis.document;await rm(dir,{recursive:true,force:true});});
