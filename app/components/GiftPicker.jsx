import {useEffect,useState} from "react";
import {useFetcher} from "react-router";
import {selectedGifts} from "../services/gift-profile";

export default function GiftPicker({session,count,el,blocked,confirm}){
 const {data,load}=useFetcher();
 const [chosen,setChosen]=useState(null);
 const [manual,setManual]=useState(false);
 const [late,setLate]=useState(false);
 useEffect(()=>{
   load("/packing?gifts="+encodeURIComponent(session));
   const timer=setTimeout(()=>setLate(true),6000);
   return ()=>clearTimeout(timer);
 },[session,load]);
 const info=data?.session===session?data:null;
 const options=info?.options||[];
 const names=chosen||Array.from({length:Math.max(1,count)},(_,i)=>options[i]||"");
 const free=manual||options.length<names.length||names.some(n=>n&&!options.includes(n));
 let valid=false;
 try{valid=names.length>=Math.max(1,count)&&selectedGifts({get:()=>JSON.stringify(names)},names.length).length===names.length}catch{}
 if(!info&&!late)return <p role="status">{el?"Αναζήτηση δειγμάτων…":"Finding samples…"}</p>;
 return <div style={{display:"grid",gap:10,textAlign:"left",width:"100%"}}>
  {info?.history?<div>
    <strong>{el?"Προηγούμενες παραγγελίες":"Previous orders"} · {info.history.length}</strong>
    {info.history.map((items,i)=><div key={i}>{items.join(" · ")}</div>)}
    <p>{el?"Καταγεγραμμένα δείγματα":"Recorded gifts"} · {info.gifts.join(" · ")||"—"}</p>
  </div>:<p role="alert">{el?"Ιστορικό μη διαθέσιμο. Γράψτε τα δείγματα.":"History unavailable. Enter the samples manually."}</p>}
  <strong>{free?(el?"Δείγματα στο δέμα":"Samples in parcel"):(el?"Προτεινόμενα δείγματα":"Suggested samples")}</strong>
  <small>{el?"Σύνολο":"Total"} · {names.length}</small>
  {names.map((name,i)=>{
    const props={"aria-label":(el?"Δείγμα ":"Sample ")+(i+1),value:name,style:{minWidth:0,padding:12,borderRadius:8,fontSize:17,width:"100%"},onChange:e=>setChosen(names.map((v,j)=>j===i?e.target.value:v))};
    return <div key={i} style={{display:"flex",gap:6,minWidth:0}}>
      {free?<input {...props} maxLength={90}/>:<select {...props}>
        {!name&&<option value="">{el?"Επιλέξτε δείγμα":"Choose sample"}</option>}
        {options.map(o=><option disabled={name!==o&&names.includes(o)} key={o}>{o}</option>)}
      </select>}
      {i>=count&&<button type="button" className="ps-secondary" style={{width:48,flexShrink:0}}
        aria-label={(el?"Αφαίρεση δείγματος ":"Remove sample ")+(i+1)} disabled={blocked}
        onClick={()=>setChosen(names.filter((_,j)=>j!==i))}>−</button>}
    </div>;
  })}
  <button type="button" className="ps-secondary" disabled={blocked||(!valid&&names.length>0)}
    onClick={()=>setChosen([...names,""])}>{el?"+ Προσθήκη δείγματος":"+ Add sample"}</button>
  {options.length>0&&names.length>0&&options.length>=names.length&&<button type="button" className="ps-secondary" disabled={blocked}
    onClick={()=>{
      if(free)setChosen(names.map(n=>options.includes(n)?n:""));
      setManual(!free);
    }}>{free?(el?"Επιστροφή στη λίστα":"Back to list"):(el?"Χειροκίνητη εισαγωγή":"Manual entry")}</button>}
  <button type="button" disabled={blocked||!valid} onClick={()=>confirm(names)}>{el?"Επιβεβαίωση δειγμάτων":"Confirm samples added"}</button>
 </div>;
}
