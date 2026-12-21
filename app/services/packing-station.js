// Packing Station verification helpers. Scanner values are strings: preserve leading zeroes.
export function scanCode(value) {
  return String(value ?? "").trim();
}

// Reopening an order can leave remainingQuantity on the old CLOSED group.
export function currentGroups(groups){
  return groups.nodes.filter(g=>!["CANCELLED","CLOSED"].includes(g.status));
}

export function remainingLines(order,{pickup=false}={}) {
  if (!order || order.cancelledAt || order.sourceName === "pos") throw new Error("Order is not eligible.");
  const groups = order.fulfillmentOrders;
  if (groups.pageInfo.hasNextPage) throw new Error("Too many fulfillment groups. Use Daily Labels.");
  const active = currentGroups(groups).filter(g => g.lineItems.nodes.some(i => i.remainingQuantity > 0) || g.lineItems.pageInfo.hasNextPage);
  if (!active.length || active.some(g => !["OPEN","IN_PROGRESS"].includes(g.status) || (pickup ? g.deliveryMethod?.methodType !== "PICK_UP" : g.deliveryMethod?.methodType === "PICK_UP") || g.lineItems.pageInfo.hasNextPage))
    throw new Error("Review fulfillment status and delivery method in Daily Labels.");
  if (new Set(active.map(g => g.assignedLocation?.location?.id)).size !== 1) throw new Error("Multiple fulfillment locations. Use Daily Labels.");
  const byVariant = new Map();
  for (const group of active) for (const item of group.lineItems.nodes) {
    if (item.remainingQuantity <= 0) continue;
    const line = item.lineItem;
    const variant = line.variant;
    const id = variant?.id || line.id;
    const existing = byVariant.get(id);
    if (existing) { existing.quantity += item.remainingQuantity; continue; }
    byVariant.set(id, {id, title:line.title, variantTitle:line.variantTitle, productType:variant?.product?.productType || "", mainCollection:variant?.product?.main===true, lastPieces:typeof variant?.product?.last==="boolean"?variant.product.last:null, image:line.image?.url || null,
      codes:[...new Set((variant?.barcodes?.nodes || []).map(x => scanCode(x.value)).filter(Boolean))], quantity:item.remainingQuantity});
  }
  return [...byVariant.values()];
}

export function scanProduct(lines, counts, raw) {
  const code = scanCode(raw);
  if (!code) return {error:"Scan a product barcode."};
  const matches = lines.filter(line => line.codes.includes(code));
  if (matches.length !== 1) return {error:matches.length ? "Barcode is shared by multiple variants. Review Shopify." : "Wrong product or size."};
  const line = matches[0];
  if ((counts[line.id] || 0) >= line.quantity) return {error:"Quantity already complete."};
  return {id:line.id, counts:{...counts,[line.id]:(counts[line.id] || 0)+1}};
}

export function allVerified(lines, counts, allowManual=false) {
  return lines.length > 0 && lines.every(line => (allowManual||line.codes.length>0)&&counts[line.id] === line.quantity);
}

export function verifyScans(lines, scans) {
  let counts = {};
  for (const code of scans) {
    const result = scanProduct(lines,counts,code);
    if (result.error) throw new Error(result.error);
    counts = result.counts;
  }
  if (!allVerified(lines,counts)) throw new Error("Scan all required products before continuing.");
  return counts;
}

export function scanLabel(expected, verified, raw) {
  const code=scanCode(raw);
  if (!expected.includes(code)) return {error:"Wrong shipping label. Do not apply it to this package."};
  if (verified.includes(code)) return {error:"This label was already verified."};
  const next=[...verified,code];
  return {verified:next,complete:expected.length>0 && expected.every(x=>next.includes(x))};
}

// One complimentary pair per packing order containing an outstanding 50/100 ml perfume.
// Body products, sample sets and other product types never trigger this reminder.
export function giftSampleCount(lines) {
  return lines.some(line => line.quantity > 0 && ["EAU DE PARFUM","EXTRAIT DE PARFUM"].includes(String(line.productType || "").trim().toUpperCase()) && /^(50|100)\s*ml$/i.test(String(line.variantTitle || "").trim())) ? 2 : 0;
}

// Guide the operator through one variant at a time; retain the full-order
// duplicate-barcode and quantity checks from scanProduct.
export function nextPackingLine(lines, counts) {
  return lines.find(line => (counts[line.id] || 0) < line.quantity) || null;
}

