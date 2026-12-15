import type {Api} from '@shopify/ui-extensions/admin.order-index.selection-action.render';
declare const shopify: Api;
import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect,useState} from 'preact/hooks';
import {call,preview} from './api';
export default ()=>render(<Actions/>,document.body);
type Result={ok?:boolean;message:string;pending?:boolean};
const modes=[['create','Create voucher'],['additional','Create additional voucher'],['replace','Replace voucher'],['cancel','Cancel voucher'],['return','Geniki customer return']];
function Actions(){
  const [data,setData]=useState<any>(null),[error,setError]=useState(''),[mode,setMode]=useState('create'),[employee,setEmployee]=useState(''),[date,setDate]=useState(''),[rows,setRows]=useState<any[]>([]),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[results,setResults]=useState<Record<string, Result>>({}),[history,setHistory]=useState<Record<string, Result>>({});
  useEffect(()=>{preview().then(d=>{setData(d);setDate(d.date);setRows(d.orders.map(o=>({...o,include:!o.blocked&&!o.pickup,carrier:o.courier,pieces:1,weight:1,pickupDate:'',cod:String(o.cod||0),shipmentId:o.shipments.find(s=>s.active)?.id||'',fulfillmentId:o.fulfillments[0]?.id||'',days:30,forcePickup:false})));}).catch(e=>setError(e.message));},[]);
  const change=(id,key,value)=>{setConfirmed(false);setRows(all=>all.map(r=>r.id===id?{...r,[key]:value}:r));};
  const selected=rows.filter(r=>r.include&&!r.blocked&&!history[r.id]?.ok);
  async function execute(){
    setBusy(true);setError('');
    try{
      for(const row of selected){
        if(results[row.id])continue;
        setResults(all=>({...all,[row.id]:{message:'Processing…',pending:true}}));
        try{
          const result=await call('/api/admin-courier',{...row,orderId:row.id,operation:mode,employee,pickupDate:row.pickupDate||date,confirm:true});
          setResults(all=>({...all,[row.id]:result}));
        }catch(e){setResults(all=>({...all,[row.id]:{message:e instanceof Error?e.message:String(e),ok:false}}));}
      }
    }finally{setBusy(false);}
  }
  const done=Object.keys(results).length>0;
  return <s-admin-action heading="Courier Label" loading={!data&&!error}>
    <s-stack direction="block" gap="base">
      {error&&<s-banner tone="critical">{error}</s-banner>}
      {data&&<>
        <s-paragraph>{rows.length} orders · maximum 50. Select a voucher explicitly when an order has multiple shipments. Packing Station reservations remain protected.</s-paragraph>
        <s-select label="Action" value={mode} disabled={busy||done} onChange={e=>{setMode(e.currentTarget.value);setConfirmed(false);}}>{modes.filter(([value])=>value!=='return'||rows.length===1).map(([value,label])=><s-option key={value} value={value}>{label}</s-option>)}</s-select>
        <s-paragraph>{mode==='additional'?'Creates a new voucher. Previous vouchers stay active; existing fulfillment status is preserved.':mode==='replace'?'Cancels only the selected voucher before creating its replacement.':mode==='cancel'?'Cancels only the selected carrier voucher. Shopify fulfillment is not cancelled.':mode==='return'?'Creates or reprints the existing Geniki return coupon. No Shopify return or refund is created.':'Creates a shipment for unfulfilled orders. To print an existing voucher use Print → Courier Label · Print vouchers.'}</s-paragraph>
        {['create','replace','additional'].includes(mode)&&<>
          <s-select label="Prepared by" value={employee} disabled={busy||done} onChange={e=>{setEmployee(e.currentTarget.value);setConfirmed(false);}}><s-option value="">Choose employee</s-option>{data.employees.map(e=><s-option key={e.id} value={e.id}>{e.name}</s-option>)}</s-select>
          <s-date-field label="Batch pickup date" value={date} disabled={busy||done} onChange={e=>{setDate(e.currentTarget.value);setConfirmed(false);}}/>
        </>}
        {rows.filter(row=>history[row.id]).map(row=><s-banner key={row.id} tone="success">{row.name}: {history[row.id].message}</s-banner>)}
        {rows.filter(row=>!history[row.id]?.ok).map(row=><s-section key={row.id} heading={`${row.name} · ${row.country||''} · ${row.status||''}`}>
          <s-stack direction="block" gap="small">
            {row.blocked?<s-banner tone="warning">{row.blocked}</s-banner>:<s-checkbox label={row.pickup?'Store pickup — include and force courier shipment':'Include order'} checked={row.include} disabled={busy||done} onChange={e=>{change(row.id,'include',e.currentTarget.checked);change(row.id,'forcePickup',row.pickup&&e.currentTarget.checked);}}/>}
            {row.include&&!row.blocked&&<>
              {['replace','cancel','return'].includes(mode)&&<s-select label="Voucher" value={row.shipmentId} disabled={busy||done} onChange={e=>change(row.id,'shipmentId',e.currentTarget.value)}><s-option value="">Choose voucher</s-option>{row.shipments.filter(s=>s.active).map(s=><s-option key={s.id} value={s.id}>{s.carrier} · {s.voucher} · {s.status}</s-option>)}</s-select>}
              {['create','additional','replace'].includes(mode)&&<>
                {mode!=='replace'&&<s-select label="Courier" value={row.carrier} disabled={busy||done} onChange={e=>change(row.id,'carrier',e.currentTarget.value)}><s-option value="ACS">ACS</s-option><s-option value="Geniki">Geniki</s-option></s-select>}
                <s-number-field label="Parcels" value={String(row.pieces)} min={1} max={5} disabled={busy||done} onChange={e=>change(row.id,'pieces',e.currentTarget.value)}/>
                <s-number-field label="Weight (kg)" value={String(row.weight)} min={0.01} step={0.01} disabled={busy||done} onChange={e=>change(row.id,'weight',e.currentTarget.value)}/>
                <s-number-field label="COD (€) · 0 = no collection" value={row.cod} min={0} step={0.01} disabled={busy||done||row.country!=='GR'} onChange={e=>change(row.id,'cod',e.currentTarget.value)}/>
                <s-date-field label="Pickup date override (optional)" value={row.pickupDate} disabled={busy||done} onChange={e=>change(row.id,'pickupDate',e.currentTarget.value)}/>
                {mode==='additional'&&<s-select label="Existing Shopify fulfillment" value={row.fulfillmentId} disabled={busy||done} onChange={e=>change(row.id,'fulfillmentId',e.currentTarget.value)}><s-option value="">Choose fulfillment</s-option>{row.fulfillments.map(f=><s-option key={f.id} value={f.id}>{f.id.split('/').pop()} · {f.numbers.join(', ')}</s-option>)}</s-select>}
              </>}
              {mode==='return'&&<s-number-field label="Return coupon validity (days)" min={1} max={365} value={String(row.days)} disabled={busy||done} onChange={e=>change(row.id,'days',e.currentTarget.value)}/>}
            </>}
            {results[row.id]&&<s-banner tone={results[row.id].pending?'info':results[row.id].ok?'success':'critical'}>{results[row.id].message}</s-banner>}
          </s-stack>
        </s-section>)}
        {!done&&<s-checkbox label={`Confirm ${modes.find(([v])=>v===mode)[1]} for ${selected.length} selected orders with the settings above`} checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.currentTarget.checked)}/>}
        {done&&Object.values(results).some(r=>!r.ok&&!r.pending)&&<s-button disabled={busy} onClick={()=>{const failed=new Set(Object.entries(results).filter(([,r])=>!r.ok).map(([id])=>id));setHistory(all=>({...all,...Object.fromEntries(Object.entries(results).filter(([,r])=>r.ok))}));setRows(all=>all.map(r=>({...r,include:failed.has(r.id)})));setResults({});setConfirmed(false);}}>Review and retry unsuccessful orders only</s-button>}
        {done&&<s-paragraph>Results are retained here. Do not repeat an ambiguous request. Successful orders must not be reissued. Reopen this action to inspect current vouchers; use the Print menu to print saved labels.</s-paragraph>}
        <s-link href="app:/app?view=daily">Open voucher history and recovery</s-link>
      </>}
    </s-stack>
    <s-button slot="primary-action" variant="primary" disabled={!confirmed||busy||done||!selected.length||(['create','replace','additional'].includes(mode)&&!employee)} loading={busy} onClick={execute}>Confirm selected action</s-button>
    <s-button slot="secondary-actions" disabled={busy} onClick={()=>shopify.close()}>Close</s-button>
  </s-admin-action>;
}
