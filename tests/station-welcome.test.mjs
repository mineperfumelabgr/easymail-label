import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
const source=readFileSync('app/services/station-feedback.js','utf8').replace(/^import .*$/m,'').replaceAll('export function','function');
function tablet(mode='full'){
 const calls=[],list=[],events=[];
 const engine={getVoices(){list.push(true);return []},speak(u){calls.push(u)},cancel(){events.push('cancel')}};
 const context={window:{speechSynthesis:engine},document:{hidden:false},localStorage:{getItem:()=>mode},SpeechSynthesisUtterance:class{constructor(text){this.text=text}},clearTimeout(){},setTimeout(fn){fn()}};
 runInNewContext(source,context);
 return {context,calls,list,events};
}
for(const [lang,locale,text] of [['el','el-GR','Καλώς ήρθες'],['en','en-US','Welcome']]){
 test('PIN greeting once per app load '+lang,()=>{
 const {context,calls,list}=tablet();
 context.prepareStationVoice();
 assert.equal(list.length,1);assert.equal(calls.length,0);
 context.welcomeStation(lang);calls[0].onend();context.welcomeStation(lang);
 assert.equal(calls.length,1);assert.equal(calls[0].text,text);assert.equal(calls[0].lang,locale);
 });
}
test('muted, hidden or missing TTS does not block PIN',()=>{
 const muted=tablet('off');muted.context.prepareStationVoice();muted.context.welcomeStation('el');assert.equal(muted.calls.length+muted.list.length,0);
 const {context,calls}=tablet();context.document.hidden=true;context.welcomeStation('el');context.document.hidden=false;
 context.window.speechSynthesis=null;context.welcomeStation('el');assert.equal(calls.length,0);
});
test('a product interrupts the welcome without losing the language switch',()=>{
 const {context,calls,events}=tablet();context.welcomeStation('el');
 context.announceProduct('el',1,{title:'Vesevo',variantTitle:'20ml'});
 calls[0].onend();calls[1].onend();calls[2].onend();
 assert.equal(events.length,1);assert.equal(calls[2].lang,'it-IT');assert.equal(calls[3].text,'20 μιλιλίτρα');
});
test('only completed PIN login can greet, never a restored session, failed PIN or settings',()=>{
 const route=readFileSync('app/routes/packing.jsx','utf8');
 const effect=route.split('const loginPending=useRef(false);')[1].split('useEffect(()=>{')[1].split('},[navigation.state')[0];
 const {context,calls}=tablet();
 context.loginPending={current:false};context.language='el';
 const transition=(mode,state,intent)=>{
 context.page={mode,employee:{id:"a",name:"Λένα"}};context.navigation={state,formData:new Map([['intent',intent]])};
 runInNewContext(effect,context);
 };
 context.unlockStationAudio();
 transition('active','idle');
 transition('pin','submitting','login');transition('pin','idle');
 transition('pin','submitting','settings');transition('active','idle');
 transition('pin','submitting','login');transition('pin','loading');
 assert.equal(calls.length,0);
 transition('active','idle');assert.equal(calls.length,1);
 assert.equal(calls[0].text,'Καλώς ήρθες, Λένα');
});
test('uses first name only and greets a different operator without a reload',()=>{
 const {context,calls}=tablet();
 const greet=(id,name)=>{context.welcomeStation('en',{id,name});calls.at(-1).onend()};
 greet('a',' Simone Triunfo ');greet('a','Simone');greet('b','Lena');greet('a','Simone');greet('c',' ');
 assert.deepEqual(calls.map(c=>c.text),['Welcome, Simone','Welcome, Lena','Welcome, Simone','Welcome']);
});

