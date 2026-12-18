import {useState} from 'preact/hooks';
import {call} from './api';

export function ReworkPanel({row,locked,update}){
 const [busy,lock]=useState(false),[error,setError]=useState('');
 const order=row.packing;
 async function load(search=false){
   lock(true);setError('');
   try{
     const params=search?{q:order.query}:{orderId:row.id};
     const data=await call('/api/admin-rework?'+new URLSearchParams(params));
     if(search)update({...order,suggestions:data.items});
     else update({orderId:row.id,same:true,items:data.items,originalItems:data.items,note:''});
   }catch(e){setError(e instanceof Error?e.message:String(e));}finally{lock(false);}
 }
 function search(_order){return load(true);}
 function change(_id,key,value){
   update({...order,[key]:value,...(key==='items'?{suggestions:[]}:{}),...(key==='same'&&value?{items:order.originalItems}:{})});
 }
 return <s-stack direction="block" gap="small">
   {error&&<s-banner tone="critical">{error}</s-banner>}
   {!order?<s-button disabled={locked||busy} loading={busy} onClick={()=>load()}>Review products and instructions</s-button>:<>
      <s-select label="Products to prepare" value={order.same?'same':'custom'} disabled={locked||busy} onChange={e=>{change(order.orderId,'same',e.currentTarget.value==='same');}}><s-option value="same">Same products as original order</s-option><s-option value="custom">Customize products and quantities</s-option></s-select>
      {order.items.map((line,i)=><s-stack key={line.id} direction="block" gap="small"><s-text>{line.title} · {line.variantTitle} · {line.quantity} unit(s)</s-text>{!order.same&&<s-number-field label={'Quantity · '+line.title} min={0} max={100} value={String(line.quantity)} disabled={locked||busy} onChange={e=>{const value=e.currentTarget.value;change(order.orderId,'items',order.items.map((l,n)=>n===i?{...l,quantity:value}:l));}}/>}</s-stack>)}
      {!order.same&&<><s-banner tone="warning">Packing instructions only. Shopify order and inventory will not change.</s-banner><s-text-field label="Add a different product from Shopify" value={order.query||''} disabled={locked||busy} onChange={e=>change(order.orderId,'query',e.currentTarget.value)}/><s-button disabled={locked||busy||(order.query||'').trim().length<2} onClick={()=>search(order)}>Search products</s-button>{(order.suggestions||[]).map(line=><s-button key={line.id} disabled={locked||busy} onClick={()=>{const existing=order.items.find(i=>i.id===line.id);change(order.orderId,'items',existing?order.items.map(i=>i.id===line.id?{...i,quantity:Number(i.quantity)+1}:i):[...order.items,line]);}}>Add · {line.title} · {line.variantTitle}</s-button>)}</>}
      <s-text-area label="Rework instructions for the packing operator" value={order.note} maxLength={2000} disabled={locked||busy} onChange={e=>change(order.orderId,'note',e.currentTarget.value)}/>
   </>}
 </s-stack>;
}
