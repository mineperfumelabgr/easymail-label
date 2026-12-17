import {useState} from 'react';
import {useFetcher,useLoaderData} from 'react-router';
import {OperationsNav} from './PackingOperations';
import {ShippingLabelPrint} from './BluetoothShippingLabel';
import {scanGuidedProduct,nextPackingLine,allVerified,giftSampleCount,manualReasons,manualProduct} from '../services/packing-station';
import '../styles/packing-station.css';

function ReworkTask({task,employee}){
 const fetcher=useFetcher(),busy=fetcher.state!=='idle';
 const [counts,setCounts]=useState({}),[checks,setChecks]=useState([]),[code,setCode]=useState(''),[error,setError]=useState(''),[note,setNote]=useState(false),[samples,setSamples]=useState(false),[wishes,setWishes]=useState(false),[reason,setReason]=useState('');
 const owned=task.employeeId===employee.id,active=nextPackingLine(task.items,counts),sampleCount=giftSampleCount(task.items);
 function send(intent,extra={}){setError('');fetcher.submit({intent,reworkId:task.id,...extra},{method:'post',action:'/packing?view=rework'});}
 function scan(event){event.preventDefault();const result=scanGuidedProduct(task.items,counts,code);if(result.error)setError(result.error);else{setCounts(result.counts);setChecks(all=>[...all,{type:'scan',code}]);setError('');}setCode('');}
 function force(){const result=manualProduct(task.items,counts,active?.id,reason);if(result.error){setError(result.error);return;}setCounts(result.counts);setChecks(all=>[...all,{type:'manual',id:active.id,reason}]);setReason('');setError('');}
 const complete=allVerified(task.items,counts,true)&&(!task.note||note)&&(!sampleCount||samples)&&wishes;
 return <article className="ps-panel ps-rework-card">
  <header><span className="ps-rework-badge">ADMIN REWORK</span><h2>{task.orderName}</h2><strong>{task.carrier} · {task.voucher}</strong><p>{task.status==='queued'?'Waiting for operator':task.status==='packing'?'Repacking products':'Verify existing shipping label'}</p></header>
  <details open={task.status!=="queued"}><summary>Products and rework instructions · {task.items.reduce((n,line)=>n+line.quantity,0)} unit(s)</summary>
  {task.note&&<section className="ps-note"><strong>Rework instructions</strong><p style={{whiteSpace:'pre-wrap'}}>{task.note}</p></section>}
  <ul>{task.items.map(line=><li key={line.id}>{line.title} · {line.variantTitle} · <strong>{counts[line.id]||0} / {line.quantity}</strong></li>)}</ul></details>
  {task.status==='queued'?<button className="ps-primary" disabled={busy} onClick={()=>send('reworkClaim')}>Start rework</button>:owned&&task.status==='packing'?<>
    {active&&<form onSubmit={scan} className="ps-fields"><label className="ps-field">Scan {active.title} · {active.variantTitle}<input value={code} onChange={e=>setCode(e.target.value)} autoComplete="off" disabled={busy}/></label><button disabled={busy||!code}>Check barcode</button></form>}
    {active&&<details><summary>Product barcode unavailable</summary><select value={reason} onChange={e=>setReason(e.target.value)}><option value="">Choose a reason</option>{Object.entries(manualReasons).map(([key,label])=><option key={key} value={key}>{label}</option>)}</select><button disabled={busy||!reason} onClick={force}>Confirm one unit manually</button></details>}
    {task.note&&<label className="ps-field"><input type="checkbox" checked={note} onChange={e=>setNote(e.target.checked)}/> Instructions read and followed</label>}
    {sampleCount>0&&<label className="ps-field"><input type="checkbox" checked={samples} onChange={e=>setSamples(e.target.checked)}/> Added {sampleCount} complimentary samples</label>}
    <label className="ps-field"><input type="checkbox" checked={wishes} onChange={e=>setWishes(e.target.checked)}/> Wishes card added</label>
    <button className="ps-primary" disabled={busy||!complete} onClick={()=>send('reworkPrint',{checks:JSON.stringify(checks),note:task.note,samples:String(sampleCount),wishes:'yes'})}>Print linked voucher · {task.voucher}</button>
    <button className="ps-secondary" disabled={busy} onClick={()=>send('reworkRelease')}>Return to rework queue</button>
  </>:owned&&<>
    <button className="ps-primary" disabled={busy} onClick={()=>send('reworkPrint')}>Reprint linked voucher</button>
    <fetcher.Form method="post" action="/packing?view=rework"><input type="hidden" name="intent" value="reworkScan"/><input type="hidden" name="reworkId" value={task.id}/><label className="ps-field">Scan the printed parcel label<input name="barcode" required autoComplete="off" disabled={busy}/></label><button disabled={busy}>Verify parcel</button></fetcher.Form>
    <p>{task.verified.length} / {task.labels.length} parcel labels verified</p>
  </>}
  {fetcher.data?.pdf&&fetcher.data.reworkId===task.id&&<ShippingLabelPrint result={fetcher.data} standalone/>}
  {(error||fetcher.data?.error)&&<p role="alert" className="ps-feedback ps-error">{error||fetcher.data.error}</p>}
 </article>;
}
export function PackingReworks(){const {reworks,employee}=useLoaderData();return <main className="packing-station ps-standalone"><OperationsNav view="rework"/><h1>Admin rework</h1><p>Prepare only the listed products. The linked voucher is reused; this flow never creates another shipment or fulfillment.</p>{!reworks.length&&<p>No rework requests waiting.</p>}{reworks.map(task=><ReworkTask key={task.id+':'+task.status} task={task} employee={employee}/>)}</main>;}
