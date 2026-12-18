import {Form,Link,useLoaderData,useActionData,useNavigation} from 'react-router';
import {authenticate} from '../shopify.server';
import {courierOrder,orderIds} from '../services/admin-courier.server';
import {queueRework} from '../services/packing-rework.server';
import {randomUUID} from 'node:crypto';
import '../styles/courier.css';

// Older Admin extensions can still open this link. GET never queues a print.
export async function loader({request}){
  const {admin,session:{shop}}=await authenticate.admin(request);
  try{
    const selection=JSON.parse(new URL(request.url).searchParams.get('selection')||'[]');
    orderIds(selection.map(s=>s.orderId));
    const jobs=[];
    for(const entry of selection){
      const {order,shipments}=await courierOrder(admin,shop,entry.orderId);
      const row=shipments.find(s=>s.id===entry.shipmentId);
      if(!row||['Cancelled','Superseded'].includes(row.status))throw Error('Voucher unavailable. Refresh the selection.');
      jobs.push({orderId:order.id,name:order.name,voucher:row.voucher,shipmentId:row.id,workflow:entry.returnCoupon?'return':'reprint',token:randomUUID()});
    }
    return Response.json({jobs},{headers:{'Cache-Control':'private, no-store'}});
  }catch(error){return {error:error.message};}
}
export async function action({request}){
  const {admin,session:{shop}}=await authenticate.admin(request);
  const jobs=JSON.parse((await request.formData()).get('jobs')||'[]');
  orderIds(jobs.map(s=>s.orderId));
  const messages=[];
  for(const {orderId,shipmentId,workflow,token} of jobs){
    try{
      const result=await queueRework(admin,shop,{orderId,shipmentId,workflow:workflow==='return'?'return':'reprint',token,same:true,confirm:true});
      messages.push(result.message);
    }catch(error){messages.push(orderId.split('/').pop()+' · '+error.message);}
  }
  return messages;
}
export default function StationDispatch(){
  const {jobs,error}=useLoaderData(),messages=useActionData(),busy=useNavigation().state!=='idle';
  return <main className="courier"><h1>Packing Station</h1>
    {error?<p role="alert">{error}</p>:<>
      {jobs.map(j=><p key={j.token}>{j.name} · {j.voucher} · {j.workflow==='return'?'Return coupon':'Reprint'}</p>)}
      {messages?messages.map((m,i)=><p key={i} role="status">{m}</p>):<Form method="post">
        <input type="hidden" name="jobs" value={JSON.stringify(jobs)}/>
        <button disabled={busy}>Send to Packing Station</button>
      </Form>}
    </>}
    <Link to="/app?view=daily">Voucher history and station status</Link>
  </main>;
}
