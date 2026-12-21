import {
  packingIdentity,
  packingAdmin,
  deviceFor,
  noStoreHeaders,
} from "../services/packing-access.server";
import { MAX_PDF } from "../services/product-labels.js";
const fields = `id title sku label:metafield(namespace:"custom",key:"packaging_label"){reference{... on GenericFile{id fileStatus url mimeType originalFileSize}}}`;
const thumbnail = "preview{image{url(transform:{maxWidth:144,maxHeight:144})}}";
const listFields = `${fields} media(first:1){nodes{${thumbnail}}} product{title featuredMedia{${thumbnail}}}`;
function describe(v) {
  const file = v.label?.reference;
  return {
    id: v.id,
    name: v.product.title,
    image: v.media?.nodes?.[0]?.preview?.image?.url || v.product.featuredMedia?.preview?.image?.url || null,
    size: v.title === "Default Title" ? "" : v.title,
    sku: v.sku,
    file:
      file?.fileStatus === "READY" &&
      file.url &&
      ["application/pdf", "application/octet-stream"].includes(file.mimeType) &&
      Number(file.originalFileSize) <= MAX_PDF
        ? file.id
        : null,
  };
}
export async function loader({ request }) {
  const identity = await packingIdentity(request, await deviceFor(request));
  const headers = noStoreHeaders();
  const fail = (status) =>
    Response.json({ error: status }, { headers, status });
  if (!identity) return fail(401);
  const p = new URL(request.url).searchParams;
  try {
    const admin = await packingAdmin(identity);
    async function query(text, variables) {
      const r = await (await admin.graphql(text, { variables })).json();
      if (r.errors?.length || !r.data) throw Error();
      return r.data;
    }
    if (p.has("id")) {
      const id = p.get("id");
      if (!/^gid:\/\/shopify\/ProductVariant\/\d+$/.test(id)) return fail(400);
      const v = (
        await query(
          `query BoxLabel($id:ID!){productVariant(id:$id){${fields} product{title}}}`,
          { id },
        )
      ).productVariant;
      if (!v) return fail(404);
      const item = describe(v);
      if (!p.has("file")) return Response.json(item, { headers });
      if (!item.file || p.get("file") !== item.file) return fail(409);
      const url = new URL(v.label.reference.url);
      if (url.origin !== "https://cdn.shopify.com") return fail(422);
      const r = await fetch(url, {
        redirect: "error",
        signal: AbortSignal.timeout(18000),
      });
      if (!r.ok || Number(r.headers.get("content-length")) > MAX_PDF)
        return fail(502);
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (
        bytes.length > MAX_PDF ||
        new TextDecoder().decode(bytes.slice(0, 5)) !== "%PDF-"
      )
        return fail(422);
      return new Response(bytes, {
        headers: {
          ...headers,
          "Content-Type": "application/pdf",
          "Content-Disposition": "attachment; filename=label.pdf",
        },
      });
    }
    let after = null;
    const items = [];
    do {
      const result = (
        await query(
          `query ProductLabels($after:String){productVariants(first:50,after:$after){nodes{${listFields}}pageInfo{hasNextPage endCursor}}}`,
          { after },
        )
      ).productVariants;
      items.push(...result.nodes.map(describe));
      after = result.pageInfo.hasNextPage ? result.pageInfo.endCursor : null;
    } while (after);
    return Response.json(
      {
        items: items.sort(
          (a, b) =>
            a.name.localeCompare(b.name) ||
            a.size.localeCompare(b.size, "en", { numeric: true }),
        ),
      },
      { headers },
    );
  } catch {
    return fail(502);
  }
}
