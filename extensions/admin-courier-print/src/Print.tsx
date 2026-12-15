import type {} from '@shopify/ui-extensions/admin.order-index.selection-print-action.render';
import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect,useState} from 'preact/hooks';
import {preview} from '../../admin-courier/src/api';
export default ()=>render(<Print/>,document.body);
function Print(){
  const [data,setData]=useState<any>(null),[error,setError]=useState(''),[selection,setSelection]=useState<Record<string,boolean>>({}),[src,setSrc]=useState<string|undefined>(undefined);
  useEffect(()=>{preview().then(setData).catch(e=>setError(e.message));},[]);
  function choose(id:string,value:boolean){setSrc(undefined);setSelection(all=>({...all,[id]:value}));}
  const chosen=(data?.orders||[]).flatMap(order=>order.shipments.filter(s=>s.active).flatMap(s=>[
    ...(selection[s.id]?[{orderId:order.id,shipmentId:s.id}]:[]),
    ...(selection['return:'+s.id]?[{orderId:order.id,shipmentId:s.id,returnCoupon:true}]:[]),
  ]));
  return <s-admin-print-action src={src}>
    {error&&<s-banner tone="critical">{error}</s-banner>}
    {!data&&!error&&<s-spinner accessibilityLabel="Loading saved vouchers"/>}
    {data?.orders.map(order=><s-section key={order.id} heading={order.name}>
      {order.shipments.filter(s=>s.active).map(s=><s-stack key={s.id} direction="block" gap="small">
        <s-checkbox label={`${s.carrier} · ${s.voucher}`} checked={Boolean(selection[s.id])} onChange={e=>choose(s.id,e.currentTarget.checked)}/>
        {s.returnSerial&&<s-checkbox label={`Geniki return · ${s.returnSerial}`} checked={Boolean(selection['return:'+s.id])} onChange={e=>choose('return:'+s.id,e.currentTarget.checked)}/>}
      </s-stack>)}
      {!order.shipments.some(s=>s.active)&&<s-paragraph>No active vouchers available.</s-paragraph>}
    </s-section>)}
    <s-button disabled={!chosen.length||chosen.length>50} onClick={()=>setSrc('/api/admin-courier-print?'+new URLSearchParams({selection:JSON.stringify(chosen)}))}>Preview {chosen.length} vouchers to reprint</s-button>
    <s-paragraph>Reprint only: select up to 50 existing vouchers. All parcel labels are included. This action never creates a new voucher.</s-paragraph>
  </s-admin-print-action>;
}
