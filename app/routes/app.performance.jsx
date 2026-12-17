import {Form,useLoaderData} from "react-router";
import {useState} from "react";
import {authenticate} from "../shopify.server";
import db from "../db.server";
import {summarize} from "../services/packing-metrics";
import "../styles/packing-station.css";

const clock=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"});
const day=d=>clock.format(d);
const presets={today:0,yesterday:1,week:6,month:29};
const valid=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export async function loader({request}){
  const {session}=await authenticate.admin(request);
  const p=new URL(request.url).searchParams,today=day(new Date());
  const range=Object.hasOwn(presets,p.get("range"))||p.get("range")==="custom"?p.get("range"):"today";
  const from=range==="custom"?p.get("from"):new Date(Date.parse(today)-presets[range]*86400000).toISOString().slice(0,10);
  const to=range==="custom"?p.get("to"):range==="yesterday"?from:today;
  if(!valid(from)||!valid(to)||from>to||to>today)return {range,from:today,to:today,today,rows:[],error:"Select a valid date range through today."};
  const events=await db.packingAudit.findMany({where:{shop:session.shop,action:{in:["completed","skip"]},createdAt:{gte:new Date(Date.parse(from)-86400000),lt:new Date(Date.parse(to)+86400000)}},select:{employeeId:true,employeeName:true,createdAt:true,action:true,details:true},orderBy:{createdAt:"desc"}});
  return {range,from,to,today,rows:summarize(events.filter(e=>day(e.createdAt)>=from&&day(e.createdAt)<=to))};
}
function duration(ms){
  const n=Math.round(ms/1000);return Math.floor(n/60)+"m "+String(n%60).padStart(2,"0")+"s";
}
export default function Performance(){
  const {range,from,to,today,rows,error}=useLoaderData();
  const [custom,set]=useState(range==="custom");
  const sum=k=>rows.reduce((n,r)=>n+r[k],0);
  return <main className="packing-station" style={{padding:20}}>
    <h1>Performance</h1>
    <Form method="get" className="ps-actions" key={range+from+to}>
      <select aria-label="Period" name="range" defaultValue={range} onChange={e=>set(e.target.value==="custom")}>
        <option value="today">Today</option><option value="yesterday">Yesterday</option>
        <option value="week">Last 7 days</option><option value="month">Last 30 days</option><option value="custom">Custom</option>
      </select>
      {custom&&<><label>From <input type="date" name="from" defaultValue={from} max={today} required/></label>
        <label>To <input type="date" name="to" defaultValue={to} max={today} required/></label></>}
      <button className="ps-primary">Apply</button>
    </Form>
    <p>{from} – {to} · Athens time</p>
    <section className="ps-panel" style={{overflowX:"auto",padding:18}}>
      {error?<p role="alert">{error}</p>:!rows.length?<p>No recorded activity for this period.</p>:<>
      <h2>{sum("orders")} completed · {sum("parcels")} parcels · {sum("skips")} skipped</h2>
      <table style={{width:"100%",borderSpacing:12,textAlign:"left"}}><thead><tr>
        {["Operator","Orders","Parcels","Avg. active / order","Timed","Scan errors","Skipped","1 unit","2+ units","Pickup","Rework"].map(x=><th key={x}>{x}</th>)}
      </tr></thead><tbody>{rows.map((r,i)=><tr key={i}>
        {[r.name,r.orders,r.parcels,r.timed?duration(r.ms/r.timed):"—",r.timed,r.measured?r.errors:"—",r.skips,r.single,r.multi,r.pickup,r.rework].map((x,j)=><td key={j}>{x}</td>)}
      </tr>)}</tbody></table>
      <p>Active time is estimated for timed completions. Hidden tabs and time beyond 90 seconds of inactivity are excluded. Errors count rejected scans on completed or skipped work.</p>
      <small>Older orders without measurements contribute to totals only. Unit counts exclude pickups and reworks.</small>
      </>}
    </section>
  </main>;
}
