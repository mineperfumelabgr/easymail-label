import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {rows} from "../app/services/retail.js";
const bundle=await build({entryPoints:["app/services/order-shelf.server.js"],bundle:true,format:"esm",platform:"node",write:false,
 plugins:[{name:"mock",setup(b){
 b.onResolve({filter:/\.server$/},a=>({path:a.path,namespace:"mock"}));
 b.onLoad({filter:/.*/,namespace:"mock"},a=>({contents:a.path.includes("db.server")?"export default globalThis.shelfDb":"export const packingOrder=admin=>admin"}));
 }}]});
test("physical shelf takes are per order unit, shared across assignments and trigger replenishment",async()=>{
 const state={since:"today",groups:{Body:2},items:{v:{id:"v",group:"Body",shelf:2,ready:0,available:4}}};
 const events=new Map();
 const row={id:"p",orderId:"o",state:"queued"};
 const db=globalThis.shelfDb={
   packingStationPending:{findFirst:()=>row},
   retailStock:{findUnique:()=>({enabled:true,state,revision:0}),updateMany:()=>({count:1})},
   retailEvent:{findUnique:({where})=>events.get(where.id),create:({data})=>events.set(data.id,data)},
   $transaction:cb=>cb(db)
 };
 const {orderShelf}=await import("data:text/javascript;base64,"+Buffer.from(bundle.outputFiles[0].contents).toString("base64"));
 const group={status:"OPEN",lineItems:{pageInfo:{},nodes:[{lineItem:{variant:{id:"v"}},remainingQuantity:2}]}};
 const take=(params={})=>orderShelf({shop:"s",employee:{id:"a",name:"Operator"}},{op:"takeOrderUnit",orderId:"o",id:"v",unit:1,...params},()=>({fulfillmentOrders:{pageInfo:{},nodes:[group]}}));
 let qty=2;
 const read=()=>orderShelf({shop:"s",employee:{id:"a"}},{op:"orderShelf",orderId:"o",id:"v",unit:1},()=>({
  graphql:()=>({json:()=>({data:{productVariant:{inventoryItem:{tracked:true,inventoryLevels:{
   pageInfo:{hasNextPage:false},nodes:[{quantities:[{name:"on_hand",quantity:qty}]}]
  }}}}})})
 }));
 assert.equal((await read()).recommend,true);
 state.items.v.ready=1;
 assert.ok(!(await read()).recommend);
 state.items.v.ready=0;
 qty=3;
 assert.ok(!(await read()).recommend);
 qty=0;
 assert.ok(!(await read()).recommend);
 assert.equal(events.size,0);
 await take();
 row.id="reassigned";
 await take();
 assert.deepEqual(await take({op:"orderShelf"}),{shelf:1,taken:true});
 assert.equal(rows(state)[0].prepare,1);
 await assert.rejects(take({unit:3}));
 await assert.rejects(take({id:"wrong"}));
 await assert.rejects(take({orderId:"other"}));
 await take({unit:2});
 assert.equal(state.items.v.shelf,0);
 assert.equal(events.size,2);
 row.message="ADMIN_REWORK";
 await assert.rejects(take());
});
