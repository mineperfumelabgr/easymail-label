import db from "../db.server";
import { packingOrder } from "./packing-station.server";
import { remainingLines } from "./packing-station";
import { change } from "./retail";

export async function orderShelf(identity, input, getAdmin) {
  const { shop, employee } = identity;
  const { orderId, id, unit } = input;
  if (typeof orderId !== "string" || typeof id !== "string" ||
      !Number.isSafeInteger(unit) || unit < 1) throw Error("invalid");
  const assignment = { shop, employeeId: employee.id };
  async function current(client) {
    const row = await client.packingStationPending.findFirst({
      where: assignment, orderBy: [{position:"asc"},{createdAt:"asc"}]
    });
    if (row?.orderId !== orderId || row.state !== "queued" || row.message === "ADMIN_REWORK")
      throw Error("stale");
    return row;
  }
  const row = await current(db);
  const key = JSON.stringify(["order-take", shop, orderId, id, unit]);
  const taken = client => client.retailEvent.findUnique({where:{id:key},select:{id:true}});
  const stock = client => client.retailStock.findUnique({where:{shop}});
  if (input.op === "orderShelf") {
    const record = await stock(db);
    const item = record?.state.items[id];
    if (!record?.enabled || !record.state.since || !item || item.archived) return {};
    return { shelf:item.shelf, taken:!!await taken(db) };
  }
  if (input.op !== "takeOrderUnit") throw Error("invalid");
  const pickup = row.carrier === "Pickup";
  const order = await packingOrder(await getAdmin(), orderId, {allowPickup:pickup});
  const line = remainingLines(order, {pickup}).find(item => item.id === id);
  if (!line || unit > line.quantity || order.test) throw Error("invalid");
  return db.$transaction(async tx => {
    if ((await current(tx)).id !== row.id) throw Error("stale");
    if (await taken(tx)) return {taken:true};
    const record = await stock(tx);
    if (!record?.enabled || !record.state.since) throw Error("disabled");
    const {state, revision} = record;
    if (!(state.items[id]?.shelf > 0)) throw Error("stock");
    const details = change(state, {op:"take", id, qty:1}, false, Date.now());
    const result = await tx.retailStock.updateMany({
      where:{shop, revision}, data:{state,revision:revision+1}
    });
    if (!result.count) throw Error("stale");
    await tx.retailEvent.create({data:{
      id:key, shop, actor:employee.name, action:"take",
      details:{...details, orderId, orderName:row.orderName, unit}
    }});
    return {taken:true};
  });
}
