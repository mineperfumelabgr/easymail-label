import { useEffect, useRef, useState } from "react";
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
      : "Shipping label already exists"
    : el
      ? "Η ανάθεση δεν ολοκληρώθηκε"
      : "Assignment unsuccessful";
  return (
    <dialog
      ref={ref}
      aria-label={title}
      onCancel={close}
      className="ps-assignment-dialog"
    >
      <h2>{title}</h2>
      {result.error && <p role="alert">{tr(result.error)}</p>}
      {conflicts.length > 0 && (
        <p>
          {el
            ? "Η νέα ετικέτα θα εκδοθεί όταν πατήσεις Εκτύπωση. Η προηγούμενη δεν ακυρώνεται."
            : "A new voucher is issued only when you press Print. The previous voucher is not cancelled."}
        </p>
      )}
      {conflicts.map((c) => (
        <fieldset key={c.orderId}>
          <legend>
            {c.name} · {c.carrier} · {c.voucher}
          </legend>
          <small>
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
          </small>
          {!c.canReuse && (
            <p role="status">
              {c.status} ·{" "}
              {el
                ? "Η παλιά ετικέτα δεν μπορεί να χρησιμοποιηθεί ξανά."
                : "The old label cannot be reused."}
            </p>
          )}
          {[
            [
              "reuse",
              el
                ? "Επανεκτύπωση υπάρχουσας ετικέτας"
                : "Reprint existing label",
            ],
            [
              "new",
              el
                ? "Νέα ετικέτα κατά την εκτύπωση"
                : "New voucher at print time",
            ],
            ["skip", el ? "Εξαίρεση από την ουρά" : "Leave out of queue"],
          ].map(([mode, label]) => (
            <label key={mode}>
              <input
                type="radio"
                name={c.orderId}
                disabled={mode === "reuse" && !c.canReuse}
                checked={answers[c.orderId]?.mode === mode}
                onChange={() =>
                  set({ ...answers, [c.orderId]: { ...c, mode } })
                }
              />
              {label}
            </label>
          ))}
        </fieldset>
      ))}
      <footer>
        <button className="ps-secondary" onClick={close}>
          {el ? "Πίσω" : "Back"}
        </button>
        {!!conflicts.length && (
          <button
            className="ps-primary"
            disabled={conflicts.some((c) => !answers[c.orderId])}
            onClick={() => submit(answers)}
          >
            {el ? "Συνέχεια" : "Continue"}
          </button>
        )}
      </footer>
    </dialog>
  );
}
