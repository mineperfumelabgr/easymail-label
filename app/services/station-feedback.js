import {useEffect,useRef} from "react";
let audio;
let voiceTimer,spoken;
let lastWelcomed=null;

// Begin loading the Android voice list before the first user gesture.
export function prepareStationVoice(){
  try{
    if(localStorage.getItem("mine.station.sound")!=="off")window.speechSynthesis?.getVoices();
  }catch{/* Speech is optional. */}
}

// Called after the authenticated station has loaded.
export function welcomeStation(language,employee){
  const firstName=String(employee?.name||"").trim().split(/\s+/)[0];
  const operator=employee?.id||firstName;
  if(lastWelcomed===operator||document.hidden)return;
  try{
    if(localStorage.getItem("mine.station.sound")==="off")return;
    const engine=window.speechSynthesis;
    if(!engine||spoken||playing)return;
    const greek=language==="el";
    const greeting=(greek?"Καλώς ήρθες":"Welcome")+(firstName?", "+firstName:"");
    if(greek&&maxEnabled()&&!recordings.has(greeting))recordings.set(greeting,"/packing-voice?phrase="+encodeURIComponent(greeting)+"&login="+Date.now());
    speakParts(engine,[[greek?"el":"en",greeting]]);
    lastWelcomed=operator;
  }catch{spoken=null;/* Never block PIN entry. */}
}
// Unlock audio during the user gesture without saying anything.
export function unlockStationAudio(){
  try{
    if(localStorage.getItem("mine.station.sound")==="off")return;
    audio??=new AudioContext();
    if(audio.state==="suspended")audio.resume().catch(()=>{});
  }catch{/* The normal beep can retry later. */}
}
export function stopScanVoice(){
  clearTimeout(voiceTimer);
  if(playing){playing.pause();playing=null;}
  if(spoken){
    spoken=null;
    try{window.speechSynthesis.cancel()}catch{/* speech unavailable */}
  }
}
const ordinals={
  el:"- πρώτο δεύτερο τρίτο τέταρτο πέμπτο έκτο έβδομο όγδοο ένατο δέκατο ενδέκατο δωδέκατο".split(" "),
  en:"- first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth thirteenth fourteenth fifteenth sixteenth seventeenth eighteenth nineteenth".split(" ")
};
function productName(language,n){
  const words=ordinals[language],greek=language==="el";
  if(n>=100)return (greek?"Προϊόν αριθμός ":"Product number ")+n;
  const tens=Math.floor(n/10),units=n%10;
  const decade=greek?["","δέκατο","εικοστό","τριακοστό","τεσσαρακοστό","πεντηκοστό","εξηκοστό","εβδομηκοστό","ογδοηκοστό","ενενηκοστό"][tens]:
    ["","","twenty","thirty","forty","fifty","sixty","seventy","eighty","ninety"][tens];
  const ordinal=words[n]||(units?decade+" "+words[units]:greek?decade:decade.slice(0,-1)+"ieth");
  return ordinal+(greek?" προϊόν":" product");
}
export function announceProduct(language,n,line,total){
  sayResult(total===1?"single":"prompt",language,0,n,undefined,line);
}

function fullGuide(){
  try{return localStorage.getItem("mine.station.sound")==="full"}catch{return false}
}

const bodyTypes = ["Body Oil", "Body Lotion", "Body Wash"];
function productSpeech(line,language){
  const title=String(line.title||"").trim();
  const variant=String(line.variantTitle||"").trim();
  const size=(variant+" "+title).match(/\b(\d+)\s*ml\b/i);
  const bodyType=bodyTypes.find(type=>variant.toLowerCase().includes(type.toLowerCase()));
  const fragrance=title.replace(/\s*[-–·/]?\s*body collection$/i,"").trim()||title;
  const name=fragrance.replace(/\s*[-–·/]?\s*\b\d+\s*ml\b/ig,"").trim();
  const key=name.normalize("NFD").replace(/[\u0300-\u036f]/g,"").toLowerCase().replace(/[^a-z0-9]/g,"");
  const italian=new Map([["alleria","Allèria"],["sigpepper","Signor Pepper"],["vanigliaemu","Vaniglia e mù"],["carme","Carmè"],["vesevo","Vesèvo"]]);
  const parts=[[italian.has(key)?"it":"en",italian.get(key)||name]];
  if(bodyType&&!name.toLowerCase().includes(bodyType.toLowerCase()))parts.push(["en",bodyType]);
  if(size)parts.push(language==="el"?["el",size[1]+" μιλιλίτρα"]:["en",size[1]+" milliliters"]);
  return parts;
}

