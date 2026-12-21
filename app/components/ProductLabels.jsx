import { useEffect, useRef, useState } from "react";
import { useStationLanguage, useTranslation } from "./Language";
import {
  previewProduct,
  printerSettings,
  printShippingPdf,
} from "../services/bluetooth-printer.client";
import { MAX_BATCH, MAX_PDF } from "../services/product-labels.js";
import "../styles/product-labels.css";
const endpoint = "/packing-products";
const url = (id) => endpoint + "?id=" + encodeURIComponent(id);
const title = (v) =>
  [v.name, v.size, v.sku && "SKU " + v.sku].filter(Boolean).join(" · ");
async function read(v) {
  if (v.local) return v.local.arrayBuffer();
  const r = await fetch(url(v.id) + "&file=" + encodeURIComponent(v.file), {
    cache: "no-store",
  });
  if (!r.ok || !r.headers.get("content-type")?.startsWith("application/pdf"))
    throw Error("PDF unavailable. Refresh.");
  return r.arrayBuffer();
}
function useList(id) {
  const [state, set] = useState({}),
    [n, refresh] = useState(0);
  useEffect(() => {
    let alive = true;
    set({});
    fetch(id ? url(id) : endpoint, { cache: "no-store" })
      .then(async (r) => {
        if (!r.ok) throw Error();
        const data = await r.json();
        if (alive) set({ data });
      })
      .catch(() => {
        if (alive) set({ error: true });
      });
    return () => {
      alive = false;
    };
  }, [n, id]);
  return { ...state, retry: () => refresh(n + 1) };
}
function usePrint() {
  const [busy, lock] = useState(false),
    [status, show] = useState(""),
    [failed, fail] = useState(false);
  const tr = useTranslation(),
    el = useStationLanguage() === "el";
  async function send(rows) {
    if (busy) return false;
    lock(true);
    fail(false);
    show("");
    try {
      const products = rows.map(([item, count]) => ({
        count,
        read: () => read(item),
      }));
      const r = await printShippingPdf(
        null,
        { ...printerSettings(), compression: "raw" },
        (s) => show(tr(s)),
        { products },
      );
      show(
        (el ? "Στάλθηκαν στον εκτυπωτή" : "Sent to printer") + " · " + r.pages,
      );
      return true;
    } catch (e) {
      fail(true);
      show(tr(e.message));
      return false;
    } finally {
      lock(false);
    }
  }
  return {
    busy,
    send,
    report: status && (
      <p
        role="status"
        className={failed ? "ps-feedback ps-error" : "ps-feedback ps-info"}
      >
        {status}
      </p>
    ),
  };
}
export function ProductHelp({ line, close, manual }) {
  const el = useStationLanguage() === "el",
    d = useRef(null);
  const valid = /^gid:\/\/shopify\/ProductVariant\/\d+$/.test(line.id);
  const { data, error, retry } = useList(valid ? line.id : "invalid");
  const { send, busy, report } = usePrint();
  useEffect(() => {
    const dialog = d.current;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  const available = valid && data?.id === line.id && data.file;
  return (
    <dialog
      ref={d}
      className="pl-dialog"
      aria-label={el ? "Βοήθεια προϊόντος" : "Product help"}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
    >
      <small>MINE · {el ? "ΒΟΗΘΕΙΑ ΠΡΟΪΟΝΤΟΣ" : "PRODUCT HELP"}</small>
      <h2>
        {line.title} {line.variantTitle}
      </h2>
      {data?.sku && <p>SKU {data.sku}</p>}
      <button type="button" disabled={busy} onClick={manual}>
        {el
          ? "Λείπει ή δεν διαβάζεται το barcode"
          : "Missing or unreadable barcode"}
      </button>
      <button
        type="button"
        disabled={busy || !available}
        onClick={() => send([[data, 1]])}
      >
        {el ? "Εκτύπωση ετικέτας κουτιού" : "Print box label"} · 90 × 210 mm
      </button>
      {valid && error ? (
        <button onClick={retry}>
          {el ? "Σφάλμα Shopify · Νέα προσπάθεια" : "Shopify error · Retry"}
        </button>
      ) : (
        !available && (
          <p>
            {valid && !data
              ? "…"
              : el
                ? "Δεν υπάρχει διαθέσιμη ετικέτα για αυτή την παραλλαγή."
                : "No label available for this variant."}
          </p>
        )
      )}
      {report}
      <button className="pl-back" type="button" disabled={busy} onClick={close}>
        {el ? "Επιστροφή στον έλεγχο" : "Back to product check"}
      </button>
    </dialog>
  );
}
function Preview({ item, onClose }) {
  const d = useRef(null),
    c = useRef(null),
    [error, set] = useState("");
  const el = useStationLanguage() === "el";
  useEffect(() => {
    const dialog = d.current,
      canvas = c.current;
    dialog.showModal();
    read(item)
      .then((bytes) => previewProduct(bytes, canvas))
      .catch((e) => set(e.message));
    return () => dialog.close();
  }, [item]);
  return (
    <dialog ref={d} className="pl-dialog" onCancel={onClose}>
      <strong>{title(item)}</strong>
      {error ? <p role="alert">{error}</p> : <canvas ref={c} />}
      <button onClick={onClose}>{el ? "Κλείσιμο" : "Close"}</button>
    </dialog>
  );
}
const normalize = (s) =>
  s
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9α-ω]/g, "");
export default function ProductLabels() {
  const el = useStationLanguage() === "el";
  const { data, error, retry } = useList();
  const [query, search] = useState(""),
    [filter, change] = useState("ready"),
    [counts, set] = useState({}),
    [preview, view] = useState(null),
    [locals, add] = useState([]),
    [recent, remember] = useState([]);
  const { busy, send, report } = usePrint();
  useEffect(() => {
    try {
      remember(JSON.parse(localStorage.getItem("mine.box.recent") || "[]"));
    } catch {}
  }, []);
  const all = [...locals, ...(data?.items || [])];
  const rows = all
    .filter((v) => counts[v.id] && v.file)
    .map((v) => [v, counts[v.id]]);
  const total = rows.reduce((n, [, count]) => n + count, 0);
  const visible = all.filter(
    (v) =>
      normalize(title(v)).includes(normalize(query)) &&
      (filter === "all" ||
        (filter === "ready" && v.file) ||
        (filter === "missing" && !v.file) ||
        (filter === "recent" && recent.includes(v.id)) ||
        (filter === "selected" && counts[v.id]) ||
        (v.file &&
          new RegExp("(^|[^0-9])" + filter + " *ml", "i").test(title(v)))),
  );
  async function print(list) {
    if (await send(list)) {
      const next = [
        ...new Set([
          ...list.map(([v]) => v.id).filter((id) => id.startsWith("gid:")),
          ...recent,
        ]),
      ].slice(0, 12);
      remember(next);
      try {
        localStorage.setItem("mine.box.recent", JSON.stringify(next));
      } catch {}
      set((old) => ({
        ...old,
        ...Object.fromEntries(list.map(([v]) => [v.id, 0])),
      }));
    }
  }
  return (
    <section className="ps-panel po-panel pl">
      <div className="pl-tools">
        <strong>VEVOR · 90 × 210 mm</strong>
        <button
          disabled={busy}
          onClick={() => {
            set({});
            retry();
          }}
        >
          ↻ {el ? "Ανανέωση" : "Refresh"}
        </button>
        <label>
          + PDF
          <input
            hidden
            type="file"
            accept="application/pdf,.pdf"
            multiple
            disabled={busy}
            onChange={(e) => {
              const files = Array.from(e.target.files);
              if (files.some((f) => f.size > MAX_PDF)) {
                alert("Max 12 MB / PDF");
                return;
              }
              add((old) => [
                ...files.map((f) => ({
                  local: f,
                  id: crypto.randomUUID(),
                  file: true,
                  name: f.name,
                })),
                ...old,
              ]);
              search("");
              change("ready");
              e.target.value = "";
            }}
          />
        </label>
      </div>
      <input
        className="pl-search"
        type="search"
        value={query}
        onChange={(e) => search(e.target.value)}
        placeholder={
          el
            ? "Αναζήτηση προϊόντος, μεγέθους ή SKU"
            : "Search by product, size or SKU"
        }
      />
      <div className="pl-tools">
        {[
          ["ready", el ? "Διαθέσιμες" : "Available"],
          ["20", "20 ml"],
          ["50", "50 ml"],
          ["100", "100 ml"],
          ["recent", el ? "Πρόσφατες" : "Recent"],
          ["missing", el ? "Χωρίς PDF" : "Missing PDF"],
          ["selected", el ? "Επιλεγμένες" : "Selected"],
        ].map(([key, name]) => (
          <button
            key={key}
            aria-pressed={filter === key}
            onClick={() => change(key)}
          >
            {name}
          </button>
        ))}
      </div>
      {error ? (
        <p role="alert">
          {el
            ? "Σφάλμα σύνδεσης Shopify"
            : "Could not load labels from Shopify"}
        </p>
      ) : !data ? (
        <p>…</p>
      ) : (
        !visible.length && (
          <p>{el ? "Δεν βρέθηκαν ετικέτες" : "No matching labels"}</p>
        )
      )}
      {visible.map((v) => {
        const n = counts[v.id] || 0;
        return (
          <div key={v.id} className="pl-row">
            <button
              className="pl-name"
              disabled={!v.file || busy}
              onClick={() => view(v)}
            >
              <span className="pl-thumb" aria-hidden="true">
                {v.image && <img key={v.image} src={v.image} alt="" loading="lazy" decoding="async" onError={e=>{e.currentTarget.hidden=true}} />}
              </span>
              <span className="pl-details">
                <strong>{v.name}</strong>
                <small>{[v.sku && "SKU " + v.sku, v.file ? (el ? "Προεπισκόπηση" : "Preview") : (el ? "Χωρίς PDF" : "Missing PDF")].filter(Boolean).join(" · ")}</small>
              </span>
              {v.size && <span className="pl-variant">{v.size.replace(/(\d)\s*ml\b/gi,"$1 ml")}</span>}
            </button>
            {v.file && (
              <>
                <div className="pl-step">
                  <button
                    disabled={busy || !n}
                    aria-label={"− " + title(v)}
                    onClick={() => set({ ...counts, [v.id]: n - 1 })}
                  >
                    −
                  </button>
                  <b>{n}</b>
                  <button
                    disabled={busy || total >= MAX_BATCH}
                    aria-label={"+ " + title(v)}
                    onClick={() => set({ ...counts, [v.id]: n + 1 })}
                  >
                    +
                  </button>
                </div>
                <button
                  className="pl-send"
                  disabled={busy}
                  onClick={() => print([[v, n || 1]])}
                >
                  {el ? "Εκτύπωση" : "Print"} × {n || 1}
                </button>
              </>
            )}
          </div>
        );
      })}
      <footer>
        {report}
        {total > 0 && (
          <div className="pl-tools">
            <button disabled={busy} onClick={() => set({})}>
              {el ? "Καθαρισμός" : "Clear"}
            </button>
            <button
              className="pl-send"
              disabled={busy || (!data && !locals.length)}
              onClick={() => print(rows)}
            >
              {el ? "Εκτύπωση επιλεγμένων" : "Print selected"} · {total}
            </button>
          </div>
        )}
      </footer>
      {preview && <Preview item={preview} onClose={() => view(null)} />}
    </section>
  );
}
