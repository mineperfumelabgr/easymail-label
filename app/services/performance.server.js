import db from "../db.server";
import {summarize} from "./packing-metrics";
const clock=new Intl.DateTimeFormat("en-CA",{timeZone:"Europe/Athens",year:"numeric",month:"2-digit",day:"2-digit"});
const day=d=>clock.format(d);
const presets={today:0,yesterday:1,week:6,month:29};
const valid=s=>/^\d{4}-\d\d-\d\d$/.test(s)&&Number.isFinite(Date.parse(s))&&new Date(s).toISOString().slice(0,10)===s;
export async function performanceData(request,session){

  const p=new URL(request.url).searchParams,today=day(new Date());
  const range=Object.hasOwn(presets,p.get("range"))||p.get("range")==="custom"?p.get("range"):"today";
  const from=range==="custom"?p.get("from"):new Date(Date.parse(today)-presets[range]*86400000).toISOString().slice(0,10);
  const to=range==="custom"?p.get("to"):range==="yesterday"?from:today;
  if(!valid(from)||!valid(to)||from>to||to>today)return {range,from:today,to:today,today,rows:[],error:"Select a valid date range through today."};
  const events=await db.packingAudit.findMany({where:{shop:session.shop,action:{in:["completed","skip"]},createdAt:{gte:new Date(Date.parse(from)-86400000),lt:new Date(Date.parse(to)+86400000)}},select:{employeeId:true,employeeName:true,createdAt:true,action:true,details:true},orderBy:{createdAt:"desc"}});
  return {range,from,to,today,rows:summarize(events.filter(e=>day(e.createdAt)>=from&&day(e.createdAt)<=to))};
}
