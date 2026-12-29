import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const source=readFileSync("app/services/gift-profile.server.js","utf8").replace(/^import .*$/gm,"").replace("export async","async");
const identity={shop:"test",employee:{id:"operator"}};
const current={id:"current",customer:{id:"gid://shopify/Customer/1"},createdAt:"2026-12-29"};
function fixture(assigned,customer=current.customer){
  const db={packingStationPending:{findFirst:async({where})=>{
    assert.equal(where.shop,identity.shop);
    assert.equal(where.employeeId,identity.employee.id);
    assert.equal(where.id,"session");
    return assigned?{orderId:current.id}:null;
  }}};
  const item={title:"Example",variantTitle:"20 ml",currentQuantity:2};
  const order=n=>({...current,name:String(n),id:String(n),createdAt:"2026-12-01",lineItems:{nodes:[item],pageInfo:{hasNextPage:false}}});
  async function query(admin,q,v){
    if(v.id)return {data:{order:{...current,customer}}};
    assert.match(v.filter,/customer_id:1 /);
    const nodes=v.after?[2,3,4,5,6].map(order):[current,{...order(0),cancelledAt:"x"},{...order(0),test:true},{...order(0),customer:{id:"other"}},order(1)];
    return {data:{orders:{nodes,pageInfo:{hasNextPage:!v.after,endCursor:"next"}}}};
  }
  return new Function("db","adminGraphql",source+";return giftProfile")(db,query)(null,identity,"session",true);
}
test("history filters current, cancelled, test and unrelated orders across pages",async()=>{
  const {orders}=await fixture(true);
  assert.deepEqual(orders.map(o=>o.name),["1","2","3","4","5"]);
  assert.deepEqual(orders[0].items,[{title:"Example",quantity:2,variant:"20 ml"}]);
});
test("history requires assignment and never guesses guest identity",async()=>{
  await assert.rejects(fixture(false),/Assignment changed/);
  assert.deepEqual((await fixture(true,null)).orders,[]);
});
