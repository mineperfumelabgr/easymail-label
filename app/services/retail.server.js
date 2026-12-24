import { randomUUID } from "node:crypto";
import db from "../db.server";
import { initial, catalog, rows, sales, change, physicalFields, physicalStock } from "./retail";
const variants = `query RetailCatalog($after:String){
 productVariants(first:50,after:$after){
 pageInfo{hasNextPage endCursor}
 nodes{id title barcodes(first:10){nodes{value}} inventoryQuantity ${physicalFields}
 media(first:1){nodes{preview{image{url(transform:{maxWidth:160})}}}}
 product{status title productType isGiftCard tags main:inCollection(id:"gid://shopify/Collection/656458744156") last:inCollection(id:"gid://shopify/Collection/656458875228") featuredMedia{preview{image{url(transform:{maxWidth:160})}}}}}
 }}`;
const orders = `query RetailSales($after:String,$q:String!){
 orders(first:10,after:$after,query:$q,sortKey:UPDATED_AT){
 pageInfo{hasNextPage endCursor}
 nodes{id name sourceName test processedAt cancelledAt displayFinancialStatus
 lineItems(first:50){pageInfo{hasNextPage} nodes{id quantity variant{id}}}}
 }}`;
async function pages(admin, query, name, q) {
  const list = [];
  let after = null;
  do {
    const result = await (
      await admin.graphql(query, { variables: { after, ...(q ? { q } : {}) } })
    ).json();
    if (result.errors?.length || !result.data?.[name]) throw Error("sync");
    const page = result.data[name];
    list.push(...page.nodes);
    after = page.pageInfo.hasNextPage ? page.pageInfo.endCursor : null;
  } while (after);
  return list;
}
export async function badge(shop, employeeId) {
  const record = await db.retailStock.findUnique({ where: { shop } });
  if (!record?.enabled) return { enabled: false };
  const { state } = record;
  return {
    enabled: true,
    revision: record.revision,
    total: rows(state).reduce(
      (n, i) =>
        n +
        (!i.reservation || i.reservation.owner === employeeId ? i.prepare : 0),
      0,
    ),
    synced: state.synced,
  };
}
const assignedOps = new Set(["reserve", "resume", "prepare", "release"]);
export async function retail(
  admin,
  shop,
  actor,
  input,
  manager = false,
  operator = null,
) {
  // Compare-and-swap the shop snapshot. Recheck ownership on every retry.
  for (let attempt = 0; ; attempt++) {
    try {
      return await applyRetail(admin, shop, actor, input, manager, operator);
    } catch (e) {
      if (
        e.message !== "stale" ||
        attempt >= 3 ||
        !(assignedOps.has(input.op) || input.op === "sync")
      )
        throw e;
    }
  }
}

