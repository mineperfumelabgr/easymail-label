import db from "../db.server";
import {genikiLive,genikiSandbox} from "./geniki.server";

export async function genikiCustomerReturn(shop,f) {
      const row = await db.courierShipment.findFirstOrThrow({
        where: { id: String(f.get("id")), shop, carrier: "Geniki" },
      });
      if (
        !row.voucher ||
        !(row.sourceOrderId || row.orderId).startsWith(
          "gid://shopify/Order/",
        ) ||
        ["Cancelled", "Superseded"].includes(row.status)
      )
        throw new Error("Select an active Geniki order shipment.");
      const api = row.environment === "test" ? genikiSandbox : genikiLive;
      const key = await api.authenticate();
      let serial = row.returnSerial;
      if (!serial) {
        if (f.get("requested") !== "on")
          throw new Error("Confirm the customer's return request.");
        const days = Number(f.get("days"));
        if (!Number.isInteger(days) || days < 1 || days > 365)
          throw new Error("Choose a coupon validity between 1 and 365 days.");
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
      return {
        ok:true, message: "Return coupon " + serial + " ready to print.",
        documentName:"Geniki return coupon",
        pdf: pdf.toString("base64"),
        number: "return-" + serial,
      };

}
