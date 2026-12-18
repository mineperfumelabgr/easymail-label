import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm,mkdir} from 'node:fs/promises';
import {join} from 'node:path';
await mkdir('node_modules/.cache',{recursive:true});
const dir=await mkdtemp(join(process.cwd(),'node_modules/.cache/packing-entry-'));
const mocks={
 'db.server':`export default {};`,
 'packing-access.server':`export const validPin=()=>false,pinHash=()=>null,pinKey=()=>null,setEmployeePin=()=>null,disableEmployeePacking=()=>null;export const noStoreHeaders=()=>({'Cache-Control':'private, no-store'});export const checkOrigin=request=>{if(request.headers.get('Origin')!=='https://app.test')throw new Response('Forbidden',{status:403});};export const deviceFor=async()=>globalThis.__packingEntry.device;export const packingIdentity=async()=>globalThis.__packingEntry.identity;export const packingAdmin=async identity=>({shop:identity.shop});export const redeemPairing=()=>{throw Error('Pairing must not run');};export const loginPacking=()=>{throw Error('Login must not run');};export const lockPacking=()=>{};`,
 'rework-cancel.server':`export const cancelRework=async(admin,identity,form)=>{globalThis.__packingEntry.calls.push(['rework',admin.shop,identity.employee.id,Object.fromEntries(form)]);return {accepted:true};};`,
 'packing-rework.server':`export const loadReworks=()=>[];export const reworkAction=async(admin,identity,form)=>{globalThis.__packingEntry.calls.push(['rework',admin.shop,identity.employee.id,Object.fromEntries(form)]);return {accepted:true};};`,
 'packing-station.server':`export const packingOrder=()=>null,packingLines=()=>[];export const packingToday=()=> '2026-12-17';export const packingAction=async(admin,shop,form,options)=>{globalThis.__packingEntry.calls.push(['packing',shop,Object.fromEntries(form),options]);return {accepted:true};};`,
 'packing-operations.server':`export const loadOverview=()=>({});export const loadHandover=()=>({});export const loadHistory=()=>[];export const operationsAction=async(admin,identity,form)=>{globalThis.__packingEntry.calls.push(['operations',identity.shop]);return {accepted:true};};`,
 'packing-page.server':`export const loadPackingPage=()=>({});`,
};
await build({entryPoints:['app/routes/packing.jsx'],outfile:join(dir,'route.mjs'),bundle:true,format:'esm',platform:'node',packages:'external',jsx:'automatic',plugins:[{name:'packing-entry',setup(b){b.onResolve({filter:/\/(db\.server|packing-access\.server|rework-cancel\.server|packing-rework\.server|packing-station\.server|packing-operations\.server|packing-page\.server)$/},a=>({path:a.path.split('/').pop(),namespace:'mock'}));b.onResolve({filter:/\/(bluetooth-printer\.client|PrinterPanel|PackingReworks|PackingStation|PackingOperations)$/},()=>({path:'ui',namespace:'mock'}));b.onResolve({filter:/\.css$/},()=>({path:'css',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:mocks[a.path]||(a.path==='ui'?`export const supported=()=>false,isAndroid=()=>false,warmPrinter=()=>{};export const OperationsNav=()=>null;export const PrinterPanel=()=>null;export const PackingReworks=()=>null;export default ()=>null;`:'export {};')}));}}]});
const {action}=await import('file://'+join(dir,'route.mjs'));
const request=(intent,origin='https://app.test')=>new Request('https://app.test/packing.data?view=rework',{method:'POST',headers:{Origin:origin},body:new URLSearchParams({intent,reworkId:'request1',employee:'forged',shop:'foreign'})});
test.beforeEach(()=>{globalThis.__packingEntry={device:{id:'device'},identity:{shop:'shop',employee:{id:'operator',name:'Operator'}},calls:[]};});
test('all seven rework commands pass the route allowlist and use the authenticated operator without invoking ordinary issuance',async()=>{
 for(const intent of ['reworkClaim','reworkRelease','reworkPrint','reworkScan','reworkSent','reworkError','reworkCancel']){
  const result=await action({request:request(intent)});assert.equal(result.data.accepted,true);
  const call=globalThis.__packingEntry.calls.at(-1);assert.equal(call[0],'rework');assert.equal(call[1],'shop');assert.equal(call[2],'operator');assert.equal(call[3].employee,'operator');assert.equal(call[3].intent,intent);
 }
 assert.equal(globalThis.__packingEntry.calls.length,7);
});
test('unknown rework-prefixed commands stay blocked at the route boundary',async()=>{
 const result=await action({request:request('reworkDeleteEverything')});assert.equal(result.init.status,400);assert.equal(globalThis.__packingEntry.calls.length,0);
});
test('device or employee session loss cannot execute rework, and origin validation still applies',async()=>{
 globalThis.__packingEntry.identity=null;const result=await action({request:request('reworkClaim')});assert.equal(result.status,302);assert.equal(globalThis.__packingEntry.calls.length,0);
 await assert.rejects(action({request:request('reworkClaim','https://foreign.test')}),e=>e.status===403);
});
test('ordinary packing keeps its deferred fulfillment path',async()=>{
 await action({request:request('complete')});const call=globalThis.__packingEntry.calls[0];assert.equal(call[0],'packing');assert.deepEqual(call[3],{defer:true});
});
await build({entryPoints:['app/hooks/usePackingSessionRestore.js'],outfile:join(dir,'hook.mjs'),bundle:true,format:'esm',platform:'node',plugins:[{name:'hook',setup(b){b.onResolve({filter:/^react$/},()=>({path:'hooks',namespace:'mock'}));b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`export const useRef=initial=>{const g=globalThis.__restoreUI,i=g.index++;return g.values[i]??={current:initial};};export const useState=initial=>{const g=globalThis.__restoreUI,i=g.index++;if(!(i in g.values))g.values[i]=initial;return [g.values[i],v=>{g.values[i]=v;}];};export const useEffect=fn=>{globalThis.__restoreUI.effect=fn;};`}));}}]});
const {usePackingSessionRestore}=await import('file://'+join(dir,'hook.mjs'));
const hook=(mode,revalidate)=>{globalThis.__restoreUI.index=0;return usePackingSessionRestore(mode,revalidate);};
test('cold launch rechecks saved authorization once before showing pairing, including effect remounts',async()=>{
 globalThis.__restoreUI={index:0,values:[]};let calls=0,resolve;
 const revalidate=()=>{calls++;return new Promise(done=>{resolve=done;});};
 assert.equal(hook('pair',revalidate),true);const cleanup=globalThis.__restoreUI.effect();cleanup();globalThis.__restoreUI.effect();await new Promise(setImmediate);assert.equal(calls,1);
 resolve();await new Promise(setImmediate);assert.equal(hook('active',revalidate),false);globalThis.__restoreUI.effect();await new Promise(setImmediate);assert.equal(calls,1);
});
test('a genuinely unpaired device or an expired PIN session is not authorized by the client recheck',async()=>{
 for(const mode of ['pair','pin']){globalThis.__restoreUI={index:0,values:[]};const revalidate=async()=>{};assert.equal(hook(mode,revalidate),true);globalThis.__restoreUI.effect();await new Promise(setImmediate);assert.equal(hook(mode,revalidate),false);}
});
test('already authenticated launches do not perform an unnecessary restore request',()=>{
 globalThis.__restoreUI={index:0,values:[]};let calls=0;const revalidate=()=>{calls++;};assert.equal(hook('active',revalidate),false);globalThis.__restoreUI.effect();assert.equal(calls,0);
});
test.after(async()=>{delete globalThis.__packingEntry;delete globalThis.__restoreUI;await rm(dir,{recursive:true,force:true});});
