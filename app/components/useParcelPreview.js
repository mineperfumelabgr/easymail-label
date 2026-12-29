import {useEffect,useState} from "react";
import {fetchQR} from "../services/packing-qr";
import {combinedJobs,printerSettings} from "../services/bluetooth-printer.client";

// Only the currently assigned session owns the in-memory thermal commands.
export function useParcelPreview(pending,direct,started){
  const key=direct&&pending?.state==="label"&&pending.finishSamples!=null?
    JSON.stringify([pending.id,pending.carrier,pending.labels]):null;
  const [snapshot,set]=useState(null);
  const [manual,retry]=useState(null);
  const round=manual?.key===key?manual.round:0;
  const id=pending?.id;
  useEffect(()=>{
    if(!key){set(null);return}
    const controller=new AbortController(),signal=controller.signal;
    const start=started.current?.id===id?started.current.time:performance.now();
    const update=fields=>{if(!signal.aborted)set({key,round,seconds:Math.round((performance.now()-start)/1000),...fields})};
    let phase="qr";
    async function prepare(){
      try{
        const source=fetchQR(id,()=>{},fetch,undefined,{kind:"voucher",attempts:2,signal}).catch(()=>null);
        const qr=await fetchQR(id,attempt=>update({phase,attempt}),fetch,undefined,{signal,attempts:round?3:18});
        signal.throwIfAborted();
        phase="voucher";
        update({phase});
        const voucher=await source;
        if(!voucher)throw Error("Voucher unavailable");
        signal.throwIfAborted();
        phase="compose";
        update({phase});
        const settings={...printerSettings(),compression:"raw"};
        const jobs=await combinedJobs(voucher,qr,settings,()=>{});
        update({phase:"ready",jobs,settings,qr});
      }catch{update({phase:"failed",failedAt:phase})}
    }
    prepare();
    return ()=>controller.abort();
  },[key,id,round,started]);
  const active=key&&snapshot?.key===key&&snapshot.round===round?snapshot:null;
  return {...active,key,retry:()=>retry({key,round:round+1})};
}
