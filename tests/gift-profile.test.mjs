import test from "node:test";
import assert from "node:assert/strict";
import {profile,selectedGifts} from "../app/services/gift-profile.js";
const catalog=["OUD","ARCHÉ","VESEVO","SAHEL","CORIUM","ALLERIA","PIPPI 100ml","OUD OF ROSES","MR. VETIVER","MONTEGO BAY"].map(title=>({title,productType:"EAU DE PARFUM",tags:[title==="ALLERIA"?"φρέσκα και διαπεραστικά":"ανατολίτικα και ξυλώδη"]}));
test("current order, prior sets, bottles and gifts excluded",()=>{
 const {options}=profile(catalog,["Sahel"],[["Sample Set - Best Sellers"],["Pippi"]],["Corium"]);
 for(const name of ["SAHEL","ARCHÉ","VESEVO","CORIUM","PIPPI 100ml","OUD"])assert.ok(!options.includes(name));
 assert.ok(options.includes("OUD OF ROSES"));
});
test("fresh set contents and new customer affinity",()=>{
 const {options}=profile(catalog,["OUD"],[],[]);
 assert.notEqual(options[0],"ALLERIA");
 const next=profile(catalog,[],[["Sample Set - Fresh & Vibrant"]],[]).options;
 for(const n of ["MR. VETIVER","ALLERIA","MONTEGO BAY"])assert.ok(!next.includes(n));
});
test("confirmed gifts match quantity and cannot repeat",()=>{
 const form=new FormData();
 form.set("giftNames",JSON.stringify(["Arché","Arche"]));
 assert.throws(()=>selectedGifts(form,2));
 form.set("giftNames",JSON.stringify(["Arché","Oud"]));
 assert.throws(()=>selectedGifts(form,1));
 assert.deepEqual(selectedGifts(form,2),["Arché","Oud"]);
});
