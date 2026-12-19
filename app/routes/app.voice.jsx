import { authenticate } from "../shopify.server";
import db from "../db.server";
import {
  catalog,
  inventory,
  generate,
  configured,
} from "../services/greek-voice.server";
import { useFetcher, useLoaderData } from "react-router";
import { useEffect, useState } from "react";
export async function loader({ request }) {
  const {
    session: { shop },
    admin,
  } = await authenticate.admin(request);
  const keys = await catalog(admin, shop);
  const rows = new Map((await inventory(shop)).map((r) => [r.phrase, r]));
  return {
    enabled: configured(),
    auto: rows.get("")?.state === "auto",
    rows: keys.map((k) => rows.get(k)),
  };
}
export async function action({ request }) {
  const {
    session: { shop },
  } = await authenticate.admin(request);
  const { phrase, pronunciation, op } = Object.fromEntries(
    await request.formData(),
  );
  const where = { shop_phrase: { shop, phrase } };
  if (op === "auto" || op === "off") {
    await db.greekClip.upsert({
      where: { shop_phrase: { shop, phrase: "" } },
      create: { shop, phrase: "", pronunciation: "", state: op },
      update: { state: op },
    });
    return { ok: true };
  }
  if (op === "listen") {
    const clip = await db.greekClip.findUnique({ where });
    return {
      audio: clip?.audio ? Buffer.from(clip.audio).toString("base64") : null,
    };
  }
  return { ok: await generate(shop, phrase, pronunciation, op === "batch") };
}
export function shouldRevalidate({ formData }) {
  return formData?.get("op") !== "listen";
}
export default function Voice() {
  const { enabled, auto, rows } = useLoaderData(),
    f = useFetcher();
  const [batch, set] = useState(false);
  const missing = rows.filter((r) => r.state === "new");
  const busy = f.state !== "idle";
  function send(data) {
    f.submit(data, { method: "post" });
  }
  useEffect(() => {
    if (!batch || busy) return;
    if (!missing.length || f.data?.ok === false) {
      set(false);
      return;
    }
    send({ op: "batch", phrase: missing[0].phrase });
  }, [batch, busy, rows]);
  return (
    <s-page heading="Max in Greek">
      <s-section heading="Greek packing guide">
        <p>
          English keeps the existing tablet voices. Missing recordings use the
          tablet voice.
        </p>
        {!enabled && (
          <p>Set ELEVENLABS_API_KEY on Render to enable generation.</p>
        )}
        <p>
          {missing.length} missing ·{" "}
          {missing.reduce((n, r) => n + r.pronunciation.length, 0)} characters.
          Generation uses ElevenLabs credits. Preview a greeting first.
        </p>
        <button
          disabled={!batch && (!enabled || busy || !missing.length)}
          onClick={() => set(!batch)}
        >
          {batch ? "Stop after current clip" : "Generate missing"}
        </button>
        <label>
          <input
            type="checkbox"
            checked={auto}
            disabled={busy || batch || (!auto && !enabled)}
            onChange={() => send({ op: auto ? "off" : "auto" })}
          />{" "}
          Automatically generate missing recordings at Greek station login (uses
          credits)
        </label>
        {f.data?.ok === false && (
          <p>
            Generation stopped. Check API access, credits and clip status before
            retrying.
          </p>
        )}
        {f.data?.audio && (
          <audio
            controls
            autoPlay
            src={"data:audio/mpeg;base64," + f.data.audio}
          />
        )}
        {rows.map((r) => (
          <div
            key={r.phrase}
            style={{ padding: "12px 0", borderBottom: "1px solid #ddd" }}
          >
            <div>
              {r.phrase} · {r.state}
            </div>
            <f.Form
              method="post"
              style={{ display: "flex", gap: 6, flexWrap: "wrap" }}
            >
              <input type="hidden" name="phrase" value={r.phrase} />
              <input
                style={{ flex: 1 }}
                aria-label="Greek pronunciation"
                name="pronunciation"
                maxLength={300}
                defaultValue={r.pronunciation}
              />
              <button disabled={busy || batch || !enabled}>
                {r.state === "ready" ? "Regenerate" : "Generate"}
              </button>
              <button
                type="button"
                disabled={busy || batch || r.state !== "ready"}
                onClick={() => send({ op: "listen", phrase: r.phrase })}
              >
                Listen
              </button>
            </f.Form>
          </div>
        ))}
      </s-section>
    </s-page>
  );
}
