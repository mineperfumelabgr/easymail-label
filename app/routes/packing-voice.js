import db from "../db.server";
import {
  packingIdentity,
  deviceFor,
  packingAdmin,
  checkOrigin,
  noStoreHeaders,
} from "../services/packing-access.server";
import {
  catalog,
  inventory,
  generate,
  configured,
} from "../services/greek-voice.server";
async function authorize(request) {
  const identity = await packingIdentity(request, await deviceFor(request));
  if (!identity) throw new Response(null, { status: 401 });
  return identity;
}
export async function loader({ request }) {
  const { shop } = await authorize(request);
  const phrase = new URL(request.url).searchParams.get("phrase");
  if (phrase) {
    const row = await db.greekClip.findUnique({
      where: { shop_phrase: { shop, phrase } },
    });
    if (!row?.audio) return new Response(null, { status: 404 });
    return new Response(row.audio, {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "private, max-age=604800, immutable",
      },
    });
  }
  const rows = await inventory(shop);
  return Response.json(
    {
      clips: rows
        .filter((r) => r.state === "ready")
        .map((r) => [r.phrase, +r.updated]),
      auto: configured() && rows.some((r) => !r.phrase && r.state === "auto"),
    },
    { headers: noStoreHeaders() },
  );
}
export async function action({ request }) {
  checkOrigin(request);
  const identity = await authorize(request),
    { shop } = identity;
  const flag = await db.greekClip.findUnique({
    where: { shop_phrase: { shop, phrase: "" } },
  });
  if (!configured() || flag?.state !== "auto") return Response.json({});
  const { phrase } = await request.json();
  if (phrase)
    return Response.json({ ok: await generate(shop, phrase, null, true) });
  const keys = new Set(await catalog(await packingAdmin(identity), shop));
  return Response.json({
    missing: (await inventory(shop))
      .filter((r) => r.state === "new" && keys.has(r.phrase))
      .map((r) => r.phrase),
  });
}
