// Packing Station verification helpers. Scanner values are strings: preserve leading zeroes.
export function scanCode(value) {
  return String(value ?? "").trim();
}

export function remainingLines(order) {
  if (!order || order.cancelledAt || order.sourceName === "pos") throw new Error("Order is not eligible.");
  const groups = order.fulfillmentOrders;
  if (groups.pageInfo.hasNextPage) throw new Error("Too many fulfillment groups. Use Prepare Orders.");
  const active = groups.nodes.filter(g => g.lineItems.nodes.some(i => i.remainingQuantity > 0) || g.lineItems.pageInfo.hasNextPage);
  if (!active.length || active.some(g => !["OPEN","IN_PROGRESS"].includes(g.status) || g.deliveryMethod?.methodType === "PICK_UP" || g.lineItems.pageInfo.hasNextPage))
    throw new Error("Review fulfillment status and delivery method in Prepare Orders.");
  if (new Set(active.map(g => g.assignedLocation?.location?.id)).size !== 1) throw new Error("Multiple fulfillment locations. Use Prepare Orders.");
  const byVariant = new Map();
  for (const group of active) for (const item of group.lineItems.nodes) {
    if (item.remainingQuantity <= 0) continue;
    const line = item.lineItem;
    const variant = line.variant;
    const id = variant?.id || line.id;
    const existing = byVariant.get(id);
    if (existing) { existing.quantity += item.remainingQuantity; continue; }
    byVariant.set(id, {id, title:line.title, variantTitle:line.variantTitle, productType:variant?.product?.productType || "", image:line.image?.url || null,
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

export function allVerified(lines, counts) {
  return lines.length > 0 && lines.every(line => line.codes.length > 0 && counts[line.id] === line.quantity);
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
