import {useEffect,useRef} from "react";
let audio;
let voiceTimer,spoken;
export function stopScanVoice(){
  clearTimeout(voiceTimer);
  if(spoken){
    try{window.speechSynthesis.cancel()}catch{/* speech unavailable */}
    spoken=null;
  }
}
function sayResult(kind,language,delay){
  stopScanVoice();
  voiceTimer=setTimeout(()=>{
    try{
      if(document.hidden||localStorage.getItem("mine.station.sound")==="off")return;
      const engine=window.speechSynthesis;
      if(!engine)return;
      const wrong=kind==="wrong",greek=language==="el";
      const text=greek?(wrong?"Λάθος":"Σωστό"):(wrong?"Wrong":"Correct");
      const utterance=new SpeechSynthesisUtterance(text);
      utterance.volume=1;
      utterance.lang=greek?"el-GR":"en-US";
      const voices=engine.getVoices().filter(v=>v.lang.toLowerCase().split(/[-_]/)[0]===language);
      const preferred=voices.find(v=>v.localService&&v.lang===utterance.lang)||voices.find(v=>v.localService)||voices[0];
      if(preferred)utterance.voice=preferred;
      utterance.onend=utterance.onerror=()=>{if(spoken===utterance)spoken=null};
      spoken=utterance;
      engine.speak(utterance);
    }catch{/* the visual result and beep still work */}
  },delay);
}
export function sound(kind,language){
  const notes={item:[820],wrong:[215,170],last:[750,1100],label:[1050,1320],done:[660,880,1100,1320],error:[330,245,165]};
  try{
    if(localStorage.getItem("mine.station.sound")==="off")return;

    if(language)sayResult(kind,language,notes[kind].length*130+15);
    audio??=new AudioContext();
    if(audio.state==="suspended")audio.resume().catch(()=>{});
    notes[kind].forEach((hz,i)=>{
      const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*.13;
      o.frequency.value=hz;o.connect(g);g.connect(audio.destination);
      g.gain.setValueAtTime(0,t);
      g.gain.linearRampToValueAtTime(1,t+.005);
      g.gain.setValueAtTime(1,t+.075);
      g.gain.linearRampToValueAtTime(0,t+.12);
      o.start(t);o.stop(t+.13);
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
    let at=Date.now(),last=at,visible=!document.hidden;
    function tick(){
      const now=Date.now();
      if(visible)m.ms+=Math.max(0,Math.min(now,last+90000)-at);
      at=now;visible=!document.hidden;
      try{sessionStorage.setItem(key,JSON.stringify(m))}catch{}
    }
    function activity(){tick();last=at}
    current.current={wrong(){m.errors++;activity()},fields(){tick();return {activeMs:String(m.ms),scanErrors:String(m.errors),packedUnits:String(m.units)}}};
    const timer=setInterval(tick,5000);
    const events=["pointerdown","keydown","visibilitychange"];
    events.forEach(e=>document.addEventListener(e,activity,true));
    return ()=>{tick();clearInterval(timer);events.forEach(e=>document.removeEventListener(e,activity,true));};
  },[session,paused,lines?.length]);
  return {wrong:()=>current.current.wrong?.(),fields:()=>current.current.fields?.()||{}};
}
