export const defaults = {
  "20 ml": 2,
  "50 ml": 2,
  "100 ml": 2,
  "Sample Set": 5,
  Body: 2,
  Other: 0,
};
export const initial = () => ({
  groups: { ...defaults },
  items: {},
  sales: {},
  since: null,
  synced: null,
});
export function category(v) {
  const name = [
    v.product.title,
    v.title,
    v.product.productType,
    ...(v.product.tags || []),
  ].join(" ");
  if (v.product.isGiftCard || /\btesters?\b|δοκιμαστ/i.test(name)) return null;
  if (/sample[ -]*sets?/i.test(v.product.title + " " + v.product.productType))
    return "Sample Set";
  if (/\b2\s*ml\b/i.test(v.title)) return null;
  if (/\bbody\b|after\s*shave/i.test(name)) return "Body";
  const ml = (v.title === "Default Title" ? v.product.title : v.title).match(
    /\b(20|50|100)\s*ml\b/i,
  )?.[1];
  return ml ? ml + " ml" : "Other";
}
// Retail and online use one shared physical stock, including committed orders.
export const physicalFields = `inventoryItem{tracked inventoryLevels(first:3){
  pageInfo{hasNextPage} nodes{quantities(names:["on_hand"]){name quantity}}
}}`;
export function physicalStock(inventory) {
  const levels = inventory?.inventoryLevels;
  if (!inventory?.tracked || levels?.pageInfo?.hasNextPage !== false || !levels.nodes?.length) return null;
  let total = 0;
  for (const level of levels.nodes) {
    const qty = level?.quantities?.find(q => q.name === "on_hand")?.quantity;
    if (!Number.isInteger(qty)) return null;
    total += qty;
  }
  return total;
}

