import {useTranslation} from "../components/Language";
import {Form,useLoaderData} from "react-router";
import {useState} from "react";
function duration(ms){
  const n=Math.round(ms/1000);return Math.floor(n/60)+"m "+String(n%60).padStart(2,"0")+"s";
}
export default function Performance({station=false}){
  const tr=useTranslation();
  const {range,from,to,today,rows,error}=useLoaderData();
  const [custom,set]=useState(range==="custom");
  const sum=k=>rows.reduce((n,r)=>n+r[k],0);
  return <main className="packing-station" style={{padding:20}}>
    {!station&&<h1>{tr("Performance")}</h1>}
    <Form method="get" className="ps-actions" key={range+from+to}>
      {station&&<input type="hidden" name="view" value="performance"/>}<select aria-label={tr("Period")} name="range" defaultValue={range} onChange={e=>set(e.target.value==="custom")}>
        <option value="today">{tr("Today")}</option><option value="yesterday">{tr("Yesterday")}</option>
        <option value="week">{tr("Last 7 days")}</option><option value="month">{tr("Last 30 days")}</option><option value="custom">{tr("Custom")}</option>
      </select>
      {custom&&<><label>{tr("From ")}<input type="date" name="from" defaultValue={from} max={today} required/></label>
        <label>{tr("To ")}<input type="date" name="to" defaultValue={to} max={today} required/></label></>}
      <button className="ps-primary">{tr("Apply")}</button>
    </Form>
    <p>{from} – {to}{tr(" · Athens time")}</p>
    <section className="ps-panel" style={{overflowX:"auto",padding:18}}>
      {error?<p role="alert">{tr(error)}</p>:!rows.length?<p>{tr("No recorded activity for this period.")}</p>:<>
      <h2>{sum("orders")}{tr(" completed · ")}{sum("parcels")}{tr(" parcels · ")}{sum("skips")}{tr(" skipped")}</h2>
      <table style={{width:"100%",borderSpacing:12,textAlign:"left"}}><thead><tr>
        {[tr("Operator"),tr("Orders"),tr("Parcels"),tr("Avg. active / order"),tr("Timed"),tr("Scan errors"),tr("Skipped"),tr("1 unit"),tr("2+ units"),tr("Pickup"),tr("Rework")].map(x=><th key={x}>{x}</th>)}
      </tr></thead><tbody>{rows.map((r,i)=><tr key={i}>
        {[r.name,r.orders,r.parcels,r.timed?duration(r.ms/r.timed):"—",r.timed,r.measured?r.errors:"—",r.skips,r.single,r.multi,r.pickup,r.rework].map((x,j)=><td key={j}>{x}</td>)}
      </tr>)}</tbody></table>
      <p>{tr("Active time is estimated for timed completions. Hidden tabs and time beyond 90 seconds of inactivity are excluded. Errors count rejected scans on completed or skipped work.")}</p>
      <small>{tr("Older orders without measurements contribute to totals only. Unit counts exclude pickups and reworks.")}</small>
      </>}
    </section>
  </main>;
}
