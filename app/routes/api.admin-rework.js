import {authenticate} from '../shopify.server';
import {reworkPreview,queueRework,searchReworkProducts} from '../services/packing-rework.server';
const headers={'Cache-Control':'private, no-store'};
export async function loader({request}){
 const {admin,session,cors}=await authenticate.admin(request);
 try{const q=new URL(request.url).searchParams.get('q');if(q!==null)return cors(Response.json(await searchReworkProducts(admin,q),{headers}));return cors(Response.json(await reworkPreview(admin,session.shop,JSON.parse(new URL(request.url).searchParams.get('selection')||'[]')),{headers}));}
 catch(e){return cors(Response.json({error:e.message},{status:400,headers}));}
}
export async function action({request}){
 const {admin,session,cors}=await authenticate.admin(request);
 try{
 const body=await request.json();
 if(["create","replace"].includes(body.workflow))throw Error("Use the shipment action to issue a new voucher.");
 if(!body.workflow&&body.same===true&&!body.cancel){
   const {courierOrder}=await import('../services/admin-courier.server');
   const {shipments}=await courierOrder(admin,session.shop,body.orderId);
   const row=shipments.find(s=>s.id===body.shipmentId);
   if(!row?.orderId?.startsWith("new:"))body.workflow="reprint";
 }
 return cors(Response.json(await queueRework(admin,session.shop,body),{headers}));}
 catch(e){return cors(Response.json({error:e.message},{status:400,headers}));}
}
