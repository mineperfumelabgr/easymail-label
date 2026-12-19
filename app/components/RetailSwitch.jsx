import { useState, useEffect, useRef } from "react";
import { useStationLanguage } from "./Language";
import { ProductPackagingGuide } from "./ProductPackagingGuide";
import { announceProduct, stopScanVoice } from "../services/station-feedback";
import "../styles/retail.css";

async function request(employee, input) {
  const response = await fetch(
    "/packing-retail",
    input
      ? {
          signal: AbortSignal.timeout(45000),
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ ...input, employee }),
        }
      : { cache: "no-store" },
  );
  return response.json();
}
export default function RetailSwitch({ employee, idle }) {
  const lang = useStationLanguage();
  const t = (en, el) => (lang === "el" ? el : en);
  const [badge, setBadge] = useState(null),
    [open, setOpen] = useState(false);
  const dialog = useRef(null);
  const draft = useRef(null);
  useEffect(() => {
    if (open) return;
    let active = true,
      running = false;
    async function check() {
      if (document.hidden || running) return;
      running = true;
      try {
        const b = await request(employee);
        if (!active) return;
        if (!b.enabled) draft.current = null;
        setBadge(b);
        if (
          b.enabled &&
          idle &&
          !draft.current &&
          (!b.synced || Date.now() - Date.parse(b.synced) > 120000)
        ) {
          const s = await request(employee, { op: "sync" });
          if (active && s.items)
            setBadge({
              ...b,
              total: s.items.reduce((n, i) => n + i.prepare, 0),
            });
        }
      } catch {
      } finally {
        running = false;
      }
    }
    check();
    const timer = setInterval(check, 60000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [employee, idle, open]);
  useEffect(() => {
    if (!open) return;
    const node = dialog.current;
    const prior = document.querySelector(
      ".ps-guided-scan input:not(:disabled), .ps-scan-card input:not(:disabled)",
    );
    node.showModal();
    node.querySelector("form input")?.focus();
    document.dispatchEvent(new Event("retail-mode"));
    return () => {
      node.close();
      document.dispatchEvent(new Event("retail-mode"));
      prior?.focus({ preventScroll: true });
    };
  }, [open]);
  if (!badge?.enabled) return null;
  const title = t("Retail Stock", "Φυσικό Κατάστημα"),
    back = t("Packing Station", "Συσκευασία Παραγγελιών");
  return (
    <>
      <div className="rs-switch">
        <b>{back}</b>
        <button onClick={() => setOpen(true)}>
          {title} · {badge.total}
        </button>
      </div>
      {open && (
        <dialog
          ref={dialog}
          className="rs-dialog"
          aria-label={title}
          onCancel={(e) => e.preventDefault()}
        >
          <Stock
            draft={draft}
            employee={employee}
            t={t}
            lang={lang}
            title={title}
            back={back}
            close={() => {
              dialog.current.close();
              setOpen(false);
            }}
          />
        </dialog>
      )}
    </>
  );
}
function Stock({ draft, employee, t, lang, title, back, close }) {
  const [data, setData] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const [tab, setTab] = useState("prepare"),
    [group, setGroup] = useState(""),
    [q, setQ] = useState("");
  const [count, setCount] = useState(null),
    [current, setCurrent] = useState(""),
    [codes, setCodes] = useState([]);
  const input = useRef(null),
    lock = useRef(false);
  const items = data?.items || [],
    active = items.filter((i) => i.target > 0);
  const line = items.find((i) => i.id === current);
  const sum = (key) => items.reduce((n, i) => n + i[key], 0);
  const labels = {
    prepare: t("To prepare", "Προς προετοιμασία"),
    ready: t("Ready to transfer", "Έτοιμα για μεταφορά"),
    waiting: t("Waiting for stock", "Αναμονή παραλαβής"),
    shelf: t("Store quantity", "Τεμάχια στο κατάστημα"),
  };
  const errors = {
    login: t("Sign in again", "Συνδεθείτε ξανά"),
    disabled: t("Disabled by admin", "Απενεργοποιήθηκε από τον διαχειριστή"),
    barcode: t("Check barcode", "Ελέγξτε το barcode"),
    large: t("Review large POS sale", "Ελέγξτε τη μεγάλη πώληση POS"),
  };
  async function send(op, extra = {}) {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    try {
      const result = await request(employee, {
        op,
        revision: data?.revision,
        ...extra,
      });
      if (result.error || !result.enabled)
        throw Error(result.error || "disabled");
      setData(result);
      setCount(null);
      setCurrent("");
      setCodes([]);
    } catch (e) {
      setError(
        errors[e.message] ||
          t(
            "Could not confirm. Refresh before retrying.",
            "Δεν έγινε επιβεβαίωση. Κάντε ανανέωση πριν δοκιμάσετε ξανά.",
          ),
      );
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  useEffect(() => {
    const saved = draft.current;
    if (saved) {
      draft.current = null;
      setData(saved.data);
      setCount(saved.count);
      setCurrent(saved.current);
      setCodes(saved.codes);
      setTab(saved.tab);
      setGroup(saved.group);
      setQ(saved.q);
      setError(saved.error);
    } else send("sync");
  }, []);
  useEffect(() => {
    if (line) {
      announceProduct(lang, 1, line);
      return () => stopScanVoice();
    }
  }, [current, lang]);
  useEffect(() => {
    if (!busy) input.current?.focus();
  }, [current, count?.mode, busy]);
  useEffect(() => {
    if (count || current || busy || error || !data) return;
    const timer = setInterval(() => {
      if (!document.hidden) send("sync");
    }, 120000);
    return () => clearInterval(timer);
  }, [count, current, busy, error, data]);
  function start(mode) {
    setError("");
    setQ("");
    setGroup("");
    setCount({
      mode,
      values: Object.fromEntries(
        active.map((i) => [
          i.id,
          mode === "full"
            ? 0
            : data.since
              ? i.shelf
              : Math.min(i.target, Math.max(0, i.available ?? 0)),
        ]),
      ),
    });
  }
  function adjust(id, value) {
    setCount((c) => ({
      ...c,
      values: { ...c.values, [id]: Math.max(0, Math.min(9999, value)) },
    }));
  }
  function scan(e) {
    e.preventDefault();
    const code = input.current.value.trim();
    input.current.value = "";
    const matches = active.filter((i) => i.codes.includes(code));
    if (matches.length !== 1 || (line && matches[0].id !== line.id))
      return setError(t("Wrong or unknown barcode", "Λάθος ή άγνωστο barcode"));
    setError("");
    if (line) setCodes((c) => (c.length < line.prepare ? [...c, code] : c));
    else {
      const id = matches[0].id;
      setCount((c) => ({
        ...c,
        values: { ...c.values, [id]: c.values[id] + 1 },
        last: id,
      }));
    }
  }
  const scanner = (
    <form onSubmit={scan}>
      <input
        ref={input}
        autoComplete="off"
        disabled={busy}
        placeholder={t("Scan barcode", "Σαρώστε το barcode")}
      />
    </form>
  );
  const filtered = (
    count
      ? active
      : items.filter((i) =>
          tab === "shelf" ? i.target || i.shelf : i[tab] > 0,
        )
  ).filter(
    (i) =>
      (!group || group === i.group) &&
      [i.title, i.variantTitle, ...i.codes]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase()),
  );
  const discard = () =>
    !(count || codes.length) ||
    window.confirm(
      t(
        "Discard unconfirmed scans and counts?",
        "Να διαγραφούν οι μη επιβεβαιωμένες σαρώσεις και μετρήσεις;",
      ),
    );
  const unit = (i) => (
    <>
      <img alt="" src={i.image || "/packing-icon?size=192"} />
      <div>
        <strong>
          {i.title} {i.variantTitle}
        </strong>
        <small>
          {labels.shelf} · {i.shelf} / {i.target} &nbsp;{" "}
          {t("Free upstairs", "Διαθέσιμα επάνω")} · {i.free}
        </small>
      </div>
    </>
  );
  return (
    <main className="rs">
      <div className="rs-bar">
        <button
          disabled={busy}
          onClick={() => {
            if (count || current)
              draft.current = {
                data,
                count,
                current,
                codes,
                tab,
                group,
                q,
                error,
              };
            close();
          }}
        >
          ← {back}
        </button>
        <h1>{title}</h1>
        <button
          disabled={busy}
          onClick={() => {
            if (discard()) send("sync");
          }}
        >
          {t("Refresh", "Ανανέωση")}
        </button>
      </div>
      {busy && <p role="status">{t("Updating…", "Ενημέρωση…")}</p>}
      {error && <p role="alert">{error}</p>}
      {data && (
        <fieldset disabled={busy}>
          {!data.since && !count && (
            <section>
              <h2>
                {t("Initial store count", "Αρχική απογραφή καταστήματος")}
              </h2>
              <p>
                {t(
                  "Check every shelf before confirming. Exclude testers.",
                  "Ελέγξτε όλα τα ράφια πριν την επιβεβαίωση. Χωρίς τα tester.",
                )}
              </p>
            </section>
          )}
          {line ? (
            <section className="rs-job">
              {unit(line)}
              <h2>
                {codes.length} / {line.prepare}
              </h2>
              {line.codes.length ? (
                scanner
              ) : (
                <button
                  disabled={codes.length >= line.prepare}
                  onClick={() => setCodes((c) => [...c, null])}
                >
                  {t(
                    "No barcode · Check and add one unit",
                    "Χωρίς barcode · Έλεγχος και προσθήκη ενός τεμαχίου",
                  )}
                </button>
              )}
              <div className="packing-station">
                <ProductPackagingGuide line={line} scannerRef={input} />
              </div>
              <button
                disabled={!codes.length || !!error}
                onClick={() =>
                  send("prepare", {
                    id: line.id,
                    qty: codes.length,
                    codes,
                    manual: !line.codes.length,
                  })
                }
              >
                {t("Confirm packaging", "Επιβεβαίωση συσκευασίας")} ·{" "}
                {codes.length}
              </button>
              <button
                onClick={() => {
                  if (discard()) {
                    setCurrent("");
                    setCodes([]);
                    setError("");
                  }
                }}
              >
                {t("Back / skip", "Πίσω / Παράλειψη")}
              </button>
            </section>
          ) : (
            <>
              {!count && (
                <div className="rs-tools">
                  <button
                    disabled={!active.length}
                    onClick={() => start("quick")}
                  >
                    {t("Quick count", "Γρήγορη απογραφή")}
                  </button>
                  <button
                    disabled={!active.length}
                    onClick={() => start("full")}
                  >
                    {t("Full barcode count", "Απογραφή με barcode")}
                  </button>
                  <small>
                    {t("Updated", "Ενημέρωση")} ·{" "}
                    {new Date(data.synced).toLocaleTimeString()}
                  </small>
                </div>
              )}
              {count && (
                <section>
                  <h2>
                    {t("Stock count", "Απογραφή καταστήματος")} ·{" "}
                    {Object.values(count.values).reduce((a, b) => a + b, 0)}
                  </h2>
                  {count.mode === "full" && scanner}
                  {count.last && (
                    <p>
                      {active.find((i) => i.id === count.last)?.title}{" "}
                      {active.find((i) => i.id === count.last)?.variantTitle} ×{" "}
                      {count.values[count.last]}
                    </p>
                  )}
                  <button
                    disabled={!!error}
                    onClick={() => {
                      if (
                        window.confirm(
                          t(
                            "Replace all shelf counts, including hidden rows? Pause POS sales while counting.",
                            "Αντικατάσταση όλων των μετρήσεων, ακόμη και των κρυφών; Σταματήστε τις πωλήσεις κατά την απογραφή.",
                          ),
                        )
                      )
                        send("count", { counts: count.values });
                    }}
                  >
                    {t("Confirm all counts", "Επιβεβαίωση απογραφής")}
                  </button>
                  <button
                    onClick={() => {
                      if (discard()) {
                        setCount(null);
                        setError("");
                      }
                    }}
                  >
                    {t("Cancel", "Ακύρωση")}
                  </button>
                </section>
              )}
              {data.since && !count && (
                <div className="rs-grid">
                  {Object.entries(labels).map(([key, label]) => (
                    <button
                      key={key}
                      aria-pressed={tab === key}
                      onClick={() => {
                        setTab(key);
                        setQ("");
                        setGroup("");
                      }}
                    >
                      {label}
                      <strong>{sum(key)}</strong>
                    </button>
                  ))}
                </div>
              )}
              {(data.since || count) && (
                <>
                  <div className="rs-tools">
                    <input
                      type="search"
                      placeholder={t("Search", "Αναζήτηση")}
                      value={q}
                      onChange={(e) => setQ(e.target.value)}
                    />
                    <select
                      value={group}
                      onChange={(e) => setGroup(e.target.value)}
                    >
                      <option value="">{t("All", "Όλα")}</option>
                      {Object.keys(data.groups).map((k) => (
                        <option key={k} value={k}>
                          {k === "Other" ? t("Other", "Άλλα") : k}
                        </option>
                      ))}
                    </select>
                    {!count && tab === "ready" && sum("ready") > 0 && (
                      <button
                        onClick={() => {
                          if (
                            window.confirm(
                              t(
                                "Confirm ALL prepared units are on the shelves?",
                                "Τοποθετήθηκαν ΟΛΑ τα έτοιμα τεμάχια στα ράφια;",
                              ),
                            )
                          )
                            send("transferAll");
                        }}
                      >
                        {t("Restock all", "Τοποθέτηση όλων στο κατάστημα")} ·{" "}
                        {sum("ready")}
                      </button>
                    )}
                  </div>
                  {!filtered.length && (
                    <p>{t("No products here", "Δεν υπάρχουν προϊόντα εδώ")}</p>
                  )}
                  {filtered.map((i) => (
                    <article key={i.id} className="rs-row">
                      {unit(i)}
                      {count ? (
                        <div className="rs-inline">
                          <button
                            onClick={() => adjust(i.id, count.values[i.id] - 1)}
                          >
                            −
                          </button>
                          <b>{count.values[i.id]}</b>
                          <button
                            onClick={() => adjust(i.id, count.values[i.id] + 1)}
                          >
                            +
                          </button>
                        </div>
                      ) : (
                        <div className="rs-inline">
                          <b>× {i[tab]}</b>
                          {tab === "prepare" && (
                            <button
                              onClick={() => {
                                setCurrent(i.id);
                                setError("");
                              }}
                            >
                              {t("Prepare", "Προετοιμασία")}
                            </button>
                          )}
                          {tab === "ready" && (
                            <>
                              <button
                                onClick={() =>
                                  send("transfer", { id: i.id, qty: i.ready })
                                }
                              >
                                {t("Restock", "Τοποθέτηση")}
                              </button>
                              <button
                                onClick={() => {
                                  if (
                                    confirm(
                                      t(
                                        "Undo packaging?",
                                        "Αναίρεση συσκευασίας;",
                                      ),
                                    )
                                  )
                                    send("unpack", { id: i.id, qty: 1 });
                                }}
                              >
                                −1
                              </button>
                            </>
                          )}
                          {tab === "shelf" && i.shelf > 0 && (
                            <button
                              onClick={() => {
                                if (
                                  confirm(
                                    t(
                                      "Remove one unit from this shelf for an online order?",
                                      "Αφαίρεση ενός τεμαχίου για ηλεκτρονική παραγγελία;",
                                    ),
                                  )
                                )
                                  send("take", { id: i.id, qty: 1 });
                              }}
                            >
                              {t("Take one", "Αφαίρεση ενός")}
                            </button>
                          )}
                        </div>
                      )}
                    </article>
                  ))}
                </>
              )}
            </>
          )}
        </fieldset>
      )}
    </main>
  );
}