test('Max plays Greek names and sizes only, English retains local pronunciation',()=>{
 const {context,calls}=tablet();
 const played=[];
 context.localStorage.getItem=k=>k==='mine.station.greekVoice'?'max':'full';
 context.Audio=class{
 constructor(url){this.url=url}
 play(){played.push(this.url);this.onended();return Promise.resolve()}
 };
 runInNewContext('recordings=new Map(["Σωστό","δεύτερο προϊόν","Vesèvo","50 μιλιλίτρα","second product","50 milliliters"].map(x=>[x,x]))',context);
 context.sound("item","el",2,null,{title:'Vesevo',variantTitle:'50 ml'});
 assert.deepEqual(played,['Σωστό','δεύτερο προϊόν','Vesèvo','50 μιλιλίτρα']);
 context.announceProduct('el',1,{title:'Vesevo',variantTitle:'50 ml'},1);
 assert.deepEqual(played.slice(4),['Vesèvo','50 μιλιλίτρα']);
 context.announceProduct("en",2,{title:'Vesevo',variantTitle:'50 ml'});
 calls[0].onend();calls[1].onend();
 assert.deepEqual(calls.map(c=>c.lang),['en-US','it-IT','en-US']);
 assert.equal(played.length,6);
});
test('unrecorded fragrance uses tablet immediately and reuses the known size',()=>{
 const {context,calls}=tablet();
 context.localStorage.getItem=k=>k==='mine.station.greekVoice'?'max':'full';
 runInNewContext('recordings.set("20 μιλιλίτρα","size")',context);
 let url;
 context.Audio=class{constructor(path){url=path}play(){return Promise.resolve()}};
 context.announceProduct('el',1,{title:'New perfume',variantTitle:'20ml'});
 calls[0].onend();assert.equal(calls[1].text,'New perfume');calls[1].onend();
 assert.equal(url,'size');
});
test('retail counts pieces within a variant, independent of batch position',()=>{
 const source=readFileSync('app/components/RetailSwitch.jsx','utf8');
 const call=source.indexOf('announceProduct(');
 const effect=source.slice(source.lastIndexOf('useEffect(() => {',call),source.indexOf('  useEffect(',call));
 for(const [id,prepare,scanned,expected] of [
   ['a',1,0,'Vesèvo'],['b',1,0,'Vesèvo'],['c',2,0,'first product'],
   ['c',2,1,'Correct. second product'],['c',2,2,undefined],['d',1,0,'Vesèvo']
 ]){
   const {context,calls}=tablet();
   Object.assign(context,{lang:'en',line:{id,prepare,title:'Vesevo',variantTitle:'50 ml'},
     justSaved:{current:false},codes:Array(scanned),batch:['a','b','c','d'],useEffect:fn=>fn()});
   runInNewContext(effect,context);
   assert.equal(calls[0]?.text,expected);
 }
});
test('online and retail name the body variant before the localized size',()=>{
 for(const [type,ml] of [['Body Oil',100],['Body Lotion',250],['Body Wash',250]]){
  const line={title:'PIPPI- BODY COLLECTION',variantTitle:type.toUpperCase()+' '+ml+'ml'};
  const {context,calls}=tablet();
  context.sound('prompt','en',1,undefined,line);
  for(const u of calls)u.onend();
  assert.deepEqual(calls.map(u=>u.text),['first product','PIPPI',type,ml+' milliliters']);
  assert.ok(context.greekPhrases().includes(type));
  const greek=tablet(),played=[];
  greek.context.localStorage.getItem=k=>k==='mine.station.greekVoice'?'max':'full';
  greek.context.clips=['PIPPI',type,ml+' μιλιλίτρα'];
  runInNewContext('recordings=new Map(clips.map(x=>[x,x]))',greek.context);
  greek.context.Audio=class{constructor(url){this.url=url}play(){played.push(this.url);this.onended();return Promise.resolve()}};
  greek.context.announceProduct('el',1,line,1);
  assert.deepEqual(played,greek.context.clips);
 }
});
test('retail auto-saves only at target, ignores extra scans, advances only on success',async()=>{
 const source=readFileSync('app/components/RetailSwitch.jsx','utf8');
 const logic=source.slice(source.indexOf('  function acceptUnit('),source.indexOf('  const countTotal'));
 for(const success of [true,false]){
  const sent=[];
  const ctx={line:{id:'v',prepare:2},codes:[],busy:false,lock:{current:false},justSaved:{current:false},activeJob:{current:'v'},setNotice(){},setError(){},pick(){},name:()=>'',labels:{},t:x=>x,setCodes(c){ctx.codes=c},advance(){ctx.advanced=true},send:async(op,payload)=>{sent.push(payload);return success}};
  runInNewContext(logic,ctx);
  ctx.acceptUnit('abc');assert.equal(sent.length,0);
  const saving=ctx.acceptUnit(null);ctx.acceptUnit('abc');await saving;
  assert.equal(sent.length,1);assert.equal(sent[0].qty,2);assert.equal(sent[0].manual,true);
  assert.equal(!!ctx.advanced,success);
 }
});
test('retail confirms and speaks a new single variant without an ordinal',()=>{
 const {context,calls}=tablet();
 context.sound('item','el',0,undefined,{title:'Corium',variantTitle:'20 ml'});
 for(const u of calls)u.onend();
 assert.deepEqual(calls.map(x=>x.text),['Σωστό','Corium','20 μιλιλίτρα']);
});
test('retail rejects a wrong barcode without removing a manual unit and permits a retry',()=>{
 const source=readFileSync('app/components/RetailSwitch.jsx','utf8');
 const logic=source.slice(source.indexOf('  function scan(e)'),source.indexOf('  const scanner ='));
 const line={id:'v',codes:['abc']},accepted=[null];
 const field={value:'bad',focus(){}};
 const ctx={line,active:[line],busy:false,lock:{current:false},input:{current:field},setNotice(){},setError(e){ctx.error=e},sound(){},lang:'el',wrongBarcode:'wrong',acceptUnit:c=>accepted.push(c)};
 runInNewContext(logic,ctx);
 ctx.scan({preventDefault(){}});
 assert.equal(ctx.error,'wrong');assert.equal(field.value,'');assert.deepEqual(accepted,[null]);
 field.value='abc';ctx.scan({preventDefault(){}});
 assert.equal(ctx.error,'');assert.deepEqual(accepted,[null,'abc']);
 assert.match(source,/disabled=\{!!error\s*&&\s*error\s*!==\s*wrongBarcode\}/);
});
