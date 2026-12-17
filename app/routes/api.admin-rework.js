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
 try{return cors(Response.json(await queueRework(admin,session.shop,await request.json()),{headers}));}
 catch(e){return cors(Response.json({error:e.message},{status:400,headers}));}
}
