import {useEffect,useState} from 'preact/hooks';
import {call} from './api';
export function ReworkPanel({selection,onBusyChange}:{selection:{orderId:string;shipmentId:string}[];onBusyChange?:(busy:boolean)=>void}){
 const [orders,setOrders]=useState<any[]>([]),[busy,setBusy]=useState(false),[error,setError]=useState(''),[results,setResults]=useState<Record<string,string>>({});
 function lock(value:boolean){setBusy(value);onBusyChange?.(value);}
 useEffect(()=>()=>onBusyChange?.(false),[onBusyChange]);
 async function open(){lock(true);setError('');try{const d=await call('/api/admin-rework?'+new URLSearchParams({selection:JSON.stringify(selection)}));setOrders(d.orders.map(o=>({...o,originalItems:o.items,same:true,note:'',include:true})));}catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock(false);}}
 async function cancel(order){lock(true);setError('');try{const result=await call('/api/admin-rework',{orderId:order.orderId,token:order.token,cancel:true,reworkId:order.queued.id,confirm:true});setResults(all=>({...all,[order.orderId]:result.message}));}catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock(false);}}
 async function search(order){lock(true);setError('');try{const result=await call('/api/admin-rework?'+new URLSearchParams({q:order.query||''}));change(order.orderId,'suggestions',result.items);}catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock(false);}}
 function change(id,key,value){setOrders(all=>all.map(o=>o.orderId===id?{...o,[key]:value}:o));}
 async function send(){lock(true);setError('');try{for(const order of orders.filter(o=>o.include&&!o.queued&&!results[o.orderId])){try{const result=await call('/api/admin-rework',{...order,items:order.items.filter(i=>Number(i.quantity)>0),confirm:true});setResults(all=>({...all,[order.orderId]:result.message}));}catch(e){setError(order.name+': '+(e instanceof Error?e.message:String(e)));break;}}}finally{lock(false);}}
 return <s-section heading="Send to Packing Station · Rework">
  <s-paragraph>Repack the original products or choose quantities. Choose products and instructions, then confirm the packing request. The selected voucher stays linked; no print page, new voucher or fulfillment is created.</s-paragraph>
  {!orders.length&&<s-button disabled={busy||!selection.length||selection.some(s=>!s.shipmentId)} loading={busy} onClick={open}>Send to Packing Station</s-button>}
  {error&&<s-banner tone="critical">{error}</s-banner>}
  {orders.map(order=><s-section key={order.orderId} heading={order.name+' · '+order.carrier+' · '+order.voucher}>
    {results[order.orderId]?<s-banner tone="success">{results[order.orderId]}</s-banner>:order.queued?<><s-banner tone="warning">Already in Packing Station · {order.queued.status}</s-banner><s-checkbox label="Cancel this packing request; tell the operator to stop. Voucher remains active." checked={!!order.cancelConfirmed} disabled={busy} onChange={e=>change(order.orderId,'cancelConfirmed',e.currentTarget.checked)}/><s-button disabled={busy||!order.cancelConfirmed} onClick={()=>cancel(order)}>Cancel packing request</s-button></>:<>
      <s-checkbox label="Include in packing request" checked={order.include} disabled={busy} onChange={e=>change(order.orderId,'include',e.currentTarget.checked)}/>
      <s-select label="Products to prepare" value={order.same?'same':'custom'} disabled={busy} onChange={e=>{change(order.orderId,'same',e.currentTarget.value==='same');if(e.currentTarget.value==='same')change(order.orderId,'items',order.originalItems);}}><s-option value="same">Same products as original order</s-option><s-option value="custom">Customize products and quantities</s-option></s-select>
      {order.items.map((line,i)=><s-stack key={line.id} direction="block" gap="small"><s-text>{line.title} · {line.variantTitle} · {line.quantity} unit(s)</s-text>{!order.same&&<s-number-field label={'Quantity · '+line.title} min={0} max={100} value={String(line.quantity)} disabled={busy} onChange={e=>change(order.orderId,'items',order.items.map((l,n)=>n===i?{...l,quantity:e.currentTarget.value}:l))}/>}</s-stack>)}
      {!order.same&&<><s-text-field label="Add a different product from Shopify" value={order.query||''} disabled={busy} onChange={e=>change(order.orderId,'query',e.currentTarget.value)}/><s-button disabled={busy||(order.query||'').trim().length<2} onClick={()=>search(order)}>Search products</s-button>{(order.suggestions||[]).map(line=><s-button key={line.id} disabled={busy} onClick={()=>{const existing=order.items.find(i=>i.id===line.id);change(order.orderId,'items',existing?order.items.map(i=>i.id===line.id?{...i,quantity:Number(i.quantity)+1}:i):[...order.items,line]);change(order.orderId,'suggestions',[]);}}>Add · {line.title} · {line.variantTitle}</s-button>)}</>}
      <s-text-area label="Rework instructions for the packing operator" value={order.note} maxLength={2000} disabled={busy} onChange={e=>change(order.orderId,'note',e.currentTarget.value)}/>
    </>}
  </s-section>)}
  {orders.some(o=>o.include&&!o.queued&&!results[o.orderId])&&<s-button variant="primary" disabled={busy} loading={busy} onClick={send}>Confirm · Send to Packing Station</s-button>}
 </s-section>;
}
