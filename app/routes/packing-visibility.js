import { randomBytes, createHash } from "node:crypto";
import db from "../db.server";
import {
  checkOrigin,
  checkPackingPin,
  deviceFor,
  noStoreHeaders,
  packingIdentity,
} from "../services/packing-access.server";
import { isManager } from "../services/station-admin.server";
import { initial } from "../services/retail";

const digest = (value) => createHash("sha256").update(value).digest("hex");
export async function action({ request }) {
  checkOrigin(request);
  const reply = (data, status = 200) =>
    Response.json(data, { headers: noStoreHeaders(), status });
  const device = await deviceFor(request);
  if (!device || (await packingIdentity(request, device)))
    return reply({ error: "denied" }, 403);
  const { shop, id: deviceId } = device;
  const input = await request.json();
  if (input.op === "unlock") {
    const { employee, error } = await checkPackingPin(device, input.pin);
    if (error || !isManager({ employee }))
      return reply({ error: "denied" }, 403);
    const permit = randomBytes(32).toString("hex");
    const fields = {
      managerId: employee.id,
      permitHash: digest(permit),
      expires: new Date(Date.now() + 60000),
    };
    const record = await db.retailVisibility.upsert({
      where: { deviceId },
      create: { deviceId, shop, ...fields },
      update: fields,
    });
    return reply({ permit, visible: record.visible });
  }
  if (
    input.op !== "set" ||
    typeof input.visible !== "boolean" ||
    typeof input.permit !== "string" ||
    input.permit.length !== 64
  )
    return reply({ error: "invalid" }, 400);
  const saved = await db.$transaction(
    async (tx) => {
      const access = await tx.retailVisibility.findFirst({
        where: {
          deviceId,
          shop,
          permitHash: digest(input.permit),
          expires: { gt: new Date() },
        },
      });
      if (!access) return false;
      const employee = await tx.employee.findFirst({
        where: { id: access.managerId, shop, packingEnabled: true },
        select: { id: true, name: true },
      });
      if (!isManager({ employee })) return false;
      const result = await tx.retailVisibility.updateMany({
        where: {
          deviceId,
          shop,
          permitHash: access.permitHash,
          expires: { gt: new Date() },
        },
        data: {
          permitHash: null,
          expires: null,
          managerId: null,
          visible: input.visible,
        },
      });
      if (!result.count) return false;
      if (input.visible)
        await tx.retailStock.upsert({
          where: { shop },
          create: { shop, enabled: true, state: initial() },
          update: { enabled: true, revision: { increment: 1 } },
        });
      await tx.retailEvent.create({
        data: {
          shop,
          actor: employee.name,
          action: input.visible ? "Show on tablet" : "Hide on tablet",
          details: { title: device.name },
        },
      });
      return true;
    },
    { isolationLevel: "Serializable" },
  );
  return saved ? reply({ saved: true }) : reply({ error: "expired" }, 403);
}
