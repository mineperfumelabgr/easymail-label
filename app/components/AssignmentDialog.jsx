import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { useStationLanguage, useTranslation } from "./Language";

export default function AssignmentDialog({ result, close, submit }) {
  const ref = useRef(null),
    tr = useTranslation(),
    el = useStationLanguage() === "el";
  const [answers, set] = useState({});
  useEffect(() => {
    const d = ref.current;
    d.showModal();
    return () => d.close();
  }, []);
  const conflicts = result.conflicts || [];
  const title = conflicts.length
    ? el
      ? "Υπάρχει ήδη ετικέτα"
      : "Existing shipping label"
    : el
      ? "Η ανάθεση δεν ολοκληρώθηκε"
      : "Assignment unsuccessful";
  if (typeof document === "undefined") return null;
  return createPortal(
    <dialog
      ref={ref}
      className="ps-assignment-dialog"
      aria-labelledby="assignment-title"
      lang={el ? "el" : "en"}
      onCancel={close}
    >
      <header>
        <h2 id="assignment-title">{title}</h2>
        {!!conflicts.length && (
          <p>
            {el
              ? "Διάλεξε τι θα γίνει για κάθε παραγγελία."
              : "Choose an action for each order."}
          </p>
        )}
      </header>
      <div className="pa-scroll">
        {result.error && <p role="alert">{tr(result.error)}</p>}
        {conflicts.map((c) => {
          const options = [
            ...(c.canReuse
              ? [
                  [
                    "reuse",
                    el ? "Επανεκτύπωση" : "Reprint label",
                    el
                      ? "Χρήση της ίδιας ετικέτας."
                      : "Use the same tracking number.",
                  ],
                ]
              : []),
            [
              "new",
              el ? "Νέα ετικέτα" : "New label",
              el
                ? "Θα εκδοθεί στην εκτύπωση, χωρίς ακύρωση της παλιάς."
                : "Issued at print time. The old label is not cancelled.",
            ],
            [
              "skip",
              el ? "Παράλειψη" : "Skip order",
              el
                ? "Η παραγγελία μένει εκτός ουράς."
                : "Keep this order out of the queue.",
            ],
          ];
          return (
            <section key={c.orderId} aria-label={c.name}>
              <div className="pa-id">
                <strong>{c.name}</strong>
                <span>{c.carrier}</span>
              </div>
              <p>
                {el ? "Προηγούμενη ετικέτα" : "Previous label"} · {c.voucher}
              </p>
              <p>
                {[
                  c.pickupDate,
                  c.pieces +
                    " " +
                    (el
                      ? c.pieces === 1
                        ? "δέμα"
                        : "δέματα"
                      : c.pieces === 1
                        ? "parcel"
                        : "parcels"),
                  c.cod != null ? "COD €" + c.cod : "",
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
              {!c.canReuse && (
                <p className="pa-alert">
                  {/return/i.test(c.status)
                    ? el
                      ? "Επιστροφή στον αποστολέα. "
                      : "Returned to sender. "
                    : ""}
                  {el
                    ? "Η παλιά ετικέτα δεν μπορεί να χρησιμοποιηθεί ξανά."
                    : "The old label cannot be reused."}
                </p>
              )}
              {options.map(([mode, label, hint]) => (
                <label
                  key={mode}
                  className={
                    answers[c.orderId]?.mode === mode ? "pa-picked" : ""
                  }
                >
                  <input
                    type="radio"
                    name={c.orderId}
                    value={mode}
                    checked={answers[c.orderId]?.mode === mode}
                    onChange={() =>
                      set((prev) => ({ ...prev, [c.orderId]: { ...c, mode } }))
                    }
                  />
                  <span>
                    <strong>{label}</strong>
                    <small>{hint}</small>
                  </span>
                </label>
              ))}
            </section>
          );
        })}
      </div>
      <footer>
        <button type="button" onClick={close}>
          {el ? "Πίσω" : "Back"}
        </button>
        {!!conflicts.length && (
          <button
            type="button"
            className="pa-continue"
            disabled={conflicts.some((c) => !answers[c.orderId])}
            onClick={() => submit(answers)}
          >
            {el ? "Συνέχεια" : "Continue"}
          </button>
        )}
      </footer>
    </dialog>,
    document.body,
  );
}