export function scanGuidedProduct(lines, counts, raw) {
  const active = nextPackingLine(lines, counts);
  if (!active) return {error:"All products are already verified."};
  const result = scanProduct(lines, counts, raw);
  if (result.error) return result;
  if (result.id !== active.id) return {error:"This is another item in the order. Scan the highlighted product first."};
  return result;
}

export function packingChecklist({productsComplete,noteConfirmed,samplesConfirmed,wishesConfirmed}) {
  if (!productsComplete) return "products";
  if (!noteConfirmed) return "notes";
  if (!samplesConfirmed) return "samples";
  if (!wishesConfirmed) return "wishes";
  return "shipping";
}

export const manualReasons=Object.freeze({
  missing:"Missing barcode / Old label",
  damaged:"Damaged or unreadable barcode",
  last_pieces:"Last Pieces collection"
});
export function manualProduct(lines,counts,id,reason){
  const active=nextPackingLine(lines,counts);
  if(!active||active.id!==id)return {error:"Confirm the highlighted item only."};
  if(!Object.hasOwn(manualReasons,reason))return {error:"Select a valid reason."};
  return {id,counts:{...counts,[id]:(counts[id]||0)+1}};
}
// Replay the ordered checks server-side. Never accept client counts or titles.
export function verifyPackingChecks(lines,checks){
  if(!Array.isArray(checks)||checks.length>1000)throw new Error("Invalid product checks.");
  let counts={};const manual=[];
  for(const entry of checks){
    if(!entry||typeof entry!=="object")throw new Error("Invalid product check.");
    const active=nextPackingLine(lines,counts);
    const result=entry.type==="scan"&&typeof entry.code==="string"?scanGuidedProduct(lines,counts,entry.code):
      entry.type==="manual"?manualProduct(lines,counts,entry.id,entry.reason):{error:"Invalid product check."};
    if(result.error)throw new Error(result.error);
    if(entry.type==="manual")manual.push({id:active.id,title:active.title,variantTitle:active.variantTitle||"",reason:entry.reason});
    counts=result.counts;
  }
  if(!allVerified(lines,counts,true))throw new Error("Check all required products before continuing.");
  return {counts,manual,units:checks.length,scanned:checks.length-manual.length};
}
export function nextPickupDay(today){
  const date=new Date(today+"T12:00:00Z");
  date.setUTCDate(date.getUTCDate()+1);
  return date.toISOString().slice(0,10);
}

export const PICKUP="Pickup";
export function packingDelivery(order){
  const groups=order?.fulfillmentOrders;
  if(!groups||groups.pageInfo?.hasNextPage)return null;
  const active=currentGroups(groups).filter(g=>(!g.lineItems||g.lineItems.pageInfo?.hasNextPage||g.lineItems.nodes.some(i=>i.remainingQuantity>0)));
  if(!active.length)return null;
  const pickup=active.filter(g=>g.deliveryMethod?.methodType==="PICK_UP");
  if(pickup.length)return pickup.length===active.length?PICKUP:null;
  return "Shipping";
}
export function readyPickupGroups(order){
  if(order?.displayFulfillmentStatus==="READY_FOR_PICKUP")throw new Error("Order is already ready for pickup.");
  if(!["UNFULFILLED","OPEN","IN_PROGRESS"].includes(order?.displayFulfillmentStatus)||packingDelivery(order)!==PICKUP)throw new Error("Review mixed, partial or already prepared pickup orders in Shopify.");
  remainingLines(order,{pickup:true});
  const groups=currentGroups(order.fulfillmentOrders).filter(g=>g.lineItems.nodes.some(i=>i.remainingQuantity>0));
  if(groups.some(g=>g.status!=="OPEN"||!g.id||g.lineItems.nodes.some(i=>i.totalQuantity!=null&&i.remainingQuantity!==i.totalQuantity)))throw new Error("Pickup is already in progress or partially prepared. Review in Shopify.");
  return groups.map(g=>({fulfillmentOrderId:g.id}));
}
export function orderThumbnails(order){
  const lines=order?.lineItems?.nodes||[];
  return {items:lines.slice(0,4).map(l=>({image:l.image?.url||null,title:l.title,variant:l.variantTitle,quantity:l.quantity})),more:lines.length>4||!!order?.lineItems?.pageInfo?.hasNextPage};
}
