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
 const names=chosen||Array.from({length:count},(_,i)=>options[i]||"");
 const free=manual||options.length<count;
 let valid=false;
 try{valid=selectedGifts({get:()=>JSON.stringify(names)},count).length===count}catch{}
 if(!info&&!late)return <p role="status">{el?"Αναζήτηση δειγμάτων…":"Finding samples…"}</p>;
 return <div style={{display:"grid",gap:10,textAlign:"left",width:"100%"}}>
  {info?.history?<div>
    <strong>{el?"Προηγούμενες παραγγελίες":"Previous orders"} · {info.history.length}</strong>
    {info.history.map((items,i)=><div key={i}>{items.join(" · ")}</div>)}
    <p>{el?"Καταγεγραμμένα δείγματα":"Recorded gifts"} · {info.gifts.join(" · ")||"—"}</p>
  </div>:<p role="alert">{el?"Ιστορικό μη διαθέσιμο. Γράψτε τα δείγματα.":"History unavailable. Enter the samples manually."}</p>}
  <strong>{free?(el?"Δείγματα στο δέμα":"Samples in parcel"):(el?"Προτεινόμενα δείγματα":"Suggested samples")}</strong>
  {names.map((name,i)=>{
    const props={"aria-label":(el?"Δείγμα ":"Sample ")+(i+1),value:name,style:{padding:12,borderRadius:8,fontSize:17,width:"100%"},onChange:e=>setChosen(names.map((v,j)=>j===i?e.target.value:v))};
    return free?<input key={i} {...props} maxLength={90}/>:<select key={i} {...props}>{options.map(o=><option disabled={name!==o&&names.includes(o)} key={o}>{o}</option>)}</select>;
  })}
  {options.length>=count&&<button type="button" className="ps-secondary" onClick={()=>{setChosen(manual?null:names);setManual(!manual)}}>{manual?(el?"Προτάσεις":"Suggestions"):(el?"Άλλο δείγμα":"Other sample")}</button>}
  <button type="button" disabled={blocked||!valid} onClick={()=>confirm(names)}>{el?"Επιβεβαίωση δειγμάτων":"Confirm samples added"}</button>
 </div>;
}
