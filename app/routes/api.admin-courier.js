import {authenticate} from '../shopify.server';
import {adminCourierPreview,runAdminCourier,orderIds} from '../services/admin-courier.server';
import {dispatchVoucher} from "../services/packing-rework.server";
const headers={'Cache-Control':'private, no-store'};
export async function loader({request}) {
  const {admin,session:{shop},cors}=await authenticate.admin(request);
  try{
    const ids=orderIds(JSON.parse(new URL(request.url).searchParams.get('orders')||'[]'));
    return cors(Response.json(await adminCourierPreview(admin,shop,ids),{headers}));
  }catch(error){return cors(Response.json({error:error.message},{status:400,headers}));}
}
export async function action({request}) {
  const {admin,session:{shop},cors}=await authenticate.admin(request);
  try{
    const input=await request.json();
    const result=await runAdminCourier(admin,shop,input);
    if(result.ok&&result.shipmentId&&['create','replace','return'].includes(input.operation)){
      try{
        const sent=await dispatchVoucher(admin,shop,{id:result.shipmentId},input.operation,input.orderId);
        result.message=sent.message;
        result.queued=true;
      }catch(e){result.message+=" Not queued: "+e.message+" Use the saved voucher, do not issue again.";}
    }
    return cors(Response.json(result,{headers}));
  }catch(error){return cors(Response.json({ok:false,error:error.message,operationId:error.operationId},{status:400,headers}));}
}
