import { authenticate } from "../shopify.server";
import { retail, retailError } from "../services/retail.server";
import { useFetcher, useLoaderData } from "react-router";
import RetailAdmin from "../components/RetailAdmin";
export async function loader({ request }) {
  const { session, admin } = await authenticate.admin(request);
  return retail(admin, session.shop, "Admin", { op: "read" }, true);
}
export async function action({ request }) {
  const { session, admin } = await authenticate.admin(request);
  try {
    return await retail(
      admin,
      session.shop,
      "Admin",
      await request.json(),
      true,
    );
  } catch (e) {
    return retailError(e);
  }
}
export default function Page() {
  const data = useLoaderData(),
    f = useFetcher();
  return (
    <RetailAdmin
      data={data}
      busy={f.state !== "idle"}
      error={f.data?.error}
      send={(input) =>
        f.submit(
          { ...input, revision: data.revision },
          { method: "post", encType: "application/json" },
        )
      }
    />
  );
}
