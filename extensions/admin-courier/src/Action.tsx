import {ReworkPanel} from './ReworkPanel';
import {ActionFrame} from './ActionFrame';
import {PrintFrame} from './PrintFrame';
import '@shopify/ui-extensions/preact';
import {render} from 'preact';
import {useEffect,useState} from 'preact/hooks';
import {call,preview} from './api';
export default ()=>render(<Actions/>,document.body);
type Result={ok?:boolean;message:string;pending?:boolean;shipmentId?:string;returnCoupon?:boolean};
const modes=[['reprint','Use existing voucher — print or send'],['create','Create voucher for unfulfilled order'],['additional','Generate additional voucher — keep previous'],['replace','Replace voucher — cancel previous'],['cancel','Cancel selected voucher'],['return','Geniki return voucher']];
export function Actions({printMode=false}:{printMode?:boolean}={}){
  const [data,setData]=useState<any>(null),[error,setError]=useState(''),[mode,setMode]=useState(printMode?'create':'reprint'),[employee,setEmployee]=useState(''),[date,setDate]=useState(''),[rows,setRows]=useState<any[]>([]),[confirmed,setConfirmed]=useState(false),[busy,setBusy]=useState(false),[results,setResults]=useState<Record<string, Result>>({}),[history,setHistory]=useState<Record<string, Result>>({}),[expanded,setExpanded]=useState<Record<string,boolean>>({}),[dateOpen,setDateOpen]=useState(false),[sending,setSending]=useState(false);
  useEffect(()=>{preview().then(d=>{setData(d);setDate(d.date);if(d.orders.length===1)setExpanded({[d.orders[0].id]:true});setRows(d.orders.map(o=>({...o,include:!o.blocked&&!o.pickup,carrier:o.courier,pieces:1,weight:1,pickupDate:'',cod:String(o.cod||0),shipmentId:o.shipments.filter(s=>s.active).length===1?o.shipments.find(s=>s.active).id:'',fulfillmentId:o.fulfillments.length===1?o.fulfillments[0].id:'',days:30,forcePickup:false,reprintConfirmed:false,returnCoupon:false})));}).catch(e=>setError(e.message));},[]);
  const change=(id,key,value)=>{setConfirmed(false);setRows(all=>all.map(r=>r.id===id?{...r,[key]:value}:r));};
  const selected=rows.filter(r=>r.include&&!r.blocked&&!history[r.id]?.ok);
  const hasVoucher=row=>row.shipments.some(s=>s.active);
  const reprinting=row=>mode==='reprint'||(mode==='create'&&hasVoucher(row));
  const needsEmployee=['create','replace','additional'].includes(mode)&&selected.some(row=>!reprinting(row));
  const existing=!printMode&&mode==='reprint';
  const actionLabel=printMode?'Prepare vouchers to print':mode==='additional'?'Generate new voucher':mode==='replace'?'Generate replacement voucher':modes.find(([v])=>v===mode)[1];
  function problem(row){
    if(reprinting(row)){
      if(!row.shipmentId)return 'Open details and choose the existing voucher to use.';
      if(mode==='create'&&!row.reprintConfirmed)return 'Voucher already exists: confirm reprinting it below. No new voucher will be created.';
      return '';
    }
    if(mode==='create'&&row.status==='FULFILLED')return 'Already fulfilled — use Reprint vouchers or Create additional voucher.';
    if(['replace','cancel','return'].includes(mode)&&!row.shipmentId)return 'Open details and choose the voucher.';
    if(mode==='additional'&&!row.fulfillmentId)return 'Open details and choose an existing fulfillment.';
    if(mode==='return'&&row.shipments.find(s=>s.id===row.shipmentId)?.carrier!=='Geniki')return 'Choose a Geniki voucher for the return.';
    return '';
  }
  function summary(row){
    const voucher=row.shipments.find(s=>s.id===row.shipmentId);
    const previous=voucher?`${voucher.carrier} · ${voucher.voucher} · ${voucher.status}`:'No voucher selected';
    if(['reprint','cancel','return'].includes(mode))return previous;
    if(reprinting(row))return `Reprint: ${previous}`;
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
            ?{ok:true,message:`${voucher.carrier} voucher ${voucher.voucher} ready to reprint.`,shipmentId:voucher.id,returnCoupon:row.returnCoupon}
            :await call('/api/admin-courier',{...row,orderId:row.id,operation:mode,employee,pickupDate:row.pickupDate||date,confirm:true});
          setResults(all=>({...all,[row.id]:result}));
        }catch(e){setResults(all=>({...all,[row.id]:{message:e instanceof Error?e.message:String(e),ok:false}}));}
      }
    }finally{setBusy(false);}
  }
  const done=Object.keys(results).length>0;
  const printable=rows.flatMap(row=>{
    const result=results[row.id]||history[row.id];
    return result?.ok&&result.shipmentId?[{orderId:row.id,shipmentId:result.shipmentId,returnCoupon:Boolean(result.returnCoupon)}]:[];
  });
  // Existing vouchers need no preparation or carrier request. New vouchers may
  // only be printed or queued using the exact successful issuance result IDs.
  const destinations=existing&&!selected.some(problem)?selected.map(row=>({orderId:row.id,shipmentId:row.shipmentId,returnCoupon:Boolean(row.returnCoupon)})):existing?[]:printable;
  const reworkSelection=destinations.map(({orderId,shipmentId})=>({orderId,shipmentId}));
  const canSend=!printMode&&['reprint','additional','replace'].includes(mode)&&destinations.length>0&&destinations.every(s=>!s.returnCoupon);
  const printHref=destinations.length?'app:/app/admin-voucher-print?'+new URLSearchParams({selection:JSON.stringify(destinations)}):undefined;
  const content=<s-stack direction="block" gap="base">
      {!data&&!error&&<s-spinner accessibilityLabel="Loading orders"/>}
      {error&&<s-banner tone="critical">{error}</s-banner>}
      {data&&<>
        <s-paragraph>{selected.length} of {rows.length} orders selected · maximum 50. Open an order only to review or change its settings.</s-paragraph>
        {!printMode&&<s-select label="Action" value={mode} disabled={busy||sending||done} onChange={e=>{setMode(e.currentTarget.value);setConfirmed(false);}}>{modes.filter(([value])=>value!=='create'&&(value!=='return'||rows.length===1)).map(([value,label])=><s-option key={value} value={value}>{label}</s-option>)}</s-select>}
        <s-paragraph>{mode==='reprint'?'Use the selected saved voucher: send packing work below, or choose Reprint here to print from admin.':mode==='additional'?'Step 1: generate a new voucher. Previous vouchers stay active; existing fulfillment status is preserved. Step 2: choose Send to Packing Station or Print here. Generating does not open a print page.':mode==='replace'?'Cancels only the selected voucher before generating its replacement. Once ready, choose Send to Packing Station or Print here.':mode==='cancel'?'Cancels only the selected carrier voucher. Shopify fulfillment is not cancelled.':mode==='return'?'Creates or reprints the existing Geniki return coupon. No Shopify return or refund is created.':'Creates vouchers for unfulfilled orders without an active voucher. If a voucher already exists, confirm reprinting it instead.'}</s-paragraph>
        {needsEmployee&&<>
          <s-select label="Prepared by" value={employee} disabled={busy||sending||done} onChange={e=>{setEmployee(e.currentTarget.value);setConfirmed(false);}}><s-option value="">Choose employee</s-option>{data.employees.map(e=><s-option key={e.id} value={e.id}>{e.name}</s-option>)}</s-select>
          <s-stack direction="inline" gap="small"><s-text>Pickup date for all orders: {date}</s-text><s-button variant="tertiary" disabled={busy||sending||done} onClick={()=>setDateOpen(!dateOpen)}>{dateOpen?'Hide date':'Change pickup date'}</s-button></s-stack>
          {dateOpen&&<s-date-field label="Batch pickup date" value={date} disabled={busy||sending||done} onChange={e=>{setDate(e.currentTarget.value);setConfirmed(false);}}/>}
        </>}
        {rows.filter(row=>history[row.id]).map(row=><s-banner key={row.id} tone="success">{row.name}: {history[row.id].message}</s-banner>)}
        {rows.filter(row=>!history[row.id]?.ok).map(row=><s-section key={row.id} heading={`${row.name} · ${row.country||''} · ${row.status||''}`}>
          <s-stack direction="block" gap="small">
            {row.blocked?<s-banner tone="warning">{row.blocked}</s-banner>:<s-checkbox label={row.pickup?'Store pickup — include and force courier shipment':'Include order'} checked={row.include} disabled={busy||sending||done} onChange={e=>{change(row.id,'include',e.currentTarget.checked);change(row.id,'forcePickup',row.pickup&&e.currentTarget.checked);}}/>}
            {!row.blocked&&<s-stack direction="inline" gap="small"><s-text>{summary(row)}</s-text><s-button variant="tertiary" onClick={()=>setExpanded(all=>({...all,[row.id]:!all[row.id]}))}>{expanded[row.id]?'Hide details':'Show details'}</s-button></s-stack>}
            {row.include&&!row.blocked&&problem(row)&&<s-banner tone="warning">{problem(row)}</s-banner>}
            {row.include&&!row.blocked&&mode==='create'&&hasVoucher(row)&&<s-checkbox label={`Voucher already exists for ${row.name} — reprint the selected voucher instead of creating a new one`} checked={row.reprintConfirmed} disabled={busy||sending||done} onChange={e=>change(row.id,'reprintConfirmed',e.currentTarget.checked)}/>}
            {row.include&&!row.blocked&&expanded[row.id]&&<>
              {(['replace','cancel','return','reprint'].includes(mode)||reprinting(row))&&<s-select label="Voucher" value={row.shipmentId} disabled={busy||sending||done} onChange={e=>{change(row.id,'shipmentId',e.currentTarget.value);change(row.id,'reprintConfirmed',false);change(row.id,'returnCoupon',false);}}><s-option value="">Choose voucher</s-option>{row.shipments.filter(s=>s.active).map(s=><s-option key={s.id} value={s.id}>{s.carrier} · {s.voucher} · {s.status}</s-option>)}</s-select>}
              {['create','additional','replace'].includes(mode)&&!reprinting(row)&&<>
                {mode!=='replace'&&<s-select label="Courier" value={row.carrier} disabled={busy||sending||done} onChange={e=>change(row.id,'carrier',e.currentTarget.value)}><s-option value="ACS">ACS</s-option><s-option value="Geniki">Geniki</s-option></s-select>}
                <s-number-field label="Parcels" value={String(row.pieces)} min={1} max={5} disabled={busy||sending||done} onChange={e=>change(row.id,'pieces',e.currentTarget.value)}/>
                <s-number-field label="Weight (kg)" value={String(row.weight)} min={0.01} step={0.01} disabled={busy||sending||done} onChange={e=>change(row.id,'weight',e.currentTarget.value)}/>
                <s-number-field label="COD (€) · 0 = no collection" value={row.cod} min={0} step={0.01} disabled={busy||done||row.country!=='GR'} onChange={e=>change(row.id,'cod',e.currentTarget.value)}/>
                <s-date-field label="Pickup date override (optional)" value={row.pickupDate} disabled={busy||sending||done} onChange={e=>change(row.id,'pickupDate',e.currentTarget.value)}/>
                {mode==='additional'&&<s-select label="Existing Shopify fulfillment" value={row.fulfillmentId} disabled={busy||sending||done} onChange={e=>change(row.id,'fulfillmentId',e.currentTarget.value)}><s-option value="">Choose fulfillment</s-option>{row.fulfillments.map(f=><s-option key={f.id} value={f.id}>{f.id.split('/').pop()} · {f.numbers.join(', ')}</s-option>)}</s-select>}
              </>}
              {reprinting(row)&&row.shipments.find(s=>s.id===row.shipmentId)?.returnSerial&&<s-checkbox label="Print Geniki return coupon instead" checked={row.returnCoupon} disabled={busy||sending||done} onChange={e=>change(row.id,'returnCoupon',e.currentTarget.checked)}/>}
              {mode==='return'&&<s-number-field label="Return coupon validity (days)" min={1} max={365} value={String(row.days)} disabled={busy||sending||done} onChange={e=>change(row.id,'days',e.currentTarget.value)}/>}
            </>}
            {results[row.id]&&<s-banner tone={results[row.id].pending?'info':results[row.id].ok?'success':'critical'}>{results[row.id].message}</s-banner>}
          </s-stack>
        </s-section>)}
        {(printMode||!existing&&!done)&&printable.length>0&&<s-stack direction="block" gap="small">
          <s-button variant="primary" href={printHref} disabled={busy||sending}>{printMode?'Open / print':'Print completed vouchers here'} · {printable.length} saved voucher(s)</s-button>
          <s-paragraph>Opens the labels generated by this operation. Printing does not issue another voucher.</s-paragraph>
        </s-stack>}
        {!existing&&!done&&<s-checkbox label={`Confirm ${actionLabel} for ${selected.length} selected orders with the settings above`} checked={confirmed} disabled={busy} onChange={e=>setConfirmed(e.currentTarget.checked)}/>}
        {done&&Object.values(results).some(r=>!r.ok&&!r.pending)&&<s-button disabled={busy||sending} onClick={()=>{const failed=new Set(Object.entries(results).filter(([,r])=>!r.ok).map(([id])=>id));setHistory(all=>({...all,...Object.fromEntries(Object.entries(results).filter(([,r])=>r.ok))}));setRows(all=>all.map(r=>({...r,include:failed.has(r.id)})));setResults({});setConfirmed(false);}}>Review and retry unsuccessful orders only</s-button>}
        {done&&<s-paragraph>Results are retained here. Do not repeat an ambiguous request. Successful orders must not be reissued. Reopen this action to inspect current vouchers; use the saved voucher choices below to send packing work or print here.</s-paragraph>}
        {!printMode&&destinations.length>0&&<s-paragraph>{existing?'Choose where to prepare and print these saved vouchers.':'Voucher generation is complete. Choose Send to Packing Station below or Print here in the footer. No print page opens unless you choose Print here.'}</s-paragraph>}
        {canSend&&!busy&&<ReworkPanel key={JSON.stringify(reworkSelection)} selection={reworkSelection} onBusyChange={setSending}/>}
        {!printMode&&destinations.some(s=>s.returnCoupon)&&<s-paragraph>Return coupons can be printed here. To send rework, select an outbound shipping voucher.</s-paragraph>}
        <s-link href="app:/app?view=daily">Open voucher history and recovery</s-link>
      </>}
    </s-stack>;
  const disabled=!confirmed||busy||sending||done||!selected.length||(needsEmployee&&!employee)||selected.some(problem);
  if(printMode)return <PrintFrame src={!(typeof navigator!=='undefined'&&/Android/i.test(navigator.userAgent||''))&&!busy&&printable.length?'/api/admin-courier-print?'+new URLSearchParams({selection:JSON.stringify(printable)}):undefined}>
    {content}
    <s-button variant="primary" disabled={disabled} loading={busy} onClick={execute}>{actionLabel} · {selected.length} order(s)</s-button>
    {printable.length>0&&!busy&&<s-paragraph>Vouchers ready. On Android, use Open / print saved vouchers above. On desktop, you can also use Shopify’s Print button.</s-paragraph>}
  </PrintFrame>;
  return <ActionFrame busy={busy||sending} heading={rows.length>1?'Batch voucher functions':'Voucher functions'} loading={!data&&!error}>
    {content}
    {(existing||(done&&destinations.length>0&&!busy))?
      <s-button slot="primary-action" variant="primary" href={printHref} disabled={busy||sending||!destinations.length}>{existing?'Reprint here':'Print here'} · {destinations.length} order(s)</s-button>:
      <s-button slot="primary-action" type="button" variant="primary" disabled={disabled} loading={busy} onClick={execute}>{done&&!busy?'Completed':actionLabel+' · '+selected.length+' order(s)'}</s-button>}
  </ActionFrame>;
}
