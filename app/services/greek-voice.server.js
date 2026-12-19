import db from "../db.server";
import { greekName, greekPhrases } from "./station-feedback";
const clips = db.greekClip;
export const configured = () => Boolean(process.env.ELEVENLABS_API_KEY);
export async function catalog(admin, shop) {
  const entries = new Map(greekPhrases().map((p) => [p, p]));
  for (const { name } of await db.employee.findMany({
    where: { shop, packingEnabled: true },
    select: { name: true },
  })) {
    const first = name.trim().split(/\s+/)[0];
    if (first)
      entries.set(
        "Καλώς ήρθες, " + first,
        "Καλώς ήρθες, " +
          ({ LENA: "Λένα", SIMONE: "Σιμόνε" }[first.toUpperCase()] || first) +
          ".",
      );
  }
  let after = null;
  do {
    const result = await (
      await admin.graphql(
        `query VoiceProducts($after:String){products(first:100,after:$after,query:"status:active"){nodes{title isGiftCard} pageInfo{hasNextPage endCursor}}}`,
        { variables: { after } },
      )
    ).json();
    const { nodes, pageInfo } = result.data.products;
    for (const product of nodes) {
      const key = greekName(product.title);
      if (!product.isGiftCard && key && !entries.has(key))
        entries.set(key, key);
    }
    after = pageInfo.hasNextPage ? pageInfo.endCursor : null;
  } while (after);
  await clips.createMany({
    data: Array.from(entries, ([phrase, pronunciation]) => ({
      shop,
      phrase,
      pronunciation,
      state: "new",
    })),
    skipDuplicates: true,
  });
  return [...entries.keys()];
}
export const inventory = (shop) =>
  clips.findMany({
    where: { shop },
    select: { phrase: true, pronunciation: true, state: true, updated: true },
  });
export async function generate(shop, phrase, override, automatic = false) {
  if (!configured() || !phrase) return false;
  const where = { shop_phrase: { shop, phrase } };
  const row = await clips.findUnique({
    where,
    select: { state: true, pronunciation: true, updated: true },
  });
  if (!row || (automatic && row.state !== "new")) return false;
  const text = override?.trim() || row.pronunciation;
  if (text.length > 300) return false;
  const claim = await clips.updateMany({
    where: {
      shop,
      phrase,
      updated: row.updated,
      OR: [
        { state: { not: "busy" } },
        { updated: { lt: new Date(Date.now() - 120000) } },
      ],
    },
    data: { state: "busy" },
  });
  if (!claim.count) return false;
  try {
    const response = await fetch(
      "https://api.elevenlabs.io/v1/text-to-speech/sDgDRQKpnNcbC1a0eWzw",
      {
        method: "POST",
        headers: {
          "xi-api-key": process.env.ELEVENLABS_API_KEY,
          "Content-Type": "application/json",
          Accept: "audio/mpeg",
        },
        body: JSON.stringify({
          text,
          model_id: "eleven_v4",
          language_code: "el",
        }),
        signal: AbortSignal.timeout(20000),
      },
    );
    if (
      !response.ok ||
      !response.headers.get("content-type")?.startsWith("audio/")
    )
      throw Error();
    const audio = Buffer.from(await response.arrayBuffer());
    if (!audio.length) throw Error();
    await clips.update({
      where,
      data: { audio, pronunciation: text, state: "ready" },
    });
    return true;
  } catch {
    await clips.update({ where, data: { state: "failed" } });
    return false;
  }
}
