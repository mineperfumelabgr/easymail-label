import {ConfirmForm} from '../components/ConfirmAction';
import {Form,useActionData,useLoaderData} from "react-router";
import {authenticate} from "../shopify.server";
import db from "../db.server";
import {loadHistory} from "../services/packing-operations.server";
import {AuditHistory} from "../components/PackingOperations";
import "../styles/packing-station.css";

export async function loader({request}){
  const {session}=await authenticate.admin(request);
  const query=(new URL(request.url).searchParams.get("q")||"").slice(0,100);
  const [history,locks]=await Promise.all([loadHistory(session.shop,query),db.packingHandoverLock.findMany({where:{shop:session.shop,state:{in:["issuing","review"]}},orderBy:{updatedAt:"desc"}})]);
  return {history,query,locks};
}
export async function action({request}){
  const {session}=await authenticate.admin(request);
  const f=await request.formData();
  const carrier=String(f.get("carrier")||""),date=String(f.get("date")||"");
  if(f.get("intent")!=="resolveHandover"||f.get("confirmed")!=="yes"||!["ACS","Geniki"].includes(carrier)||!/^\d{4}-\d{2}-\d{2}$/.test(date))return {error:"Invalid review request."};
  // This is a local unlock only, not a courier operation. Never clear a recent in-flight call.
  const row=await db.packingHandoverLock.findUnique({where:{shop_carrier_date:{shop:session.shop,carrier,date}}});
  if(!row||row.state==="done")return {error:"No unresolved request."};
  if(row.state==="issuing"&&Date.now()-row.updatedAt.getTime()<15*60*1000)return {error:"Request is still recent. Check the carrier before resolving."};
  const result=await db.packingHandoverLock.updateMany({where:{shop:session.shop,carrier,date,state:row.state,updatedAt:row.updatedAt},data:{state:"done"}});
  return result.count?{success:"Local review cleared. No courier action performed."}:{error:"Request changed. Refresh first."};
}
export default function PackingHistory(){
  const {history,query,locks}=useLoaderData(),result=useActionData();
  return <s-page heading="Packing history">
    <main className="packing-station">
      {result?.error&&<p className="ps-feedback ps-error">{result.error}</p>}{result?.success&&<p className="ps-feedback ps-success">{result.success}</p>}
      {locks.length>0&&<section className="ps-panel"><h2>Handover review</h2><p>Verify the existing list or closure with the carrier in Daily Labels before clearing a local lock. Clearing it does not issue, cancel or repeat a handover.</p>{locks.map(row=><ConfirmForm method="post" key={row.carrier+row.date} className="ps-skip" message="I checked the carrier result and it is safe to clear this local review."><strong>{row.carrier} · {row.date} · {row.state}</strong><input type="hidden" name="intent" value="resolveHandover"/><input type="hidden" name="confirmed" value="yes"/><input type="hidden" name="carrier" value={row.carrier}/><input type="hidden" name="date" value={row.date}/><button type="submit">Clear local review after checking</button></ConfirmForm>)}</section>}
      <AuditHistory entries={history} query={query} admin/>
    </main>
  </s-page>;
}
