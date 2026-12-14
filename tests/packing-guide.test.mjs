import test from "node:test";
import assert from "node:assert/strict";
import {existsSync} from "node:fs";
import {packingGuides,packagingGuideKey} from "../app/services/packing-guide.js";

const main={mainCollection:true,lastPieces:false,productType:"EAU DE PARFUM"};
test("recognizes three main perfume sizes",()=>{
  assert.equal(packagingGuideKey({...main,variantTitle:"20ml"}),"small");
  assert.equal(packagingGuideKey({...main,variantTitle:"50 ml"}),"large");
  assert.equal(packagingGuideKey({...main,variantTitle:"100 ML",productType:"EXTRAIT DE PARFUM"}),"large");
});
test("never shows main collection guide for Last Pieces, unknown collection or other items",()=>{
  assert.equal(packagingGuideKey({...main,variantTitle:"20ml",lastPieces:true}),null);
  assert.equal(packagingGuideKey({...main,variantTitle:"50ml",lastPieces:null}),null);
  assert.equal(packagingGuideKey({...main,variantTitle:"50ml",mainCollection:false}),null);
  assert.equal(packagingGuideKey({...main,variantTitle:"100ml",productType:"BODY COLLECTION"}),null);
  assert.equal(packagingGuideKey({...main,variantTitle:"2ml"}),null);
});
test("the two guides share closing instructions and all ten images exist",()=>{
  assert.equal(packingGuides.small.steps.length,4);
  assert.equal(packingGuides.large.steps.length,8);
  assert.deepEqual(packingGuides.small.steps.slice(-2),packingGuides.large.steps.slice(-2));
  assert.equal(packingGuides.small.steps[1].id,"20-2");
  assert.equal(packingGuides.large.steps[5].id,"large-6");
  const images=new Set([...packingGuides.small.steps,...packingGuides.large.steps].map(s=>s.image));
  assert.equal(images.size,10);
  for(const image of images)assert.ok(existsSync(new URL("../public"+image,import.meta.url)),image);
});
