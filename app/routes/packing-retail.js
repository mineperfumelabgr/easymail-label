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
    if (!post) return Response.json(await badge(identity.shop), { headers });
    const input = await request.json();
    if (input.employee !== identity.employee.id) throw Error("stale");
    return Response.json(
      await retail(
        await packingAdmin(identity),
        identity.shop,
        identity.employee.name,
        input,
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
