import ScanSequence from "./ScanSequence";
import { retailList, compareRetailNames } from "../services/retail";
import { useState, useEffect, useRef } from "react";
import { useStationLanguage } from "./Language";
import { ProductPackagingGuide } from "./ProductPackagingGuide";
import {
  announceProduct,
  sound,
  stopScanVoice,
} from "../services/station-feedback";
import { useLocation, useNavigate } from "react-router";
import "../styles/store-panel.css";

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
export function useRetailBadge(employee, idle, open) {
  const [badge, setBadge] = useState(null);
  useEffect(() => {
    if (open || !employee) return;
    let active = true,
      running = false;
    async function check() {
      if (document.hidden || running) return;
      running = true;
      try {
        const b = await request(employee);
        if (!active) return;

        setBadge(b);
        if (
          b.enabled &&
          idle &&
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
  return badge;
}
function Target({ label, value, save, reset, t }) {
  const [n, set] = useState(String(value));
  useEffect(() => set(String(value)), [value]);
  return (
    <div className="store-controls">
      <label>
        {label}{" "}
        <input
          aria-label={label}
          type="number"
          min="0"
          max="9999"
          step="1"
          value={n}
          onChange={(e) => set(e.target.value)}
        />
      </label>
      <button
        disabled={!/^\d{1,4}$/.test(n) || Number(n) === value}
        onClick={() => save(Number(n))}
      >
        {t("Save", "Αποθήκευση")}
      </button>
      {reset && (
        <button className="ps-secondary" onClick={reset}>
          {t("Use group", "Τιμή ομάδας")}
        </button>
      )}
    </div>
  );
}
export default function RetailStock({ employee, manager }) {
  const lang = useStationLanguage(),
    t = (en, el) => (lang === "el" ? el : en);
  const location = useLocation(),
    navigate = useNavigate();
  const [data, setData] = useState(null),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [notice, setNotice] = useState("");
  const [group, setGroup] = useState(""),
    [q, setQ] = useState(""),
    [picked, pick] = useState([]),
    [finished,setFinished] = useState([]),
    [batch, setBatch] = useState([]),
    [codes, setCodes] = useState([]);
  const [count, setCount] = useState(null),
    [last, setLast] = useState(""),
    [review, setReview] = useState(false);
  const input = useRef(null),
    lock = useRef(false),
    panel = useRef(null);
  const labels = {
    prepare: t("Prepare", "Προετοιμασία"),
    ready: t("Ready to transfer", "Για μεταφορά"),
    shelf: t("On shelf", "Στο κατάστημα"),
    waiting: t("Waiting for stock", "Σε αναμονή"),
    discrepancies: t("Stock discrepancies", "Αποκλίσεις αποθέματος"),
    count: t("Stock count", "Απογραφή"),
    ...(manager
      ? { settings: t("Stock targets", "Ρυθμίσεις αποθέματος") }
      : {}),
  };
  const descriptions = {
    prepare: t(
      "Missing units available upstairs now.",
      "Τεμάχια που λείπουν και είναι διαθέσιμα επάνω.",
    ),
    ready: t(
      "Packed upstairs. Confirm transfer once on the shelf.",
      "Συσκευασμένα επάνω. Επιβεβαιώστε μόλις μπουν στο ράφι.",
    ),
    shelf: t(
      "Units currently on store shelves.",
      "Τεμάχια που βρίσκονται στα ράφια του καταστήματος.",
    ),
    waiting: t(
      "Missing units without confirmed stock upstairs.",
      "Τεμάχια που λείπουν χωρίς επιβεβαιωμένο απόθεμα επάνω.",
    ),
    discrepancies: t("Check shelf and ready units against Shopify.", "Έλεγχος ραφιού και έτοιμων τεμαχίων με βάση το Shopify."),
    count: t(
      "Count all units or correct saved quantities.",
      "Πλήρης απογραφή ή διόρθωση ποσοτήτων.",
    ),
    settings: t(
      "Set shelf quantities by group or product.",
      "Ορίστε ποσότητες ανά ομάδα ή προϊόν.",
    ),
  };
  const route = location.hash.slice(1);
  const tab = Object.hasOwn(labels, route)
    ? route
    : route === "batch"
      ? "prepare"
      : "home";
  const items =
      tab === "count" && count?.correction
        ? [...(data?.items || [])].sort(compareRetailNames)
        : data?.items || [],
    active = items.filter((i) => i.target > 0),
    sum = (k) => items.reduce((n, i) => n + i[k], 0);
  const discrepancies = items.filter(i=>i.discrepancy).sort(compareRetailNames);
  const available = items.filter((i) => i.prepare && !i.reservation);
  const mine = items.filter(
    (i) => i.prepare && i.reservation?.owner === employee,
  );
  const others = items.filter(
    (i) => i.prepare && i.reservation && i.reservation.owner !== employee,
  );
  const pieces = (list) => list.reduce((n, i) => n + i.prepare, 0);
  const jobs = batch
    .map(({ id, token }) =>
      mine.find((i) => i.id === id && i.reservation.token === token),
    )
    .filter(Boolean);
  const line = route === "batch" ? jobs[0] : null;
  const counting = tab === "count" && count;
  const storeKey = "retail-count:" + employee;
  const snapshot = JSON.stringify([
    data?.since,
    active.map((i) => [i.id, i.shelf]).sort(),
  ]);
  const storeDraft = (value) => {
    try {
      if (value) sessionStorage.setItem(storeKey, JSON.stringify(value));
      else sessionStorage.removeItem(storeKey);
    } catch {}
  };
  const [draft, setDraft] = useState(null);
  useEffect(() => {
    try {
      setDraft(JSON.parse(sessionStorage.getItem(storeKey)));
    } catch {}
  }, [employee]);
  function updateCount(values, correction = count?.correction || false) {
    const next = values ? { snapshot, values, correction } : null;
    setCount(next);
    setDraft(next);
    storeDraft(next);
  }
  function go(next, replace = false) {
    navigate(
      {
        pathname: location.pathname,
        search: location.search,
        hash: next ? "#" + next : "",
      },
      {
        replace,
        state: { retailParent: next === "batch" ? "prepare" : "" },
        preventScrollReset: true,
      },
    );
  }
  function back() {
    if (
      line &&
      codes.length &&
      !confirm(
        t(
          "Leave without saving these scans?",
          "Έξοδος χωρίς αποθήκευση των σαρώσεων;",
        ),
      )
    )
      return;
    if (review) {
      setReview(false);
      return;
    }
    const parent = route === "batch" ? "prepare" : "";
    if (location.state?.retailParent === parent) navigate(-1);
    else go(parent, true);
  }
  const errors = {
    reserved: t(
      "Assignment changed. Check the updated list before continuing.",
      "Η ανάθεση άλλαξε. Ελέγξτε την ενημερωμένη λίστα πριν συνεχίσετε.",
    ),
    stale: t(
      "Stock changed. Refresh and check quantities.",
      "Το απόθεμα άλλαξε. Κάντε ανανέωση και ελέγξτε τις ποσότητες.",
    ),
    stock: t(
      "Availability changed. Refresh stock.",
      "Άλλαξε η διαθεσιμότητα. Κάντε ανανέωση.",
    ),
    disabled: t("Disabled by admin", "Απενεργοποιήθηκε από τον διαχειριστή"),
    login: t("Sign in again", "Συνδεθείτε ξανά"),
    barcode: t("Check barcode", "Ελέγξτε το barcode"),
    large: t("Review large POS sale", "Ελέγξτε τη μεγάλη πώληση POS"),
  };
  async function send(op, extra = {}) {
    if (lock.current) return false;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const result = await request(employee, {
        op,
        revision: data?.revision,
        ...extra,
      });
      if (!result.enabled || result.error)
        throw Error(result.error || "disabled");
      setData(result);
      setCodes([]);
      pick((ids) =>
        ids.filter((id) => result.items.some((i) => i.id === id && i.prepare)),
      );
      if (["group", "target"].includes(op))
        setNotice(t("Target saved", "Ο στόχος αποθηκεύτηκε"));
      if (op === "count") {
        updateCount(null);
        setReview(false);
        setNotice(t("Stock count saved", "Η απογραφή αποθηκεύτηκε"));
        backToList();
      }
      return result;
    } catch (e) {
      if (["reserved", "stock", "stale"].includes(e.message)) {
        try {
          const latest = await request(employee, { op: "read" });
          if (latest.enabled) {
            setData(latest);
            if (line) {
              setBatch([]);
              setCodes([]);
            }
          }
        } catch {}
      }
      panel.current?.scrollIntoView({ block: "start" });
      setError(
        errors[e.message] ||
          t(
            "Could not confirm. Refresh before retrying.",
            "Δεν έγινε επιβεβαίωση. Κάντε ανανέωση πριν δοκιμάσετε ξανά.",
          ),
      );
      return false;
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }
  function backToList() {
    if (location.state?.retailParent === "") navigate(-1);
    else go("", true);
  }
  useEffect(() => {
    send("sync");
  }, []);
  useEffect(() => {
    if (!data || busy || !["home", "prepare", "ready"].includes(tab)) return;
    let cancelled = false,
      running = false;
    async function check() {
      if (document.hidden || running || lock.current) return;
      running = true;
      try {
        const badge = await request(employee);
        if (
          cancelled ||
          lock.current ||
          !badge.enabled ||
          badge.revision <= data.revision
        )
          return;
        const update = await request(employee, { op: "read" });
        if (
          cancelled ||
          lock.current ||
          !update.enabled ||
          update.revision <= data.revision
        )
          return;
        if (line) {
          const current = update.items.find((i) => i.id === line.id);
          if (
            current?.reservation?.token !== line.reservation.token ||
            current.prepare !== line.prepare
          ) {
            setBatch([]);
            setCodes([]);
            setNotice("");
            setError(errors.reserved);
          }
        }
        setData(update);
        pick((ids) =>
          ids.filter((id) =>
            update.items.some(
              (i) => i.id === id && i.prepare && !i.reservation,
            ),
          ),
        );
      } catch {
      } finally {
        running = false;
      }
    }
    const timer = setInterval(check, 6000);
    document.addEventListener("visibilitychange", check);
    return () => {
      cancelled = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", check);
    };
  }, [data, busy, tab, line?.id, employee]);
  useEffect(() => {
    if (
      !data ||
      busy ||
      error ||
      !["home", "prepare", "shelf", "ready", "waiting", "discrepancies"].includes(tab) ||
      route === "batch" ||
      picked.length
    )
      return;
    const timer = setInterval(() => {
      if (!document.hidden) send("sync");
    }, 120000);
    return () => clearInterval(timer);
  }, [data, busy, error, tab, route, picked.length]);
  useEffect(() => {
    setReview(false);
    setCodes([]);
    if (data) setError("");

    if (route !== "batch" && tab !== "prepare") {
      setQ("");
      setGroup("");
    }
    panel.current?.scrollIntoView({ block: "start" });
  }, [route]);
  const activeJob = useRef(null);
  useEffect(() => {
    activeJob.current = line?.id;
    return () => {
      activeJob.current = null;
    };
  }, [line?.id]);
  const justSaved = useRef(false);
  useEffect(() => {
    const saved = justSaved.current;
    justSaved.current = false;
    if (line && codes.length < line.prepare) {
      if (saved || codes.length) {
        sound(
          "item",
          lang,
          line.prepare > 1 ? codes.length + 1 : 0,
          undefined,
          line,
        );
      } else {
        announceProduct(lang, 1, line, line.prepare);
      }
      return () => stopScanVoice();
    }
    if (saved && !line) sound("last", lang);
  }, [line?.id, line?.prepare, codes.length, lang]);
  useEffect(() => {
    if (busy || review || !input.current) return;
    const field = input.current;
    const focus = () => field.focus({ preventScroll: true });
    focus();
    // A hardware scanner must also work after using a touch control.
    function refocus(event) {
      if (
        event.target.closest("button, select") &&
        !event.target.closest(".ps-pack-guide")
      )
        focus();
    }
    const root = panel.current;
    root.addEventListener("click", refocus);
    return () => root.removeEventListener("click", refocus);
  }, [line?.id, !!counting, busy, review]);
  const wrongBarcode=t("Wrong barcode · not counted. Scan again or confirm one unit manually.","Λάθος barcode · δεν μετρήθηκε. Σαρώστε ξανά ή επιβεβαιώστε ένα τεμάχιο χειροκίνητα.");
  const changed = count && count.snapshot !== snapshot;
  function adjust(id, value) {
    if (changed || busy) return;
    updateCount({ ...count.values, [id]: Math.min(9999, Math.max(0, value)) });
    setLast(id);
    setError("");
    input.current?.focus({ preventScroll: true });
  }
  function scan(e) {
    e.preventDefault();
    if (busy || lock.current) return;
    const code = input.current.value.trim();
    input.current.value = "";
    const matches = active.filter((i) => i.codes.includes(code));
    if (matches.length !== 1 || (line && matches[0].id !== line.id)) {
      if (line) {
        setNotice("");
        sound("wrong", lang);
      }
      setError(line ? wrongBarcode : t("Wrong or unknown barcode", "Λάθος ή άγνωστο barcode"));
      input.current.focus({preventScroll:true});
      return;
    }
    setError("");
    if (line) acceptUnit(code);
    else if (counting) adjust(matches[0].id, count.values[matches[0].id] + 1);
  }
  const scanner = (
    <form onSubmit={scan} className="store-reader">
      <input
        ref={input}
        inputMode="none"
        autoComplete="off"
        placeholder={t("Scan barcode", "Σάρωση barcode")}
        aria-label={t("Scan barcode", "Σάρωση barcode")}
      />
    </form>
  );
  const name = (i) => [i.title, i.variantTitle].filter(Boolean).join(" · ");
  const unit = (i) => (
    <div className="store-unit">
      <img alt="" src={i.image || "/packing-icon?size=192"} />
      <div>
        <strong>{name(i)}</strong>
        <small>
          {labels.shelf} {i.shelf} / {i.target}
          {["prepare","ready","shelf"].includes(tab)&&<>
            {" · "}{labels.ready} {i.ready}{" · "}{t("Still to prepare","Απομένουν για προετοιμασία")} {i.prepare}
          </>}
          {" · "}{t("Upstairs", "Επάνω")}{" "}
          {i.available == null ? t("Unknown", "Άγνωστο") : i.free}
          {tab === "waiting" && i.prepare > 0 && (
            <>
              {" "}
              · {t("Can prepare now", "Διαθέσιμα για προετοιμασία")} {i.prepare}
            </>
          )}
        </small>
      </div>
    </div>
  );
  const filtered = retailList(
    tab === "prepare" ? available : items,
    tab,
    group,
    q,
  );
  const groups = ["20 ml", "50 ml", "100 ml", "Sample Set", "Body"];
  if (
    group === "Other" ||
    (tab !== "settings" && retailList(items, tab, "Other").length)
  )
    groups.push("Other");
  const selected = available.filter((i) => picked.includes(i.id));
  const all =
    filtered.length > 0 && filtered.every((i) => picked.includes(i.id));
  const groupName = (k) =>
    k === "Body"
      ? "Body Collection"
      : k === "Other"
        ? t("Extra products", "Επιπλέον προϊόντα")
        : k;
  function beginCount(existing) {
    if (
      draft &&
      !confirm(t("Replace draft?", "Αντικατάσταση πρόχειρης απογραφής;"))
    )
      return;
    setLast("");
    updateCount(
      Object.fromEntries(active.map((i) => [i.id, existing ? i.shelf : 0])),
      existing,
    );
  }
  function tokens(list) {
    return Object.fromEntries(list.map((i) => [i.id, i.reservation.token]));
  }
  async function start(ids, resume = false) {
    const result = await send(resume ? "resume" : "reserve", {
      ids,
      tokens: resume ? tokens(mine) : undefined,
    });
    if (!result) return;
    const queue = ids
      .map((id) => ({
        id,
        token: result.items.find((i) => i.id === id)?.reservation?.token,
      }))
      .filter((i) => i.token);
    if (!queue.length) return;
    setFinished([]);
    setBatch(queue);
    pick((old) => old.filter((id) => !ids.includes(id)));
    go("batch");
  }
  async function release(list, skip = false) {
    if (
      !skip &&
      !confirm(
        t(
          "Release these products for other operators?",
          "Αποδέσμευση προϊόντων για άλλους χρήστες;",
        ),
      )
    )
      return;
    const result = await send("release", {
      ids: list.map((i) => i.id),
      tokens: tokens(list),
    });
    if (result && skip) advance();
  }
  function advance(savedQuantity = 0) {
    if(savedQuantity) setFinished(previous=>[...previous,{id:line.id,title:line.title,variantTitle:line.variantTitle,image:line.image,quantity:savedQuantity}]);
    const rest = jobs
      .slice(1)
      .map((i) => ({ id: i.id, token: i.reservation.token }));
    setBatch(rest);
    setCodes([]);
    setError("");
    if (!rest.length) {
      if (location.state?.retailParent === "prepare") navigate(-1);
      else go("prepare", true);
    } else panel.current?.scrollIntoView({ block: "start" });
  }
  function acceptUnit(code) {
    if (!line || busy || lock.current || codes.length >= line.prepare) return;
    const next = [...codes, code];
    setError("");
    setCodes(next);
    if (next.length === line.prepare) return done(next);
    setNotice("");
  }
  function manualUnit() {
    if (
      confirm(
        name(line) +
          "\n" +
          t(
            "I checked the product and size. Confirm one unit without scanning?",
            "Έλεγξα το προϊόν και το μέγεθος. Επιβεβαίωση ενός τεμαχίου χωρίς σάρωση;",
          ),
      )
    ) {
      if (input.current) input.current.value = "";
      acceptUnit(null);
    }
  }
  async function done(units) {
    if (
      units.length < line.prepare &&
      !confirm(
        t(
          "Save these units and leave the rest to prepare?",
          "Να αποθηκευτούν αυτά τα τεμάχια και να μείνουν τα υπόλοιπα για προετοιμασία;",
        ),
      )
    )
      return;
    const ok = await send("prepare", {
      id: line.id,
      token: line.reservation?.token,
      qty: units.length,
      codes: units,
      manual: units.includes(null),
      manualReason: units.includes(null) ? "missing-or-unreadable" : undefined,
    });
    if (ok && activeJob.current === line.id) {
      justSaved.current = true;
      setNotice(
        t("Correct", "Σωστό") +
          " · " +
          name(line) +
          " × " +
          units.length +
          " · " +
          labels.ready,
      );
      pick((ids) => ids.filter((id) => id !== line.id));
      advance(units.length);
    }
  }
  const countTotal = count
    ? Object.values(count.values).reduce((a, b) => a + b, 0)
    : 0;
  const changes = count
    ? active.filter((i) => i.shelf !== count.values[i.id])
    : [];
  const lastItem = active.find((i) => i.id === last);
  const refresh = (
    <button
      className="ps-secondary"
      disabled={busy}
      onClick={() => send("sync")}
    >
      {t("Refresh", "Ανανέωση")}
    </button>
  );
  return (
    <section ref={panel} className="ps-panel store-stock" aria-busy={busy}>
      <div className="store-head">
        {tab !== "home" && (
          <button className="ps-secondary" disabled={busy} onClick={back}>
            ← {t("Back", "Πίσω")}
          </button>
        )}
        <h2>{labels[tab] || t("Store stock", "Απόθεμα καταστήματος")}</h2>
        {busy ? (
          <span role="status">{t("Updating…", "Ενημέρωση…")}</span>
        ) : (
          !line &&
          !counting && (
            <>
              {data?.synced && (
                <small>
                  Shopify POS ·{" "}
                  {new Date(data.synced).toLocaleTimeString("en-GB", {
                    hour: "2-digit",
                    minute: "2-digit",
                    timeZone: "Europe/Athens",
                  })}
                </small>
              )}
              {refresh}
            </>
          )
        )}
      </div>
      {["prepare", "ready", "waiting", "shelf"].includes(tab) && !line && (
        <p>{descriptions[tab]}</p>
      )}
      {error && error!==wrongBarcode && (
        <div role="alert" className="ps-feedback ps-error">
          {error} {(line || counting) && refresh}
        </div>
      )}
      {notice && (
        <p role="status" className="ps-feedback ps-info">
          {notice}
        </p>
      )}
      {data && (
        <fieldset disabled={busy}>
          {tab === "home" ? (
            <>
              {!data.since && (
                <p>
                  {t(
                    "Start with a stock count, excluding testers.",
                    "Ξεκινήστε με απογραφή χωρίς τα tester.",
                  )}
                </p>
              )}
              {discrepancies.length>0 && <div role="alert" className="store-pick-tip">
                <strong>{t("Check stock","Έλεγχος αποθέματος")} · {discrepancies.length}</strong>
                <p>{t("Recorded units exceed Shopify physical stock.","Τα καταγεγραμμένα τεμάχια ξεπερνούν το φυσικό απόθεμα του Shopify.")}</p>
                <button onClick={()=>go("discrepancies")}>{t("Review products","Έλεγχος προϊόντων")}</button>
              </div>}
              <div className="store-menu">
                {Object.entries(labels).map(([key, title]) => (
                  <button
                    key={key}
                    className={
                      key === "prepare" ? "store-primary" : "ps-secondary"
                    }
                    onClick={() => {
                      setNotice("");
                      go(key);
                    }}
                  >
                    <span>
                      {title}
                      <small>{descriptions[key]}</small>
                    </span>
                    <b>
                      {["count", "settings"].includes(key)
                        ? "→"
                        : key === "prepare"
                          ? pieces(available) + pieces(mine)
                          : key === "discrepancies" ? discrepancies.length : sum(key)}
                    </b>
                  </button>
                ))}
              </div>
            </>
          ) : tab === "discrepancies" ? (
            <>
              <p>{t("Compare shelf plus ready units with Shopify on hand, including committed orders. Recount before correcting.",
                "Συγκρίνετε το άθροισμα των τεμαχίων στο ράφι και των έτοιμων με το φυσικό απόθεμα Shopify, μαζί με τα δεσμευμένα. Μετρήστε πριν τη διόρθωση.")}</p>
              {!discrepancies.length && <p role="status">{t("No discrepancies detected.","Δεν εντοπίστηκαν αποκλίσεις.")}</p>}
              {discrepancies.map(i=><article key={i.id} className="store-pick-tip">
                <div className="store-unit">
                  <img alt="" src={i.image || "/packing-icon?size=192"} />
                  <div><strong>{name(i)}</strong>
                    <div>{labels.shelf} · {i.shelf}　{labels.ready} · {i.ready}</div>
                    <strong>{t("Shopify on hand","Φυσικό απόθεμα Shopify")} · {i.onHand}</strong>
                  </div>
                </div>
              </article>)}
              {items.some(i=>i.shelf+i.ready>0 && i.onHand==null) && <p>{t("Items without a confirmed Shopify count were excluded.","Εξαιρέθηκαν προϊόντα χωρίς επιβεβαιωμένο απόθεμα Shopify.")}</p>}
              {discrepancies.length>0 && <>
                <button onClick={()=>go("count",true)}>{labels.count}</button>
                {discrepancies.some(i=>i.ready>0) && <button className="ps-secondary" onClick={()=>go("ready",true)}>{labels.ready}</button>}
              </>}
            </>
          ) : route === "batch" ? (
            line ? (
              <ScanSequence
                language={lang}
                items={[...finished,...jobs.map(item=>({...item,quantity:item.prepare}))]}
                counts={{...Object.fromEntries(finished.map(item=>[item.id,item.quantity])),[line.id]:codes.length}}
                activeId={line.id}>
              <div className="store-job" key={line.id}>
                <small>
                  {t("Remaining products", "Προϊόντα που απομένουν")} ·{" "}
                  {jobs.length}
                </small>
                {unit(line)}
                <h2>
                  {!!codes.length && !error && codes.length < line.prepare && (
                    <span style={{ color: "#126554" }}>
                      {t("Correct", "Σωστό")} ·{" "}
                    </span>
                  )}
                  {codes.length} / {line.prepare} {t("packed", "συσκευασμένα")}
                </h2>
                {codes.length < line.prepare ? (
                  <>
                    {line.codes.length > 0 && scanner}
                    {error===wrongBarcode&&<p role="alert" className="ps-feedback ps-error">{wrongBarcode}</p>}
                    <button className="ps-secondary" onClick={manualUnit}>
                      {t(
                        "Missing or unreadable barcode · Confirm one",
                        "Χωρίς barcode ή μη αναγνώσιμο · Επιβεβαίωση ενός",
                      )}
                    </button>
                  </>
                ) : (
                  <strong role="status">
                    {busy
                      ? t("Saving…", "Αποθήκευση…")
                      : t(
                          "Check stock before continuing",
                          "Ελέγξτε το απόθεμα πριν συνεχίσετε",
                        )}
                  </strong>
                )}
                {codes.length>0&&codes.length<line.prepare&&<>
                  <p role="status">{t("Not saved yet. Continue or save only the units checked.","Δεν αποθηκεύτηκαν ακόμη. Συνεχίστε ή αποθηκεύστε μόνο τα ελεγμένα τεμάχια.")}</p>
                  <button className="store-primary" disabled={!!error&&error!==wrongBarcode} onClick={()=>done(codes)}>
                    {t("Save to ready for transfer","Αποθήκευση στα έτοιμα για μεταφορά")} · {codes.length}
                  </button>
                </>}
                <ProductPackagingGuide
                  key={line.id}
                  line={line}
                  scannerRef={input}
                />
                <div className="store-controls">
                  <button
                    className="ps-secondary"
                    disabled={!codes.length}
                    onClick={() => {
                      setCodes([]);
                      setError("");
                      input.current?.focus();
                    }}
                  >
                    {t("Reset scans", "Επανάληψη σάρωσης")}
                  </button>
                  <button
                    className="ps-secondary"
                    onClick={() => {
                      if (
                        !codes.length ||
                        confirm(
                          t(
                            "Release without saving the checked units? To keep them, cancel and save first.",
                            "Αποδέσμευση χωρίς αποθήκευση; Για να κρατήσετε τα τεμάχια, ακυρώστε και αποθηκεύστε πρώτα.",
                          ),
                        )
                      )
                        release([line], true);
                    }}
                  >
                    {t("Skip & release", "Παράλειψη και αποδέσμευση")} →
                  </button>
                </div>
              </div>
            </ScanSequence>
            ) : (
              <button onClick={back}>
                {t("Return to list", "Πίσω στη λίστα")}
              </button>
            )
          ) : tab === "count" && (!count || changed) ? (
            <>
              <p>
                {t(
                  "Scan or use + and − in the same count. Exclude testers. Saved quantities stay unchanged until you confirm.",
                  "Σαρώστε ή χρησιμοποιήστε + και − στην ίδια απογραφή. Εξαιρέστε τα tester. Οι ποσότητες αλλάζουν μόνο μετά την επιβεβαίωση.",
                )}
              </p>
              {draft && draft.snapshot !== snapshot && (
                <p role="alert">
                  {t(
                    "Stock changed since your draft. Start again.",
                    "Το απόθεμα άλλαξε μετά την πρόχειρη απογραφή. Ξεκινήστε ξανά.",
                  )}
                </p>
              )}
              {draft?.snapshot === snapshot && (
                <button onClick={() => setCount(draft)}>
                  {t("Resume draft", "Συνέχεια απογραφής")}
                </button>
              )}
              <button
                className="store-primary"
                disabled={!active.length}
                onClick={() => beginCount(false)}
              >
                {t("Full stock count", "Πλήρης απογραφή")}
              </button>
              <p>
                {t(
                  "Only the draft starts at zero. Count every shelf. After final confirmation, uncounted products will be saved as zero.",
                  "Μόνο το πρόχειρο ξεκινά από το μηδέν. Μετρήστε όλα τα ράφια. Με την τελική επιβεβαίωση, όσα προϊόντα δεν μετρήθηκαν θα μηδενιστούν.",
                )}
              </p>
              {data.since && (
                <>
                  <button
                    className="ps-secondary"
                    disabled={!active.length}
                    onClick={() => beginCount(true)}
                  >
                    {t(
                      "Correct saved quantities",
                      "Διόρθωση αποθηκευμένων ποσοτήτων",
                    )}
                  </button>
                  <p>
                    {t(
                      "Start with saved quantities. Each scan adds one. Use − to remove a unit. Untouched quantities stay the same.",
                      "Ξεκινήστε με τις αποθηκευμένες ποσότητες. Κάθε σάρωση προσθέτει ένα τεμάχιο. Με το − αφαιρείτε ένα. Οι υπόλοιπες ποσότητες παραμένουν ίδιες.",
                    )}
                  </p>
                </>
              )}
            </>
          ) : (
            <>
              {tab === "settings" && (
                <>
                  <h3>{t("Shelf targets by group", "Στόχοι ανά ομάδα")}</h3>
                  <p>
                    {t(
                      "Zero excludes a product. Individual targets override the group. Shopify inventory is unchanged.",
                      "Το μηδέν εξαιρεί το προϊόν. Ο ατομικός στόχος υπερισχύει της ομάδας. Το απόθεμα Shopify δεν αλλάζει.",
                    )}
                  </p>
                  <div className="store-groups">
                    {Object.entries(data.groups)
                      .filter(([id, value]) => id !== "Other" || value > 0)
                      .map(([id, value]) => (
                        <Target
                          key={id}
                          label={groupName(id)}
                          value={value}
                          t={t}
                          save={(qty) => send("group", { id, qty })}
                        />
                      ))}
                  </div>
                  <h3>{t("Individual products", "Ανά προϊόν")}</h3>
                  {items.some((i) => i.group === "Other") && (
                    <div className="store-extras">
                      <button
                        className="ps-secondary"
                        onClick={() => {
                          setQ("");
                          setGroup(group === "Other" ? "" : "Other");
                        }}
                      >
                        {group === "Other"
                          ? t("Show all", "Εμφάνιση όλων")
                          : t("View extra products", "Επιπλέον προϊόντα")}{" "}
                        · {items.filter((i) => i.group === "Other").length}
                      </button>
                      <small>
                        {t(
                          "Outside the five standard groups. Set a target per product only if needed.",
                          "Εκτός των πέντε βασικών ομάδων. Ορίστε στόχο ανά προϊόν μόνο αν χρειάζεται.",
                        )}
                      </small>
                    </div>
                  )}
                </>
              )}
              {counting && (
                <div className="store-count" data-review={review}>
                  <strong>
                    {count.correction
                      ? t("Correction · units", "Διόρθωση · τεμάχια")
                      : t(
                          "Full count · units",
                          "Πλήρης απογραφή · τεμάχια",
                        )}{" "}
                    · {countTotal}
                  </strong>
                  {!review ? (
                    <>
                      {scanner}
                      {lastItem && (
                        <strong>
                          {name(lastItem)} × {count.values[last]}
                        </strong>
                      )}
                      <div className="store-controls">
                        <button
                          className="ps-secondary"
                          onClick={() => {
                            if (
                              confirm(
                                t(
                                  "Discard draft only?",
                                  "Διαγραφή πρόχειρης απογραφής;",
                                ),
                              )
                            ) {
                              updateCount(null);
                              setLast("");
                            }
                          }}
                        >
                          {t("Discard draft", "Διαγραφή πρόχειρου")}
                        </button>
                        <button
                          className="store-primary"
                          onClick={() => {
                            setReview(true);
                            panel.current.scrollIntoView();
                          }}
                        >
                          {t("Review count", "Έλεγχος απογραφής")}
                        </button>
                      </div>
                    </>
                  ) : (
                    <>
                      <p>
                        {changes.length} {t("changes", "αλλαγές")} ·{" "}
                        {changes.filter((i) => !count.values[i.id]).length}{" "}
                        {t("will be set to zero.", "θα μηδενιστούν.")}
                      </p>
                      <button
                        className="store-primary"
                        onClick={() => {
                          if (
                            confirm(
                              count.correction
                                ? t(
                                    "Save the reviewed changes?",
                                    "Αποθήκευση των αλλαγών;",
                                  )
                                : t(
                                    "Replace all shelf quantities? Products not counted will be saved as zero.",
                                    "Αντικατάσταση όλων των ποσοτήτων; Τα προϊόντα που δεν μετρήθηκαν θα μηδενιστούν.",
                                  ),
                            )
                          )
                            send("count", { counts: count.values });
                        }}
                      >
                        {count.correction
                          ? t("Save corrections", "Αποθήκευση διορθώσεων")
                          : t("Confirm full count", "Επιβεβαίωση απογραφής")}
                      </button>
                    </>
                  )}
                </div>
              )}
              {tab === "prepare" && (
                <>
                  <div className="store-ownership">
                    {[
                      [t("Available", "Διαθέσιμα"), available],
                      [t("Assigned to me", "Δικά μου"), mine],
                      [t("With others", "Σε άλλους"), others],
                    ].map(([label, list]) => (
                      <div key={label}>
                        <small>{label}</small>
                        <strong>{pieces(list)}</strong>
                      </div>
                    ))}
                  </div>
                  {!!mine.length && (
                    <div className="store-controls store-pick">
                      <button
                        className="store-primary"
                        onClick={() =>
                          start(
                            mine.map((i) => i.id),
                            true,
                          )
                        }
                      >
                        {t("Resume my products", "Συνέχεια προετοιμασίας")} ·{" "}
                        {pieces(mine)}
                      </button>
                      <button
                        className="ps-secondary"
                        onClick={() => release(mine)}
                      >
                        {t("Release mine", "Αποδέσμευση δικών μου")}
                      </button>
                    </div>
                  )}
                  {manager && !!others.length && (
                    <details>
                      <summary>
                        {t("Manage assignments", "Διαχείριση αναθέσεων")} ·{" "}
                        {pieces(others)}
                      </summary>
                      {[...new Set(others.map((i) => i.reservation.owner))].map(
                        (owner) => {
                          const list = others.filter(
                            (i) => i.reservation.owner === owner,
                          );
                          return (
                            <section key={owner}>
                              <div className="store-controls store-pick">
                                <strong>
                                  {list[0].reservation.name} · {pieces(list)}
                                </strong>
                                <button
                                  className="ps-secondary"
                                  onClick={() => release(list)}
                                >
                                  {t("Release all", "Αποδέσμευση όλων")}
                                </button>
                              </div>
                              {list.map((i) => (
                                <div className="store-row" key={i.id}>
                                  {unit(i)}
                                  <b>× {i.prepare}</b>
                                  <button
                                    className="ps-secondary"
                                    onClick={() => release([i])}
                                  >
                                    {t("Release", "Αποδέσμευση")}
                                  </button>
                                </div>
                              ))}
                            </section>
                          );
                        },
                      )}
                    </details>
                  )}
                </>
              )}
              {!review && (
                <div className="store-filters">
                  <input
                    type="search"
                    placeholder={t("Search products", "Αναζήτηση προϊόντων")}
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                  />
                  <div
                    className="store-tabs"
                    role="group"
                    aria-label={t("Filter by group", "Φίλτρο ομάδας")}
                  >
                    {["", ...groups].map((k) => (
                      <button
                        type="button"
                        className="ps-secondary"
                        key={k}
                        aria-pressed={group === k}
                        onClick={() => setGroup(k)}
                      >
                        {k ? groupName(k) : t("All", "Όλα")}
                      </button>
                    ))}
                  </div>
                </div>
              )}
              {tab === "prepare" && (
                <div className="store-controls store-pick">
                  <button
                    className="ps-secondary"
                    disabled={!filtered.length}
                    onClick={() =>
                      pick(
                        all
                          ? picked.filter(
                              (id) => !filtered.some((i) => i.id === id),
                            )
                          : [
                              ...new Set([
                                ...picked,
                                ...filtered.map((i) => i.id),
                              ]),
                            ],
                      )
                    }
                  >
                    {all
                      ? t("Deselect shown", "Αποεπιλογή ορατών")
                      : t("Select all shown", "Επιλογή όλων στη λίστα")}
                  </button>
                  <button
                    className="store-primary"
                    disabled={!selected.length}
                    onClick={() => start(selected.map((i) => i.id))}
                  >
                    {t("Start preparation", "Έναρξη προετοιμασίας")} ·{" "}
                    {pieces(selected)} →
                  </button>
                </div>
              )}
              {tab === "ready" && sum("ready") > 0 && (
                <button
                  className="store-primary"
                  onClick={() => {
                    if (
                      confirm(
                        t(
                          "All ready units transferred, including hidden rows?",
                          "Μεταφέρθηκαν όλα τα έτοιμα τεμάχια, ακόμη και όσα δεν φαίνονται;",
                        ),
                      )
                    )
                      send("transferAll");
                  }}
                >
                  {t("Restock all", "Τοποθέτηση όλων")} · {sum("ready")}
                </button>
              )}
              {!(review ? changes : filtered).length && (
                <p>
                  {review
                    ? t("No changes", "Καμία αλλαγή")
                    : t(
                        "No products in this list",
                        "Δεν υπάρχουν προϊόντα στη λίστα",
                      )}
                </p>
              )}
              {(review ? changes : filtered).map((i) => (
                <article
                  className="store-row"
                  key={i.id}
                  data-picked={tab === "prepare" && picked.includes(i.id)}
                >
                  {tab === "prepare" ? (
                    <label>
                      <input
                        type="checkbox"
                        checked={picked.includes(i.id)}
                        onChange={(e) =>
                          pick(
                            e.target.checked
                              ? [...picked, i.id]
                              : picked.filter((id) => id !== i.id),
                          )
                        }
                      />
                      {unit(i)}
                    </label>
                  ) : (
                    unit(i)
                  )}
                  <div className="store-controls">
                    {tab === "settings" ? (
                      <Target
                        t={t}
                        label={t("Target", "Στόχος")}
                        value={i.target}
                        save={(qty) => send("target", { id: i.id, qty })}
                        reset={
                          i.override != null
                            ? () => send("target", { id: i.id, qty: null })
                            : null
                        }
                      />
                    ) : counting ? (
                      review ? (
                        <strong>
                          {i.shelf} → {count.values[i.id]}
                        </strong>
                      ) : (
                        <>
                          <button
                            className="ps-secondary"
                            aria-label={"− " + name(i)}
                            disabled={!count.values[i.id]}
                            onClick={() => adjust(i.id, count.values[i.id] - 1)}
                          >
                            −
                          </button>
                          <strong>{count.values[i.id]}</strong>
                          <button
                            aria-label={"+ " + name(i)}
                            onClick={() => adjust(i.id, count.values[i.id] + 1)}
                          >
                            +
                          </button>
                        </>
                      )
                    ) : (
                      <>
                        <strong>× {i[tab]}</strong>
                        {tab === "prepare" && (
                          <button onClick={() => start([i.id])}>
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
                              className="ps-secondary"
                              onClick={() => {
                                if (
                                  confirm(
                                    t(
                                      "Undo packaging of one unit?",
                                      "Αναίρεση συσκευασίας ενός τεμαχίου;",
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
                            className="ps-secondary"
                            onClick={() => {
                              if (
                                confirm(
                                  t(
                                    "Take one unit for an online order?",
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
                      </>
                    )}
                  </div>
                </article>
              ))}
            </>
          )}
        </fieldset>
      )}
    </section>
  );
}