function assignment(state, input, operator, actor, now) {
  const { op, ids, tokens } = input;
  if (
    !operator?.id ||
    !Array.isArray(ids) ||
    !ids.length ||
    new Set(ids).size !== ids.length
  )
    throw Error("invalid");
  const byId = new Map(rows(state).map((i) => [i.id, i]));
  const changes = ids.map((id) => {
    const item = byId.get(id);
    if (!item?.prepare) throw Error("stock");
    const prior = item.reservation;
    if (op === "reserve") {
      if (prior) throw Error("reserved");
    } else if (
      !prior ||
      prior.token !== tokens?.[id] ||
      (prior.owner !== operator.id && !(op === "release" && operator.manager))
    )
      throw Error("reserved");
    return {
      id,
      title: item.title + " " + item.variantTitle,
      qty: item.prepare,
      owner: prior?.owner || operator.id,
    };
  });
  for (const { id } of changes) {
    if (op === "release") delete state.items[id].reservation;
    else
      state.items[id].reservation = {
        owner: operator.id,
        name: actor,
        token: randomUUID(),
        at: now,
      };
  }
  return { changes, qty: changes.reduce((n, i) => n + i.qty, 0) };
}
async function applyRetail(admin, shop, actor, input, manager, operator) {
  const record = await db.retailStock.findUnique({ where: { shop } });
  const { state = initial(), revision = 0 } = record || {};
  let enabled = !!record?.enabled;
  const { op } = input;
  if (!manager && !enabled) throw Error("disabled");
  if (
    !assignedOps.has(op) &&
    op !== "sync" &&
    op !== "read" &&
    input.revision !== revision
  )
    throw Error("stale");
  const now = new Date().toISOString();
  const events = [];
  if (op === "enable") {
    if (!manager || typeof input.enabled !== "boolean") throw Error("invalid");
    enabled = input.enabled;
    events.push({ action: enabled ? "enable" : "disable", details: {} });
  } else if (["reserve", "release", "resume"].includes(op)) {
    if (!enabled) throw Error("disabled");
    events.push({
      action: op,
      details: assignment(state, input, operator, actor, now),
    });
  } else if (op === "sync" || op === "read") {
    if (enabled && op === "sync") {
      const list = await pages(admin, variants, "productVariants");
      if (!list.length) throw Error("sync");
      catalog(
        state,
        list.filter((v) => v.product.status === "ACTIVE"),
      );
      if (state.since) {
        const from = new Date(
          Math.max(
            Date.parse(state.since),
            Date.parse(state.synced || state.since) - 3600000,
          ),
        ).toISOString();
        const pos = await pages(
          admin,
          orders,
          "orders",
          "source_name:pos updated_at:>='" + from + "'",
        );
        if (pos.some((o) => o.lineItems.pageInfo.hasNextPage))
          throw Error("large");
        const changes = sales(state, pos);
        if (changes.length)
          events.push({
            action: "POS",
            actor: "Shopify POS",
            details: { changes, qty: changes.reduce((n, i) => n + i.qty, 0) },
          });
      }
      state.synced = now;
    }
  } else {
    if (!enabled) throw Error("disabled");
    if (op === "prepare") {
      const i = state.items[input.id];
      if (!i) throw Error("invalid");
      if (
        !operator?.id ||
        !i.reservation ||
        i.reservation.owner !== operator.id ||
        i.reservation.token !== input.token
      )
        throw Error("reserved");
      const result = await (
        await admin.graphql(
          `query RetailAvailable($id:ID!){productVariant(id:$id){inventoryQuantity ${physicalFields} product{status}}}`,
          { variables: { id: i.id } },
        )
      ).json();
      const v = result.data?.productVariant;
      if (
        result.errors?.length ||
        !v?.inventoryItem.tracked ||
        v.product.status !== "ACTIVE" ||
        !Number.isInteger(v.inventoryQuantity)
      )
        throw Error("refresh");
      i.available = v.inventoryQuantity;
      i.onHand = physicalStock(v.inventoryItem);
    }
    events.push({ action: op, details: change(state, input, manager, now) });
    if (op === "prepare") delete state.items[input.id].reservation;
  }
  const save = events.length > 0 || (enabled && op === "sync");
  if (save) {
    const needed = new Set(
      rows(state)
        .filter((i) => i.prepare > 0)
        .map((i) => i.id),
    );
    for (const i of Object.values(state.items))
      if (!needed.has(i.id)) delete i.reservation;
  }
  if (save)
    await db.$transaction(async (tx) => {
      const data = { state, enabled, revision: revision + 1 };
      if (!record) await tx.retailStock.create({ data: { shop, ...data } });
      else if (
        !(await tx.retailStock.updateMany({ where: { shop, revision }, data }))
          .count
      )
        throw Error("stale");
      if (op === "enable" && !enabled)
        await tx.retailVisibility.updateMany({
          where: { shop },
          data: { visible: false, permitHash: null, expires: null },
        });
      for (const e of events)
        await tx.retailEvent.create({ data: { shop, actor, ...e } });
    });
  return {
    enabled,
    revision: revision + Number(save),
    synced: state.synced,
    since: state.since,
    groups: state.groups,
    items: enabled
      ? rows(state).map((i) => {
          if (
            !i.reservation ||
            operator?.manager ||
            i.reservation.owner === operator?.id
          )
            return i;
          return { ...i, reservation: { owner: i.reservation.owner } };
        })
      : [],
    history: manager
      ? await db.retailEvent.findMany({
          where: { shop },
          orderBy: { createdAt: "desc" },
          take: 100,
        })
      : [],
  };
}
export function retailError(e) {
  return {
    error: [
      "reserved",
      "disabled",
      "barcode",
      "count",
      "stock",
      "stale",
      "invalid",
      "large",
      "refresh",
    ].includes(e.message)
      ? e.message
      : "sync",
  };
}