function stepPrompts(count){
  return {
    qr:["Printing the shipping QR code.","Εκτυπώνεται ο κωδικός QR αποστολής."],
    courierPrint:["Printing the courier label.","Εκτυπώνεται η ετικέτα του courier."],
    notes:["Check the order notes.","Έλεγξε τις σημειώσεις της παραγγελίας."],
    samples:["Add "+count+" samples.","Πρόσθεσε "+count+" δείγματα."],
    wishes:["Write and add the card.","Γράψε την κάρτα και βάλε την στο πακέτο."],
    flyer:["Scent the package and add the flyer.","Αρωμάτισε το πακέτο και πρόσθεσε το φυλλάδιο."],
    shipping:["Print the shipping label.","Εκτύπωσε την ετικέτα αποστολής."],
    label:["Scan the shipping label.","Σκάναρε την ετικέτα αποστολής."],
    pickupIntro:["Store pickup order. Use a shopping bag.","Παραγγελία με παραλαβή από το κατάστημα. Χρησιμοποίησε σακούλα."],
    pickupWishes:["Write the card and put it in the bag.","Γράψε την κάρτα και βάλε την στη σακούλα."],
    pickupFlyer:["Scent the bag and put the flyer inside.","Αρωμάτισε τη σακούλα και βάλε μέσα το φυλλάδιο."],
    bag:["Scan the bag label.","Σκάναρε την ετικέτα της σακούλας."]
  };
}
export function announceStep(language,stage,count){
  if(!fullGuide())return;
  const prompts=stepPrompts(count);
  const phrase=prompts[stage]?.[language==="el"?1:0];
  if(phrase)sayResult("step",language,0,undefined,undefined,undefined,phrase);
}

function speakParts(engine,parts,language=parts[0]?.[0]){
  const voices=engine.getVoices();
  const max=language==="el"&&maxEnabled();
  if(max&&parts[0][1].startsWith("Σωστό. ")&&recordings.has("Σωστό")){
    parts[0][1]=parts[0][1].slice(7);
    parts.unshift(["el","Σωστό"]);
  }
  function play(){
    if(!parts.length||document.hidden)return;
    const [lang,text]=parts.shift();
    if(max&&recordings.has(text)){
      try{
        const clip=new Audio(recordings.get(text));
        playing=clip;
        clip.onended=()=>{if(playing===clip){playing=null;play()}};
        clip.onerror=()=>{if(playing===clip){playing=null;if(!document.hidden)synthesize(lang,text)}};
        clip.play().catch(clip.onerror);
        return;
      }catch{playing=null}
    }
    synthesize(lang,text);
  }
  function synthesize(lang,text){
    const u=new SpeechSynthesisUtterance(text);
    u.volume=1;
    u.lang={el:"el-GR",it:"it-IT",en:"en-US"}[lang];
    const matches=voices.filter(v=>v.lang.toLowerCase().split(/[-_]/)[0]===lang);
    const voice=matches.find(v=>v.localService&&v.lang===u.lang)||matches.find(v=>v.localService)||matches[0];
    if(voice)u.voice=voice;
    u.onend=u.onerror=()=>{
      if(spoken!==u)return;
      spoken=null;
      try{play()}catch{/* Keep scanning available without TTS. */}
    };
    spoken=u;
    engine.speak(u);
  }
  play();
}
function completionMessage(greek,carrier){
  const courier=carrier==="ACS"?(greek?"Έι σι ες":"A C S"):
    carrier==="Geniki"?(greek?"Γενική":"Yeniki"):"";
  const message=greek?"Η παραγγελία ολοκληρώθηκε":"Order complete";
  return courier?message+". "+courier:message;
}
function sayResult(kind,language,delay,next,carrier,line,phrase){
  stopScanVoice();
  voiceTimer=setTimeout(()=>{
    try{
      if(document.hidden||localStorage.getItem("mine.station.sound")==="off")return;
      const engine=window.speechSynthesis;
      if(!engine)return;
      if(kind==="single"){
        if(fullGuide())speakParts(engine,productSpeech(line,language),language);
        return;
      }
      const wrong=kind==="wrong",greek=language==="el";
      const result=greek?(wrong?"Λάθος":"Σωστό"):(wrong?"Wrong":"Correct");
      const text=phrase|| (kind==="done"?completionMessage(greek,carrier):kind==="prompt"?productName(language,next):
        next&&!wrong?result+". "+productName(language,next):result);
      const parts=[[language,text]];
      if(kind==="prompt"&&carrier==="Pickup")
        parts.unshift([language,stepPrompts(0).pickupIntro[greek?1:0]]);
      if(line&&(next||(kind==="item"&&next===0))&&fullGuide())parts.push(...productSpeech(line,language));
      speakParts(engine,parts.filter(([,text])=>text));
    }catch{/* the visual result and beep still work */}
  },delay);
}
export function sound(kind,language,next,carrier,line){
  const notes={prompt:[820],item:[820],wrong:[215,170],last:[750,1100],label:[1050,1320],done:[660,880,1100,1320],error:[330,245,165]};
  try{
    if(localStorage.getItem("mine.station.sound")==="off")return;

    const quick=kind==="prompt"||kind==="item";
    const duration=quick ? .065 : .13;
    if(language)sayResult(kind,language,quick?70:notes[kind].length*130+15,next,carrier,line);
    audio??=new AudioContext();
    if(audio.state==="suspended")audio.resume().catch(()=>{});
    notes[kind].forEach((hz,i)=>{
      const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*duration;
      o.frequency.value=hz;o.connect(g);g.connect(audio.destination);
      g.gain.setValueAtTime(0,t);
      g.gain.linearRampToValueAtTime(1,t+.005);
      g.gain.setValueAtTime(1,t+duration*.55);
      g.gain.linearRampToValueAtTime(0,t+duration-.005);
      o.start(t);o.stop(t+duration);
    });
  }catch{/* visual feedback stays active */}
}
export function useWork(session,paused,lines){
  const current=useRef({});
  useEffect(()=>{
    if(!session||paused)return;
    const key="mine.pack."+session;
    let m={ms:0,errors:0,units:0};
    try{Object.assign(m,JSON.parse(sessionStorage.getItem(key)||"{}"));}catch{}
    if(lines?.length)m.units=lines.reduce((n,l)=>n+Number(l.quantity),0);
    const inPacking=()=>!document.hidden&&!document.querySelector(".rs-dialog[open]");
    let at=Date.now(),last=at,visible=inPacking();
    function tick(){
      const now=Date.now();
      if(visible)m.ms+=Math.max(0,Math.min(now,last+90000)-at);
      at=now;visible=inPacking();
      try{sessionStorage.setItem(key,JSON.stringify(m))}catch{}
    }
    function activity(){tick();last=at}
    current.current={wrong(){m.errors++;activity()},fields(){tick();return {activeMs:String(m.ms),scanErrors:String(m.errors),packedUnits:String(m.units)}}};
    const timer=setInterval(tick,5000);
    const events=["pointerdown","keydown","visibilitychange","retail-mode"];
    events.forEach(e=>document.addEventListener(e,activity,true));
    return ()=>{tick();clearInterval(timer);events.forEach(e=>document.removeEventListener(e,activity,true));};
  },[session,paused,lines?.length]);
  return {wrong:()=>current.current.wrong?.(),fields:()=>current.current.fields?.()||{}};
}

