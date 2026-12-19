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
