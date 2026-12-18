import { returnTarget, stageLabel, sendLabel } from "./shopify-return.server";
import db from "../db.server";
import { genikiLive, genikiSandbox } from "./geniki.server";

export async function genikiCustomerReturn(shop, f, admin) {
  const row = await db.courierShipment.findFirstOrThrow({
    where: { id: String(f.get("id")), shop, carrier: "Geniki" },
  });
  if (
    !row.voucher ||
    !(row.sourceOrderId || row.orderId).startsWith("gid://shopify/Order/") ||
    ["Cancelled", "Superseded"].includes(row.status)
  )
    throw new Error("Select an active Geniki order shipment.");
  if (f.get("notifyCustomer") !== "yes")
    throw Error("Confirm customer notification first.");
  if (row.environment !== "live")
    throw Error("Customer notification disabled in sandbox.");
  if (row.returnDeliveryId)
    return {
      ok: true,
      message: "Label already attached. No new notification requested.",
    };
  if ((row.returnSerial || row.returnPending) && !row.returnTargetId)
    throw Error("Legacy coupon. Verify it manually in Shopify before sending.");
  const orderId = row.sourceOrderId || row.orderId;
  const target = await returnTarget(admin, orderId, row.fulfillmentId);
  if (row.returnTargetId && row.returnTargetId !== target)
    throw Error("Coupon belongs to another return.");
  if (
    !row.returnSerial &&
    (f.get("requested") !== "on" ||
      !Number.isInteger(Number(f.get("days"))) ||
      Number(f.get("days")) < 1 ||
      Number(f.get("days")) > 365)
  )
    throw Error("Confirm the request and choose 1–365 days.");
  let lock;
  try {
    lock = await db.courierShipment.updateMany({
      where: {
        shop,
        id: row.id,
        returnTargetId: row.returnTargetId,
        returnSending: false,
        returnDeliveryId: null,
        voucher: row.voucher,
        status: row.status,
      },
      data: { returnTargetId: target, returnSending: true },
    });
  } catch (error) {
    if (error.code === "P2002")
      throw Error("Another shipment is linked to this Shopify return.");
    throw error;
  }
  if (!lock.count)
    throw Error("Return in progress or shipment changed. Refresh Shopify.");
  let uncertain = false;
  try {
    const api = row.environment === "test" ? genikiSandbox : genikiLive;
    const key = await api.authenticate();
    let serial = row.returnSerial;
    if (!serial) {
      const days = Number(f.get("days"));
      const claim = await db.courierShipment.updateMany({
        where: { id: row.id, shop, returnSerial: null, returnPending: false },
        data: { returnPending: true },
      });
      let response;
      try {
        response = claim.count
          ? await api.createOrderReturn(key, row.voucher, days)
          : await api.findOrderReturn(key, row.voucher);
      } catch (error) {
        if (
          claim.count &&
          error.genikiCode &&
          /^-?\d+$/.test(error.genikiCode)
        ) {
          await db.courierShipment.updateMany({
            where: { id: row.id, returnSerial: null },
            data: { returnPending: false },
          });
        }
        throw error;
      }
      serial = response.ReturnSerial;
      if (!serial)
        throw new Error(
          "Geniki has not confirmed the return coupon. Check again before issuing another.",
        );
      await db.courierShipment.update({
        where: { id: row.id },
        data: { returnSerial: serial, returnPending: false },
      });
    }
    const pdf = await api.returnPdf(key, serial);
    const url = await stageLabel(admin, pdf);
    if ((await returnTarget(admin, orderId, row.fulfillmentId)) !== target)
      throw Error("Shopify return changed. No notification requested.");
    uncertain = true;
    const deliveryId = await sendLabel(admin, target, url);
    await db.courierShipment.update({
      where: { id: row.id },
      data: { returnDeliveryId: deliveryId, returnSending: false },
    });
    return {
      ok: true,
      message:
        "Geniki coupon " +
        serial +
        " attached to Shopify. Customer notification requested.",
    };
  } catch (error) {
    if (!uncertain || error.rejectedByShopify)
      await db.courierShipment.update({
        where: { id: row.id },
        data: { returnSending: false },
      });
    else
      throw Error(
        "Delivery status unknown. Check the return in Shopify before any further action.",
      );
    throw error;
  }
}
