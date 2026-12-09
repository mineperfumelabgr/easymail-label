import test from "node:test";
import assert from "node:assert/strict";
import {batchPickupDate} from "../app/services/batch-pickup-date.js";
const today="2026-12-09";
test("one batch date applies to every order without an override",()=>{
  const form=new URLSearchParams({batchPickupDate:"2026-12-11"});
  for(const id of ["acs-order","geniki-order"])assert.equal(batchPickupDate(form,id,today),"2026-12-11");
});
test("individual override survives changes to the batch date; clearing it restores the batch date",()=>{
  const form=new URLSearchParams({batchPickupDate:"2026-12-11","pickup-one":"2026-12-14"});
  form.set("batchPickupDate","2026-12-12");
  assert.equal(batchPickupDate(form,"one",today),"2026-12-14");
  assert.equal(batchPickupDate(form,"two",today),"2026-12-12");
  form.set("pickup-one","");assert.equal(batchPickupDate(form,"one",today),"2026-12-12");
});
test("past, impossible and malformed dates are rejected before issuance",()=>{
  for(const date of ["2026-12-08","2027-02-30","tomorrow","2026-13-01"])
    assert.throws(()=>batchPickupDate(new URLSearchParams({batchPickupDate:date}),"one",today),/pickup date/);
  assert.equal(batchPickupDate(new URLSearchParams(),"one",today),today);
});
