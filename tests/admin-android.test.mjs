import test from 'node:test';
import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const dir=await mkdtemp(join(tmpdir(),'admin-android-'));
const modules={
 react:`export const useState=initial=>{const g=globalThis.__androidUI,i=g.index++;if(!(i in g.values))g.values[i]=typeof initial==='function'?initial():initial;return [g.values[i],v=>{g.values[i]=typeof v==='function'?v(g.values[i]):v;}];};export const useRef=initial=>{const g=globalThis.__androidUI,i=g.index++;return g.values[i]??={current:initial};};export const useEffect=(fn,deps)=>{const g=globalThis.__androidUI,i=g.index++;const old=g.effects[i];if(!old||deps.some((v,j)=>v!==old.deps[j])){g.queue.push(()=>{old?.cleanup?.();g.effects[i]={deps,cleanup:fn()};});}};`,
 'react/jsx-runtime':`export const Fragment='fragment';export const jsx=(type,props)=>({type,props});export const jsxs=jsx;`,
 'react-dom':`export const createPortal=children=>({type:'portal',props:{children}});`,
 'react-router':`export const useFetcher=()=>({state:'idle',data:null,submit:value=>{globalThis.__androidUI.submitted=value;},Form:'form'});export const Form='form';export const useLoaderData=()=>globalThis.__androidUI.fixture;export const useActionData=()=>null;export const useNavigation=()=>({state:'idle'});export const data=x=>x;export const redirect=x=>x;`,
 pdf:`export const GlobalWorkerOptions={};export const getDocument=()=>({promise:globalThis.__androidUI.pdfError?Promise.reject(Error('Bad PDF')):Promise.resolve({numPages:2,getPage:async n=>({getViewport:()=>({width:288,height:489}),render:()=>({promise:Promise.resolve()}),cleanup(){}})}),destroy:async()=>{}});`,
};
for(const [name,entry] of [['confirm','app/components/ConfirmAction.jsx'],['mobile','app/components/MobilePrintDocuments.jsx'],['employees','app/routes/app.employees.jsx'],['print','app/components/PrintDocuments.jsx'],['rework','app/components/PackingReworks.jsx']]){
 await build({entryPoints:[entry],outfile:join(dir,name+'.mjs'),bundle:true,format:'esm',platform:'node',jsx:'automatic',jsxImportSource:'react',plugins:[{name:'android-ui',setup(b){
  b.onResolve({filter:/^(react(?:\/.*)?|react-dom|react-router)$/},a=>({path:a.path,namespace:'mock'}));
  b.onResolve({filter:/\/(PackingOperations|BluetoothShippingLabel)$/},()=>({path:'packing-ui',namespace:'mock'}));
  b.onResolve({filter:/pdfjs-dist\//},a=>({path:a.path.includes('?url')?'worker':'pdf',namespace:'mock'}));
  b.onResolve({filter:/\.css$/},a=>({path:'css',namespace:'mock'}));
  b.onResolve({filter:/\/(db\.server|shopify\.server|packing-access\.server)$/},a=>({path:'backend',namespace:'mock'}));
  b.onLoad({filter:/.*/,namespace:'mock'},a=>({contents:modules[a.path]||(a.path==='packing-ui'?`export const OperationsNav=()=>null;export const ShippingLabelPrint=()=>null;`:a.path==='worker'?`export default 'worker.js';`:a.path==='backend'?`export default {};export const authenticate={};export const createPairing=()=>{};export const setEmployeePin=()=>{};export const disableEmployeePacking=()=>{};export const revokePackingDevice=()=>{};`:'export {};')}));
 }}]});
}
const {ConfirmButton,ConfirmForm}=await import('file://'+join(dir,'confirm.mjs'));
const {MobilePrintDocuments}=await import('file://'+join(dir,'mobile.mjs'));
const {PackingReworks}=await import('file://'+join(dir,'rework.mjs'));
const {PrintDocuments}=await import('file://'+join(dir,'print.mjs'));
const {default:Employees}=await import('file://'+join(dir,'employees.mjs'));
function init(){return globalThis.__androidUI={values:[],effects:[],queue:[],index:0};}
function render(fn,props={}){globalThis.__androidUI.index=0;return fn(props);}
function nodes(node){if(Array.isArray(node))return node.flatMap(nodes);if(!node||typeof node!=='object')return [];return [node,...nodes(node.props?.children)];}
const text=node=>Array.isArray(node)?node.map(text).join(''):node&&typeof node==='object'?text(node.props?.children):node==null?'':String(node);
const flush=async()=>{for(const effect of globalThis.__androidUI.queue.splice(0))effect();for(let i=0;i<8;i++)await new Promise(setImmediate);};
const navigatorDescriptor=Object.getOwnPropertyDescriptor(globalThis,'navigator');
test.beforeEach(()=>{
 init();globalThis.window={confirm:()=>{throw Error('Blocked mobile dialog');},print:()=>{globalThis.__androidUI.printed=(globalThis.__androidUI.printed||0)+1;}};
 globalThis.document={body:{classList:{add(){},remove(){}}},querySelectorAll:()=>[],createElement:()=>({getContext:()=>({}),toDataURL:()=> 'data:image/png;base64,AA=='})};
 Object.defineProperty(globalThis,'navigator',{value:{userAgent:'Mozilla/5.0 (Linux; Android 13; Redmi Pad SE)',canShare:()=>true,share:async value=>{globalThis.__androidUI.shared=value;}},configurable:true});
});
test.afterEach(()=>{for(const e of globalThis.__androidUI.effects)e?.cleanup?.();delete globalThis.window;delete globalThis.document;delete globalThis.__androidUI;Object.defineProperty(globalThis,'navigator',navigatorDescriptor);});
test('destructive buttons require a separate visible confirmation and preserve the original submitted intent',()=>{
 const props={message:'Cancel voucher?',children:'Cancel voucher',name:'intent',value:'cancel-row:123'};
 let tree=nodes(render(ConfirmButton,props));const trigger=tree.find(n=>n.type==='button');assert.equal(trigger.props.type,'button');trigger.props.onClick();
 tree=nodes(render(ConfirmButton,props));assert.match(text(tree[0]),/Cancel voucher\?/);const confirm=tree.find(n=>n.type==='button'&&n.props.type==='submit');assert.equal(confirm.props.name,'intent');assert.equal(confirm.props.value,'cancel-row:123');
 tree.find(n=>n.type==='button'&&text(n)==='Cancel').props.onClick();assert.equal(nodes(render(ConfirmButton,props)).find(n=>n.type==='button').props.type,'button');
});
test('employee/tablet confirmation forms do not submit on the first tap or after cancellation',()=>{
 const props={message:'Revoke tablet?',method:'post',children:'Revoke tablet'};let prevented=0;
 let tree=render(ConfirmForm,props);tree.props.onSubmit({preventDefault:()=>prevented++});assert.equal(prevented,1);
 tree=render(ConfirmForm,props);assert.equal(nodes(tree).find(n=>n.props?.className==='confirm-action-panel').props.role,'group');
 tree.props.onSubmit({preventDefault:()=>prevented++});assert.equal(prevented,1);
 nodes(tree).find(n=>n.type==='button'&&text(n)==='Cancel').props.onClick();tree=render(ConfirmForm,props);tree.props.onSubmit({preventDefault:()=>prevented++});assert.equal(prevented,2);
});
test('Android admin printing chooses the mobile view after hydration; desktop retains its original printer',async()=>{
 const props={result:{pdf:'JVBERi0=',documentName:'Saved courier vouchers'}};
 assert.equal(render(PrintDocuments,props).type,'p');await flush();assert.equal(render(PrintDocuments,props).type.name,'MobilePrintDocuments');
 init();navigator.userAgent='Desktop Chrome';render(PrintDocuments,props);await flush();assert.equal(render(PrintDocuments,props).type.name,'DesktopPrintDocuments');
});
test('Android PDF preview waits for all pages and image loads, then calls the App Bridge window printer once',async()=>{
 const props={result:{pdf:Buffer.from('%PDF-original').toString('base64'),documentName:'Saved courier vouchers'}};
 let tree=nodes(render(MobilePrintDocuments,props));assert.equal(tree.find(n=>n.type==='button'&&text(n)==='Print with Android').props.disabled,true);
 await flush();tree=nodes(render(MobilePrintDocuments,props));assert.equal(globalThis.__androidUI.printed,undefined,'never auto-print on Android');
 const images=tree.filter(n=>n.type==='img'&&n.props.onLoad);assert.equal(images.length,2);images.forEach(n=>n.props.onLoad());
 tree=nodes(render(MobilePrintDocuments,props));const button=tree.find(n=>n.type==='button'&&text(n)==='Print with Android');assert.equal(button.props.disabled,false);const portal=tree.find(n=>n.props?.className==='mobile-document-print-root');portal.props.ref.current={querySelectorAll:()=>[{complete:true,naturalWidth:100}],classList:{add(){}}};button.props.onClick();assert.equal(globalThis.__androidUI.printed,1);
 await tree.find(n=>n.type==='button'&&text(n).startsWith('Share PDF')).props.onClick();assert.equal(Buffer.from(await globalThis.__androidUI.shared.files[0].arrayBuffer()).toString(),'%PDF-original');
 assert.ok(!tree.some(n=>n.type==='iframe'),'mobile does not call an iframe PDF printer');
});
test('an invalid PDF keeps Android Print disabled and exposes the original file fallback',async()=>{
 globalThis.__androidUI.pdfError=true;const props={result:{pdf:'JVBERi0='}};render(MobilePrintDocuments,props);await flush();const tree=nodes(render(MobilePrintDocuments,props));
 assert.equal(tree.find(n=>n.type==='button'&&text(n)==='Print with Android').props.disabled,true);assert.match(text(tree[0]),/Bad PDF/);assert.ok(tree.some(n=>n.type==='a'&&text(n)==='Open original PDF'));
});
test('employee and tablet management renders English controls with no browser confirmation dependencies',()=>{
 globalThis.__androidUI.fixture={employees:[{id:'one',name:'Operator',packingEnabled:true}],devices:[{id:'tablet',name:'Redmi',employeeId:'one',lastSeenAt:'2026-12-17'}],packingUrl:'https://app.test/packing'};
 const content=text(render(Employees));for(const label of ['Employees and tablets','Save name','Change PIN','Generate pairing code','Revoke tablet'])assert.match(content,new RegExp(label));
 assert.doesNotMatch(content,/Dipendenti|Aggiungi|Elimina|Revoca|Autorizzato/);
});
test('rework screen has a distinct badge and sends server-replayed checks with the exact request id',()=>{
 const task={id:'rework1',orderName:'#WB-1',employeeId:'operator',status:'packing',voucher:'EXISTING',carrier:'ACS',note:'Repack carefully',items:[{id:'one',title:'Perfume',quantity:1,variantTitle:'20 ml',codes:['0001']}],labels:[],verified:[]};
 globalThis.__androidUI.fixture={reworks:[task],employee:{id:'operator'}};
 const expand=node=>{if(Array.isArray(node))return node.flatMap(expand);if(!node||typeof node!=='object')return [];if(typeof node.type==='function')return expand(node.type(node.props));return [node,...expand(node.props?.children)];};
 const screen=()=>expand(render(PackingReworks));let tree=screen();assert.match(tree.map(text).join(''),/ADMIN REWORK/);
 const selects=tree.filter(n=>n.type==='select');selects[0].props.onChange({target:{value:'missing'}});tree=screen();
 tree.find(n=>n.type==='button'&&text(n)==='Confirm one unit manually').props.onClick();tree=screen();
 tree.filter(n=>n.type==='input'&&n.props.type==='checkbox').forEach(n=>n.props.onChange({target:{checked:true}}));tree=screen();
 const print=tree.find(n=>n.type==='button'&&text(n).startsWith('Print linked voucher'));assert.equal(print.props.disabled,false);print.props.onClick();
 assert.equal(globalThis.__androidUI.submitted.reworkId,'rework1');assert.equal(globalThis.__androidUI.submitted.intent,'reworkPrint');assert.deepEqual(JSON.parse(globalThis.__androidUI.submitted.checks),[{type:'manual',id:'one',reason:'missing'}]);
});
test.after(()=>rm(dir,{recursive:true,force:true}));
