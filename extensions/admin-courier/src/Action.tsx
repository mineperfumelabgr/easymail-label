import {ReworkPanel} from './ReworkPanel';
import {ActionFrame} from './ActionFrame';
import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect,useState} from 'preact/hooks';
import {call,preview} from './api';
export default ()=>render(<Actions/>,document.body);
type Result={ok?:boolean;message:string;pending?:boolean;shipmentId?:string;queued?:boolean;returnCoupon?:boolean};
const modes=[['reprint','Reprint voucher'],['additional','New shipment · keep previous'],['replace','Replace voucher · cancel previous'],['cancel','Cancel selected voucher'],['return','Geniki return voucher']];
export function Actions(){
  const [data,setData]=useState<any>(null),[error,setError]=useState(''),[mode,setMode]=useState('reprint'),[employee,setEmployee]=useState(''),[date,setDate]=useState(''),[rows,setRows]=useState<any[]>([]),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[results,setResults]=useState<Record<string, Result>>({}),[history,setHistory]=useState<Record<string, Result>>({}),[expanded,setExpanded]=useState<Record<string,boolean>>({}),[dateOpen,setDateOpen]=useState(false);
  useEffect(()=>{preview().then(d=>{setData(d);setDate(d.date);if(d.orders.length===1)setExpanded({[d.orders[0].id]:true});setRows(d.orders.map(o=>({...o,include:!o.blocked&&!o.pickup,carrier:o.courier,pieces:1,weight:1,pickupDate:'',cod:String(o.cod||0),shipmentId:o.shipments.filter(s=>s.active).length===1?o.shipments.find(s=>s.active).id:'',fulfillmentId:o.fulfillments.length===1?o.fulfillments[0].id:'',days:30,forcePickup:false,returnCoupon:false})));}).catch(e=>setError(e.message));},[]);
  const change=(id,key,value)=>{setConfirmed(false);setRows(all=>all.map(r=>r.id===id?{...r,[key]:value}:r));};
  const selected=rows.filter(r=>r.include&&!r.blocked&&!history[r.id]?.ok);
  const reprinting=row=>mode==='reprint';
  const needsEmployee=['replace','additional'].includes(mode)&&selected.some(row=>!reprinting(row));
  const actionLabel=mode==='additional'?'Create and send new shipment':mode==='cancel'?'Cancel voucher':'Send to Packing Station';
  function problem(row){
    if(reprinting(row)){
      if(!row.shipmentId)return 'Open details and choose the existing voucher to use.';
      return '';
    }
    if(['replace','cancel','return'].includes(mode)&&!row.shipmentId)return 'Open details and choose the voucher.';
    if(['additional','replace'].includes(mode)&&row.status!=='FULFILLED')return 'Complete this order in Packing Station first.';
    if(mode==='additional'&&!row.fulfillmentId)return 'Open details and choose an existing fulfillment.';
    if(mode==='return'&&row.shipments.find(s=>s.id===row.shipmentId)?.carrier!=='Geniki')return 'Choose a Geniki voucher for the return.';
    return '';
  }
  function summary(row){
    const voucher=row.shipments.find(s=>s.id===row.shipmentId);
    const previous=voucher?`${voucher.carrier} · ${voucher.voucher} · ${voucher.status}`:'No voucher selected';
    if(['reprint','cancel','return'].includes(mode))return previous;

    const amount=Number(row.cod);
    const settings=`${mode==='replace'&&voucher?voucher.carrier:row.carrier} · ${row.pieces} parcel(s) · ${row.weight} kg · ${amount>0?'COD €'+amount.toFixed(2):'No COD'} · Pickup ${row.pickupDate||date}`;
    return mode==='replace'?`${previous} → New: ${settings}`:mode==='additional'?`${settings} · Fulfillment ${row.fulfillmentId?.split('/').pop()||'not selected'}`:settings;
  }
  async function execute(){
    setBusy(true);setError('');
    try{
      for(const row of selected){
        if(results[row.id])continue;
        setResults(all=>({...all,[row.id]:{message:'Processing…',pending:true}}));
        try{
          const voucher=row.shipments.find(s=>s.id===row.shipmentId&&s.active);
          const result=reprinting(row)
            ?await call('/api/admin-rework',{orderId:row.id,shipmentId:voucher.id,workflow:row.returnCoupon?'return':'reprint',same:true,confirm:true,token:row.token})
            :await call('/api/admin-courier',{...row,shipmentId:mode==='additional'?undefined:row.shipmentId,shipments:undefined,packing:mode==='additional'&&row.packing?{same:row.packing.same,note:row.packing.note,items:row.packing.items.filter(i=>Number(i.quantity)>0).map(({id,quantity})=>({id,quantity}))}:undefined,orderId:row.id,operation:mode,employee,pickupDate:row.pickupDate||date,confirm:true});
          const queuedFailed=mode==='additional'&&result.queued===false;
          setResults(all=>({...all,[row.id]:queuedFailed?{...result,ok:false}:result}));
        }catch(e){setResults(all=>({...all,[row.id]:{message:e instanceof Error?e.message:String(e),ok:false}}));}
      }
    }finally{setBusy(false);}
  }
  const done=Object.keys(results).length>0;
  const content=<s-stack direction="block" gap="base">
      {!data&&!error&&<s-spinner accessibilityLabel="Loading orders"/>}
      {error&&<s-banner tone="critical">{error}</s-banner>}
      {data&&<>
        <s-paragraph>{selected.length} of {rows.length} orders selected · maximum 50. Open an order only to review or change its settings.</s-paragraph>
        {<s-select label="Action" value={mode} disabled={busy||done} onChange={e=>{setMode(e.currentTarget.value);setConfirmed(false);}}>{modes.filter(([value])=>(value!=='return'||rows.length===1)).map(([value,label])=><s-option key={value} value={value}>{label}</s-option>)}</s-select>}
        <s-paragraph>{mode==='additional'?'Keep previous vouchers active. Confirm to issue a new voucher and automatically send it to Packing Station. Only the new voucher will be sent.':mode==='replace'?'The selected voucher will be cancelled and its replacement sent to Packing Station.':mode==='cancel'?'Cancel the selected voucher only. Shopify fulfillment remains unchanged.':'Labels are printed on the packing tablet.'}</s-paragraph>
        {needsEmployee&&<>
          <s-select label="Prepared by" value={employee} disabled={busy||done} onChange={e=>{setEmployee(e.currentTarget.value);setConfirmed(false);}}><s-option value="">Choose employee</s-option>{data.employees.map(e=><s-option key={e.id} value={e.id}>{e.name}</s-option>)}</s-select>
          <s-stack direction="inline" gap="small"><s-text>Pickup date for all orders: {date}</s-text><s-button variant="tertiary" disabled={busy||done} onClick={()=>setDateOpen(!dateOpen)}>{dateOpen?'Hide date':'Change pickup date'}</s-button></s-stack>
          {dateOpen&&<s-date-field label="Batch pickup date" value={date} disabled={busy||done} onChange={e=>{setDate(e.currentTarget.value);setConfirmed(false);}}/>}
        </>}
        {rows.filter(row=>history[row.id]).map(row=><s-banner key={row.id} tone="success">{row.name}: {history[row.id].message}</s-banner>)}
        {rows.filter(row=>!history[row.id]?.ok).map(row=><s-section key={row.id} heading={`${row.name} · ${row.country||''} · ${row.status||''}`}>
          <s-stack direction="block" gap="small">
            {row.blocked?<s-banner tone="warning">{row.blocked}</s-banner>:<s-checkbox label={row.pickup?'Store pickup — include and force courier shipment':'Include order'} checked={row.include} disabled={busy||done} onChange={e=>{change(row.id,'include',e.currentTarget.checked);change(row.id,'forcePickup',row.pickup&&e.currentTarget.checked);}}/>}
            {!row.blocked&&<s-stack direction="inline" gap="small"><s-text>{summary(row)}</s-text><s-button variant="tertiary" onClick={()=>setExpanded(all=>({...all,[row.id]:!all[row.id]}))}>{expanded[row.id]?'Hide details':'Show details'}</s-button></s-stack>}
            {row.include&&!row.blocked&&problem(row)&&<s-banner tone="warning">{problem(row)}</s-banner>}
            {row.include&&!row.blocked&&expanded[row.id]&&<>
              {(['replace','cancel','return','reprint'].includes(mode)||reprinting(row))&&<s-select label="Voucher" value={row.shipmentId} disabled={busy||done} onChange={e=>{change(row.id,'shipmentId',e.currentTarget.value);change(row.id,'reprintConfirmed',false);change(row.id,'returnCoupon',false);}}><s-option value="">Choose voucher</s-option>{row.shipments.filter(s=>s.active).map(s=><s-option key={s.id} value={s.id}>{s.carrier} · {s.voucher} · {s.status}</s-option>)}</s-select>}
              {['additional','replace'].includes(mode)&&!reprinting(row)&&<>
                {mode!=='replace'&&<s-select label="Courier" value={row.carrier} disabled={busy||done} onChange={e=>change(row.id,'carrier',e.currentTarget.value)}><s-option value="ACS">ACS</s-option><s-option value="Geniki">Geniki</s-option></s-select>}
                <s-number-field label="Parcels" value={String(row.pieces)} min={1} max={5} disabled={busy||done} onChange={e=>change(row.id,'pieces',e.currentTarget.value)}/>
                <s-number-field label="Weight (kg)" value={String(row.weight)} min={0.01} step={0.01} disabled={busy||done} onChange={e=>change(row.id,'weight',e.currentTarget.value)}/>
                <s-number-field label="COD (€) · 0 = no collection" value={row.cod} min={0} step={0.01} disabled={busy||done||row.country!=='GR'} onChange={e=>change(row.id,'cod',e.currentTarget.value)}/>
                <s-date-field label="Pickup date override (optional)" value={row.pickupDate} disabled={busy||done} onChange={e=>change(row.id,'pickupDate',e.currentTarget.value)}/>
                {mode==='additional'&&row.status==='FULFILLED'&&<ReworkPanel row={row} locked={busy||done} update={packing=>change(row.id,'packing',packing)}/>}
                {mode==='additional'&&row.fulfillments.length>1&&<s-select label="Existing Shopify fulfillment" value={row.fulfillmentId} disabled={busy||done} onChange={e=>change(row.id,'fulfillmentId',e.currentTarget.value)}><s-option value="">Choose fulfillment</s-option>{row.fulfillments.map(f=><s-option key={f.id} value={f.id}>{f.id.split('/').pop()}</s-option>)}</s-select>}
              </>}
              {reprinting(row)&&row.shipments.find(s=>s.id===row.shipmentId)?.returnSerial&&<s-checkbox label="Send Geniki return coupon instead" checked={row.returnCoupon} disabled={busy||done} onChange={e=>change(row.id,'returnCoupon',e.currentTarget.checked)}/>}
              {mode==='return'&&<s-number-field label="Return coupon validity (days)" min={1} max={365} value={String(row.days)} disabled={busy||done} onChange={e=>change(row.id,'days',e.currentTarget.value)}/>}
            </>}
            {results[row.id]&&<s-banner tone={results[row.id].pending?'info':results[row.id].queued===false?'warning':results[row.id].ok?'success':'critical'}>{results[row.id].message}</s-banner>}
          </s-stack>
        </s-section>)}
        {!done&&<s-checkbox label={`Confirm ${actionLabel} for ${selected.length} selected orders with the settings above`} checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.currentTarget.checked)}/>}
        {done&&Object.values(results).some(r=>!r.ok&&!r.pending)&&<s-button disabled={busy} onClick={()=>{const failed=new Set(Object.entries(results).filter(([,r])=>!r.ok).map(([id])=>id));setHistory(all=>({...all,...Object.fromEntries(Object.entries(results).filter(([,r])=>r.ok))}));setRows(all=>all.map(r=>({...r,include:failed.has(r.id)})));setResults({});setConfirmed(false);}}>Review and retry unsuccessful orders only</s-button>}
        <s-link href="app:/app?view=daily">Open voucher history and recovery</s-link>
      </>}
    </s-stack>;
  const disabled=!confirmed||busy||done||!selected.length||(needsEmployee&&!employee)||selected.some(problem);
  return <ActionFrame busy={busy} heading={rows.length>1?'Batch voucher functions':'Voucher functions'} loading={!data&&!error}>
    {content}
    {!done&&
      <s-button slot="primary-action" type="button" variant="primary" disabled={disabled} loading={busy} onClick={execute}>{done&&!busy?'Completed':actionLabel+' · '+selected.length+' order(s)'}</s-button>}
  </ActionFrame>;
}
