import test from "node:test";
import assert from "node:assert/strict";
import {build} from "esbuild";
import {mkdir, mkdtemp, rm} from "node:fs/promises";
import {join} from "node:path";
import {pathToFileURL} from "node:url";
import {createElement} from "react";
import {renderToStaticMarkup} from "react-dom/server";
import {isStorePickup, matchesFulfillmentScope} from "../app/services/order-display.js";

await mkdir("node_modules/.cache", {recursive:true});
const dir = await mkdtemp("node_modules/.cache/store-pickup-");
const file = join(dir, "selection.mjs");
await build({entryPoints:["app/components/OrderSelection.jsx"], outfile:file,
  bundle:true, platform:"node", format:"esm", packages:"external", jsx:"automatic", logLevel:"silent",plugins:[{name:"pickup-hooks",setup(b){b.onResolve({filter:/^react$/},()=>({path:"react",namespace:"hooks"}));b.onLoad({filter:/.*/,namespace:"hooks"},()=>({contents:`export const useRef=initial=>{const g=globalThis.__pickupUI,i=g.index++;return g.values[i]??=( {current:initial} );};export const useState=initial=>{const g=globalThis.__pickupUI,i=g.index++;if(!(i in g.values))g.values[i]=initial;return [g.values[i],v=>g.values[i]=v];};`}));}}]});
const {OrderSelection, SelectAllOrders, StorePickupNotice} = await import(pathToFileURL(join(process.cwd(), file)));
test.after(() => rm(dir, {recursive:true, force:true}));

const pickup = {id:"gid://shopify/Order/1", name:"#PICKUP-1", displayFulfillmentStatus:"UNFULFILLED",
  shippingAddress:null, fulfillmentOrders:{nodes:[{deliveryMethod:{methodType:"PICK_UP"}}]}};
const shipping = {...pickup, id:"gid://shopify/Order/2", name:"#SHIP-2", shippingAddress:{countryCodeV2:"GR"},
  fulfillmentOrders:{nodes:[{deliveryMethod:{methodType:"SHIPPING"}}]}};
test.beforeEach(()=>{globalThis.__pickupUI={values:[],index:0};});
const renderSelection=(row,view="orders",sandbox=false)=>{globalThis.__pickupUI.index=0;return OrderSelection({row,view,sandbox});};
const input=(row,view="orders",sandbox=false)=>renderSelection(row,view,sandbox).props.children[0].props;

test("native pickup stays visible in Unfulfilled, including mixed pickup/shipping orders", () => {
  assert.equal(isStorePickup(pickup), true);
  assert.equal(matchesFulfillmentScope(pickup, "unfulfilled"), true);
  assert.equal(isStorePickup({...pickup, fulfillmentOrders:{nodes:[...shipping.fulfillmentOrders.nodes, ...pickup.fulfillmentOrders.nodes]}}), true);
});

test("shipping-line pickup is recognized without confusing courier pickup points or missing addresses", () => {
  for (const deliveryCategory of ["pick-up", "pick_up", "pickup"])
    assert.equal(isStorePickup({shippingLine:{deliveryCategory}}), true);
  for (const methodType of ["SHIPPING", "PICKUP_POINT", "LOCAL", "RETAIL", "NONE"])
    assert.equal(isStorePickup({fulfillmentOrders:{nodes:[{deliveryMethod:{methodType}}]}, shippingAddress:null}), false);
  assert.equal(isStorePickup({shippingAddress:null}), false);
  assert.equal(isStorePickup({shippingLine:{deliveryCategory:"pickup-point"}}), false);
});

test("pickup has a visible label and a confirmation checkbox even without a shipping address", () => {
  const html = renderToStaticMarkup(createElement(OrderSelection, {row:pickup, view:"orders"}));
  assert.match(html, /Store pickup \(confirmation required\)/);
  assert.doesNotMatch(html, /disabled=""/);
  assert.match(renderToStaticMarkup(createElement(StorePickupNotice)), /Store pickup/);
  assert.equal(input({...shipping, shippingAddress:null}).disabled, true);
});

test("pickup needs a visible confirmation and never relies on blocked browser dialogs",()=>{
 globalThis.window={confirm:()=>{throw Error('Browser dialog must not be used');}};
 try{
  const box={checked:true,disabled:false};
  input(pickup).onChange({target:box});assert.equal(box.checked,false);
  globalThis.__pickupUI.values[0].current=box;
  let warning=renderSelection(pickup).props.children[1];
  assert.match(warning.props.children[0].props.children.join(''),/Store pickup/);
  warning.props.children[2].props.onClick();assert.equal(box.checked,false);
  box.checked=true;input(pickup).onChange({target:box});assert.equal(box.checked,false);
  warning=renderSelection(pickup).props.children[1];warning.props.children[1].props.onClick();assert.equal(box.checked,true);
  box.checked=false;input(pickup).onChange({target:box});assert.equal(box.checked,false);
 }finally{delete globalThis.window;}
});

test("Select all skips pickup, preserves an individually confirmed pickup and clears everything on deselect", () => {
  const boxes = [
    {checked:false, dataset:{storePickup:"false"}},
    {checked:false, dataset:{storePickup:"true"}},
    {checked:true, dataset:{storePickup:"true"}},
  ];
  const target = {checked:true, form:{querySelectorAll:() => boxes}};
  SelectAllOrders().props.onChange({target});
  assert.deepEqual(boxes.map(box => box.checked), [true, false, true]);
  target.checked = false;
  SelectAllOrders().props.onChange({target});
  assert.deepEqual(boxes.map(box => box.checked), [false, false, false]);
});

test("pickup override does not unlock cancelled/on-hold orders or change tracking selection rules", () => {
  assert.equal(input({...pickup, cancelledAt:"2026-11-30"}).disabled, true);
  assert.equal(input({...pickup, displayFulfillmentStatus:"ON_HOLD"}).disabled, true);
  assert.equal(input({...pickup, carrier:"ACS"}, "tracking", true).disabled, true);
  assert.equal(input({...shipping, carrier:"Geniki"}, "tracking", false).disabled, false);
  assert.equal(input(pickup, "daily")["data-store-pickup"], false);
});
