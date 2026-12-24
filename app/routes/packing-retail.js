import { orderShelf } from "../services/order-shelf.server";
import { isManager } from "../services/station-admin.server";
import db from "../db.server";
import {
  deviceFor,
  packingIdentity,
  packingAdmin,
  checkOrigin,
  noStoreHeaders,
} from "../services/packing-access.server";
import { retail, badge, retailError } from "../services/retail.server";
async function respond(request, post) {
  const identity = await packingIdentity(request, await deviceFor(request));
  const headers = noStoreHeaders();
  if (!identity)
    return Response.json({ error: "login" }, { headers, status: 401 });
  try {
    const access = await db.retailVisibility.findFirst({
      where: {
        deviceId: identity.deviceId,
        shop: identity.shop,
        visible: true,
      },
    });
    if (!access)
      return Response.json(
        { enabled: false, error: "disabled" },
        { headers, status: post ? 403 : 200 },
      );
    if (!post)
      return Response.json(await badge(identity.shop, identity.employee.id), {
        headers,
      });
    const input = await request.json();
    if (input.employee !== identity.employee.id) throw Error("stale");
    if (["orderShelf", "takeOrderUnit"].includes(input.op))
      return Response.json(await orderShelf(identity, input, () => packingAdmin(identity)), { headers });
    return Response.json(
      await retail(
        await packingAdmin(identity),
        identity.shop,
        identity.employee.name,
        input,
        ["group", "target"].includes(input.op) && isManager(identity),
        { id: identity.employee.id, manager: isManager(identity) },
      ),
      { headers },
    );
  } catch (e) {
    return Response.json(retailError(e), { headers, status: 400 });
  }
}
export const loader = ({ request }) => respond(request, false);
export function action({ request }) {
  checkOrigin(request);
  return respond(request, true);
}
