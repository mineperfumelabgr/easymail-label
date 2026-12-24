import {useEffect, useState, useRef} from "react";

async function request(params, op) {
  const response = await fetch("/packing-retail", {
    method:"POST", headers:{"Content-Type":"application/json"},
    body:JSON.stringify({...params, op}), signal:AbortSignal.timeout(15000)
  });
  const result = await response.json();
  if (result.error === "disabled") return {};
  if (!response.ok || result.error) throw Error(result.error);
  return result;
}

export default function OrderShelf({employee, orderId, line, unit, el, busy, lock, input}) {
  const id = line.id;
  const [status, set] = useState(null);
  const pending = useRef(false);
  useEffect(()=>{
    let live=true;
    request({employee,orderId,id,unit},"orderShelf")
      .then(data=>{if(live)set(data)})
      .catch(()=>{if(live)set({error:true})});
    return ()=>{live=false};
  },[employee,orderId,id,unit]);
  async function take(){
    if (pending.current || busy) return;
    if (!status.error && !window.confirm(
      line.title+" · "+(line.variantTitle||"")+"\n"+
      (el?"Πήρες 1 τεμάχιο από το φυσικό κατάστημα; Θα αφαιρεθεί από το ράφι.":"Did you take 1 unit from the store? It will be deducted from the shelf.")
    )) {input.current?.focus({preventScroll:true});return;}
    pending.current=true;
    lock(true);
    try {
      const params={employee,orderId,id,unit};
      const data=await request(params,status.error?"orderShelf":"takeOrderUnit");
      set(data);
    } catch {set({error:true})}
    finally {pending.current=false;lock(false)}
  }
  if (!status) return null;
  if (status.taken) return <strong role="status">{el?"✓ Από το κατάστημα · Σάρωσε το προϊόν":"✓ Taken from store · Scan this item"}</strong>;
  if (!status.error && status.shelf===undefined) return null;
  return <>
    {status.recommend && <div role="status" className="store-pick-tip">
      {el?"Δεν υπάρχει απόθεμα επάνω. Προτείνεται παραλαβή από το φυσικό κατάστημα.":"No stock upstairs. We recommend taking this item from the store."}
    </div>}
    <button type="button" className="ps-shelf-pick" disabled={busy||status.shelf===0} onClick={take}>
    {status.error ? (el?"Έλεγχος αποθέματος ξανά":"Recheck store stock") :
      (el?"Πάρε από το κατάστημα":"Take from store")+" · "+status.shelf}
  </button></>
}
