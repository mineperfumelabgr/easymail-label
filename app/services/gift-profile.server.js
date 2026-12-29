import db from "../db.server";
import {adminGraphql} from "./acs-create-label.server";
import {profile} from "./gift-profile";

export async function giftProfile(admin,identity,session,history=false){
 const {shop,employee}=identity;
 const row=await db.packingStationPending.findFirst({where:{shop,employeeId:employee.id,id:session,state:{in:["queued","issuing","label","rework"]}}});
 if(!row||(!history&&row.message==="ADMIN_REWORK"))throw Error("Assignment changed");
 const {data:{order,products}}=await adminGraphql(admin,history?`query HistoryCustomer($id:ID!){order(id:$id){id createdAt customer{id}}}`:`query Gifts($id:ID!){
   order(id:$id){id createdAt lineItems(first:50){nodes{title currentQuantity}} customer{id}}
   products(first:150,query:"status:active AND (product_type:'EAU DE PARFUM' OR product_type:'EXTRAIT DE PARFUM' OR product_type:'SAMPLES SET')"){nodes{title productType tags}}
 }`,{id:row.orderId});
 const titles=o=>o.lineItems.nodes.filter(i=>i.currentQuantity>0).map(i=>i.title);
 let previous=[];
 if(order.customer){
   let after=null;
   do{
   const {data}=await adminGraphql(admin,`query GiftOrders($filter:String!,$after:String){
     orders(first:5,after:$after,query:$filter,sortKey:CREATED_AT,reverse:true){
       pageInfo{hasNextPage endCursor}
       nodes{id name customer{id} createdAt cancelledAt test lineItems(first:50){pageInfo{hasNextPage} nodes{title variantTitle currentQuantity}}}
     }
   }`,{after,filter:"customer_id:"+order.customer.id.split("/").pop()+" AND created_at:<'"+order.createdAt+"' AND (status:closed OR status:open)"});
   previous.push(...data.orders.nodes.filter(o=>o.customer?.id===order.customer.id&&!o.cancelledAt&&!o.test&&o.createdAt<order.createdAt));
   after=data.orders.pageInfo.hasNextPage?data.orders.pageInfo.endCursor:null;
   }while(history&&after&&previous.length<5);
   previous=previous.slice(0,5);
 }
 if(history)return {session,orders:previous.map(o=>({
   name:o.name,date:o.createdAt,more:o.lineItems.pageInfo.hasNextPage,
   items:o.lineItems.nodes.filter(i=>i.currentQuantity>0).map(i=>({
     title:i.title,variant:i.variantTitle==="Default Title"?"":i.variantTitle,quantity:i.currentQuantity
   }))
 }))};
 const rows=previous.length?await db.packingAudit.findMany({where:{shop,orderId:{in:previous.map(o=>o.id)},action:"completed"},select:{details:true},orderBy:{createdAt:"desc"}}):[];
 return {...profile(products.nodes,titles(order),previous.map(titles),rows.flatMap(r=>r.details?.giftNames||[])),session};
}