export function greekName(title){return productSpeech({title},"el")[0][1]}
export function greekPhrases(){
 return [...bodyTypes,"Καλώς ήρθες","Σωστό","Λάθος",...["","ACS","Geniki"].map(c=>completionMessage(true,c)),
 ...ordinals.el.slice(1).map((_,i)=>productName("el",i+1)),
 ...[2,20,50,100,250].map(n=>n+" μιλιλίτρα"),
 ...Object.values(stepPrompts(2)).map(p=>p[1]),...[4,6,8,10].map(n=>stepPrompts(n).samples[1])];
}

let recordings=new Map(),playing,loading;
function maxEnabled(){return localStorage.getItem("mine.station.greekVoice")==="max"}
export function loadGreekVoice(){
 if(!maxEnabled()||localStorage.getItem("mine.station.sound")==="off"||loading)return;
 const path="/packing-voice";
 const post=phrase=>fetch(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({phrase})}).then(r=>r.json());
 async function refresh(){
 const {clips,auto}=await (await fetch(path)).json();
 if(!clips)return false;
 recordings=new Map(clips.map(([phrase,v])=>[phrase,path+"?phrase="+encodeURIComponent(phrase)+"&v="+v]));
 const queue=[...recordings.values()];
 async function preload(){
 while(queue.length&&maxEnabled()){
 const response=await fetch(queue.shift());
 if(response.ok)await response.arrayBuffer();
 }
 }
 await Promise.all([preload(),preload()]);
 return auto;
 }
 loading=refresh().then(async auto=>{
 if(!auto||!maxEnabled())return;
 const {missing}=await post();
 for(const phrase of missing||[]){
 if(!maxEnabled()||!(await post(phrase)).ok)break;
 }
 if(missing?.length)await refresh();
 }).catch(()=>{}).finally(()=>{loading=null});
}

