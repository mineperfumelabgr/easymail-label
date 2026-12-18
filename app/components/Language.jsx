import {createContext,useContext,useState,useEffect} from "react";
import el from "../services/station-el";
const Locale=createContext({lang:"en"});
const key="mine.packing.language";
const unchanged=s=>s;
const phrases=Object.keys(el).filter(k=>k.length>=10&&k.includes(" ")).sort((a,b)=>b.length-a.length);
function greek(s){
  if(typeof s!=="string")return s;
  const k=s.trim();
  if(Object.hasOwn(el,k))return s.replace(k,()=>el[k]);
  // Printer progress and server notices may contain numbers or multiple sentences.
  if(!/[A-Za-z]/.test(s))return s;
  let out=s;
  for(const p of phrases)if(out.includes(p))out=out.replaceAll(p,el[p]);
  return out.replace(/ACS pickup list (\d+) issued\./g,"Εκδόθηκε η λίστα ACS $1.").replace(/Λίστα παραλαβής ACS (\d+) issued\./g,"Εκδόθηκε η λίστα ACS $1.").replace("Geniki · ","Γενική · ");
}
export function useStationLanguage(){return useContext(Locale).lang}
export function useTranslation(){return useContext(Locale).lang==="el"?greek:unchanged}
export function LanguageProvider({children}){
  const [lang,set]=useState("en");
  useEffect(()=>{try{if(localStorage.getItem(key)==="el")set("el")}catch{}},[]);
  function change(next){set(next);try{localStorage.setItem(key,next)}catch{}}
  return <Locale.Provider value={{lang,change}}><div className="stationLocale" lang={lang}>{children}</div></Locale.Provider>;
}
export function LanguagePicker(){
  const {lang,change}=useContext(Locale);
  return <div className="stationLanguages" role="group" aria-label="Language / Γλώσσα">
    {["en","el"].map(code=><button type="button" key={code} lang={code} aria-pressed={lang===code} onClick={()=>change(code)}>{code==="el"?"Ελληνικά":"English"}</button>)}
  </div>;
}
