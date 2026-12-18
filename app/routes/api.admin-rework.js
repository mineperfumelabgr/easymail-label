import {authenticate} from '../shopify.server';
import {planShipment,queueRework,searchReworkProducts} from '../services/packing-rework.server';
const headers={'Cache-Control':'private, no-store'};
export async function loader({request}){
 const {admin,session,cors}=await authenticate.admin(request);
 try{const q=new URL(request.url).searchParams.get('q');if(q!==null)return cors(Response.json(await searchReworkProducts(admin,q),{headers}));return cors(Response.json(await planShipment(admin,{orderId:new URL(request.url).searchParams.get('orderId')}),{headers}));}
 catch(e){return cors(Response.json({error:e.message},{status:400,headers}));}
}
export async function action({request}){
 const {admin,session,cors}=await authenticate.admin(request);
 try{
 const body=await request.json();
 if(!body.cancel&&(!['reprint','return'].includes(body.workflow)||body.same!==true))throw Error("Use New shipment to create and send a new voucher.");
 return cors(Response.json(await queueRework(admin,session.shop,body),{headers}));}
 catch(e){return cors(Response.json({error:e.message},{status:400,headers}));}
}