export function catalog(state, variants) {
  for (const item of Object.values(state.items)) item.archived = true;
  for (const v of variants) {
    const group = category(v);
    if (!group) continue;
    const old = state.items[v.id];
    state.items[v.id] = {
      shelf: 0,
      ready: 0,
      override: null,
      ...old,
      archived: false,
      id: v.id,
      title: v.product.title,
      variantTitle: v.title === "Default Title" ? "" : v.title,
      productType: v.product.productType,
      mainCollection: v.product.main,
      lastPieces: v.product.last,
      group,
      onHand: physicalStock(v.inventoryItem),
      available:
        v.inventoryItem.tracked && Number.isInteger(v.inventoryQuantity)
          ? v.inventoryQuantity
          : null,
      codes: [
        ...new Set(
          [v.barcode, ...(v.barcodes?.nodes || []).map((b) => b.value)].filter(
            Boolean,
          ),
        ),
      ],
      image:
        v.media?.nodes?.[0]?.preview?.image?.url ||
        v.product.featuredMedia?.preview?.image?.url ||
        null,
    };
  }
}
export function rows(state) {
  return Object.values(state.items)
    .filter((i) => !i.archived)
    .map((i) => {
      const target = i.override ?? state.groups[i.group];
      const free = Math.max(0, (i.available ?? 0) - i.shelf - i.ready);
      const gap = Math.max(0, target - i.shelf - i.ready);
      const prepare = state.since ? Math.min(gap, free) : 0;
      return {
        ...i,
        discrepancy: Number.isInteger(i.onHand) && i.shelf + i.ready > Math.max(0,i.onHand),
        target,
        free,
        prepare,
        waiting: state.since ? gap - prepare : 0,
      };
    })
    .sort(
      (a, b) =>
        Number(!!a.shelf) - Number(!!b.shelf) ||
        a.title.localeCompare(b.title) ||
        a.group.localeCompare(b.group, undefined, { numeric: true }),
    );
}
export function sales(state, orders) {
  const events = [];
  for (const o of orders) {
    if (
      o.sourceName?.toLowerCase() !== "pos" ||
      o.test ||
      o.cancelledAt ||
      !["PAID", "PARTIALLY_REFUNDED", "REFUNDED"].includes(
        o.displayFinancialStatus,
      ) ||
      Date.parse(o.processedAt) <= Date.parse(state.since)
    )
      continue;
    for (const line of o.lineItems.nodes) {
      const item = state.items[line.variant?.id];
      if (!item || item.archived) continue;
      const prior = state.sales[line.id] || 0;
      const n = line.quantity - prior;
      if (n <= 0) continue;
      state.sales[line.id] = line.quantity;
      if (!(item.override ?? state.groups[item.group])) continue;
      const taken = Math.min(item.shelf, n);
      item.shelf -= taken;
      events.push({
        id: item.id,
        title: item.title + " " + item.variantTitle,
        qty: n,
        shelf: taken,
        upstairs: n - taken,
        order: o.name,
      });
    }
  }
  return events;
}
function ensure(ok, error = "invalid") {
  if (!ok) throw Error(error);
}
function quantity(n) {
  ensure(Number.isInteger(n) && n >= 0 && n <= 9999);
  return n;
}
export function change(state, input, admin, now) {
  const { op, id, qty } = input;
  const all = rows(state);
  const item = all.find((i) => i.id === id);
  const raw = state.items[id];
  if (op === "group" || op === "target") {
    ensure(admin);
    if (op === "group") {
      ensure(Object.hasOwn(defaults, id));
      state.groups[id] = quantity(qty);
    } else {
      ensure(item);
      raw.override = qty === null ? null : quantity(qty);
    }
    return { id, title: item ? item.title + " " + item.variantTitle : id, qty };
  }
  const active = all.filter((i) => i.target > 0);
  if (op === "count") {
    ensure(
      active.length > 0 &&
        input.counts &&
        Object.keys(input.counts).length === active.length,
    );
    const changes = [];
    for (const i of active) {
      const n = quantity(input.counts[i.id]);
      if (i.shelf !== n)
        changes.push({
          id: i.id,
          title: i.title + " " + i.variantTitle,
          from: i.shelf,
          to: n,
        });
      state.items[i.id].shelf = n;
    }
    state.since = now;
    state.sales = {};
    return { qty: active.length, changes };
  }
  ensure(state.since, "count");
  if (op === "transferAll") {
    const moved = [];
    for (const i of all.filter((i) => i.ready)) {
      const r = state.items[i.id];
      moved.push({
        id: r.id,
        title: r.title + " " + r.variantTitle,
        qty: r.ready,
      });
      r.shelf += r.ready;
      r.ready = 0;
    }
    ensure(moved.length);
    return { qty: moved.reduce((n, r) => n + r.qty, 0), moved };
  }
  ensure(item);
  quantity(qty);
  if (op === "correct") {
    ensure(admin);
    raw.shelf = qty;
  } else {
    ensure(qty > 0);
    if (op === "prepare") {
      ensure(qty <= item.prepare, "stock");
      ensure(
        Array.isArray(input.codes) &&
          input.codes.length === qty &&
          input.codes.every((c) =>
            c === null
              ? input.manual === true &&
                (!item.codes.length ||
                  input.manualReason === "missing-or-unreadable")
              : item.codes.includes(c),
          ),
        "barcode",
      );
      raw.ready += qty;
    } else if (op === "transfer" || op === "unpack") {
      ensure(qty <= item.ready);
      raw.ready -= qty;
      if (op === "transfer") raw.shelf += qty;
    } else if (op === "take") {
      ensure(qty <= item.shelf);
      raw.shelf -= qty;
    } else throw Error("invalid");
  }
  return {
    id,
    title: item.title + " " + item.variantTitle,
    qty,
    manual: op === "prepare" && input.codes.includes(null),
    ...(op === "prepare" && input.codes.includes(null)
      ? {
          manualQty: input.codes.filter((code) => code === null).length,
          manualReason: item.codes.length
            ? "missing-or-unreadable"
            : "no-code-on-file",
        }
      : {}),
    from: item.shelf,
    to: raw.shelf,
    ready: raw.ready,
  };
}

export function retailList(items, tab, group = "", query = "") {
  const needle = query.trim().toLowerCase();
  return items.filter((item) => {
    if (tab === "count" ? !item.target : tab !== "settings" && !(item[tab] > 0))
      return false;
    if (group && group !== item.group) return false;
    return [item.title, item.variantTitle, ...item.codes]
      .join(" ")
      .toLowerCase()
      .includes(needle);
  });
}

const nameOrder = new Intl.Collator("en", {
  sensitivity: "base",
  numeric: true,
});
export function compareRetailNames(a, b) {
  return (
    nameOrder.compare(a.title, b.title) ||
    nameOrder.compare(a.variantTitle || "", b.variantTitle || "")
  );
}
