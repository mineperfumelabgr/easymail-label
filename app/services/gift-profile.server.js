import db from "../db.server";
import {adminGraphql} from "./acs-create-label.server";
import {profile} from "./gift-profile";

export async function giftProfile(admin,identity,session){
 const {shop,employee}=identity;
 const row=await db.packingStationPending.findFirst({where:{shop,employeeId:employee.id,id:session,state:{in:["queued","label"]}}});
 if(!row||row.message==="ADMIN_REWORK")throw Error("Assignment changed");
 const {data:{order,products}}=await adminGraphql(admin,`query Gifts($id:ID!){
   order(id:$id){id createdAt lineItems(first:50){nodes{title currentQuantity}} customer{id}}
   products(first:150,query:"status:active AND (product_type:'EAU DE PARFUM' OR product_type:'EXTRAIT DE PARFUM' OR product_type:'SAMPLES SET')"){nodes{title productType tags}}
 }`,{id:row.orderId});
 const titles=o=>o.lineItems.nodes.filter(i=>i.currentQuantity>0).map(i=>i.title);
 let previous=[];
 if(order.customer){
   const {data}=await adminGraphql(admin,`query GiftOrders($filter:String!){
     orders(first:5,query:$filter,sortKey:CREATED_AT,reverse:true){
       nodes{id customer{id} createdAt cancelledAt test lineItems(first:50){nodes{title currentQuantity}}}
     }
   }`,{filter:"customer_id:"+order.customer.id.split("/").pop()+" AND created_at:<'"+order.createdAt+"' AND (status:closed OR status:open)"});
   previous=data.orders.nodes.filter(o=>o.customer?.id===order.customer.id&&!o.cancelledAt&&!o.test&&o.createdAt<order.createdAt);
 }
 const rows=previous.length?await db.packingAudit.findMany({where:{shop,orderId:{in:previous.map(o=>o.id)},action:"completed"},select:{details:true},orderBy:{createdAt:"desc"}}):[];
 return {...profile(products.nodes,titles(order),previous.map(titles),rows.flatMap(r=>r.details?.giftNames||[])),session};
}
