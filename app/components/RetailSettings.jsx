import { useState, useEffect } from "react";
import { useStationLanguage } from "./Language";
export default function RetailSettings({ exit }) {
  const el = useStationLanguage() === "el";
  const [access, set] = useState(null),
    [pin, write] = useState(""),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  useEffect(() => {
    if (!access) return;
    const timer = setTimeout(() => exit(false), 60000);
    const hide = () => {
      if (document.hidden) exit(false);
    };
    document.addEventListener("visibilitychange", hide);
    return () => {
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", hide);
    };
  }, [access]);
  async function send(body) {
    wait(true);
    fail(false);
    try {
      const r = await fetch("/packing-visibility", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      });
      const result = await r.json();
      if (!r.ok || result.error) throw Error();
      if (result.saved) exit(true);
      else set(result);
    } catch {
      set(null);
      fail(true);
    } finally {
      write("");
      wait(false);
    }
  }
  function digit(k) {
    if (k === "clear") return write("");
    if (k === "delete") return write(pin.slice(0, -1));
    const next = pin + k;
    write(next);
    if (next.length === 4) send({ op: "unlock", pin: next });
  }
  return (
    <>
      <h1>{el ? "Ρυθμίσεις" : "Settings"}</h1>
      {access ? (
        <section className="rs-setting">
          <h2>{el ? "Φυσικό Κατάστημα" : "Retail Stock"}</h2>
          <p>
            {el
              ? "Εμφάνιση σε αυτό το tablet για όλους τους χρήστες"
              : "Show on this tablet for all operators"}
          </p>
          <button
            role="switch"
            aria-checked={access.visible}
            disabled={busy}
            onClick={() =>
              send({
                op: "set",
                visible: !access.visible,
                permit: access.permit,
              })
            }
          >
            <span aria-hidden="true" />
            {access.visible
              ? el
                ? "Ενεργό · Απόκρυψη"
                : "Visible · Hide"
              : el
                ? "Κρυφό · Εμφάνιση"
                : "Hidden · Show"}
          </button>
          <p>
            {el
              ? "Η απόκρυψη διατηρεί τις μετρήσεις και τις προετοιμασίες."
              : "Hiding keeps shelf counts and prepared units."}
          </p>
        </section>
      ) : (
        <>
          <p>{el ? "Εισαγάγετε το PIN διαχειριστή" : "Enter manager PIN"}</p>
          <div className="pw-dots">
            {[0, 1, 2, 3].map((i) => (
              <span key={i} className={i < pin.length ? "filled" : ""} />
            ))}
          </div>
          <div className="pw-keypad">
            {[
              "1",
              "2",
              "3",
              "4",
              "5",
              "6",
              "7",
              "8",
              "9",
              "clear",
              "0",
              "delete",
            ].map((k) => (
              <button
                type="button"
                className={k.length > 1 ? "pw-key-secondary" : ""}
                key={k}
                disabled={busy}
                onClick={() => digit(k)}
              >
                {k === "delete"
                  ? "⌫"
                  : k === "clear"
                    ? el
                      ? "Καθαρισμός"
                      : "Clear"
                    : k}
              </button>
            ))}
          </div>
        </>
      )}
      {error && (
        <p role="alert">
          {el
            ? "Ελέγξτε το PIN διαχειριστή και δοκιμάστε ξανά."
            : "Check the manager PIN and try again."}
        </p>
      )}
      <button
        type="button"
        className="rs-back"
        disabled={busy}
        onClick={() => exit(false)}
      >
        ← {el ? "Επιστροφή στο PIN" : "Back to PIN"}
      </button>
    </>
  );
}
