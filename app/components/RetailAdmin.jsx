import { useState } from "react";
import "../styles/retail.css";
function NumberEdit({ value, onSave, disabled, label }) {
  return (
    <form
      className="rs-inline"
      onSubmit={(e) => {
        e.preventDefault();
        onSave(Number(e.currentTarget.elements.amount.value));
      }}
    >
      <input
        aria-label={label}
        type="number"
        min="0"
        max="9999"
        required
        name="amount"
        defaultValue={value}
        key={value}
        disabled={disabled}
      />
      <button disabled={disabled}>Save</button>
    </form>
  );
}
export default function RetailAdmin({ data, busy, error, send }) {
  const [q, set] = useState("");
  const { items, enabled, groups, since, synced, history } = data;
  return (
    <main className="rs">
      <div className="rs-bar">
        <h1>Retail Stock</h1>
        <button
          disabled={busy}
          onClick={() => send({ op: "enable", enabled: !enabled })}
        >
          {enabled ? "Disable" : "Enable Retail Stock"}
        </button>
        {enabled && (
          <button disabled={busy} onClick={() => send({ op: "sync" })}>
            Refresh catalog & POS
          </button>
        )}
      </div>
      <p>
        Shared Shopify inventory · Shelf counts and targets are internal only.
        Testers are excluded. Tablet visibility is controlled separately via the
        gear on each tablet’s PIN screen. Disabling here hides Retail Stock on
        all tablets.
      </p>
      {busy && <p role="status">Updating…</p>}
      {error && (
        <p role="alert">
          Could not save or sync ({error}). Refresh and try again.
        </p>
      )}
      {!enabled ? (
        <p>Off · The tablet continues to open Packing Station as usual.</p>
      ) : (
        <>
          <p>
            {synced
              ? "Last sync · " + new Date(synced).toLocaleString()
              : "Refresh the catalog to load variants."}{" "}
            ·{" "}
            {since
              ? "Last count · " + new Date(since).toLocaleString()
              : "Confirm initial shelf count on the tablet to start."}
          </p>
          <section>
            <h2>Targets per variant</h2>
            <p>
              Set zero to exclude. Variant overrides take priority. Review Other
              and new products before counting.
            </p>
            <div className="rs-grid">
              {Object.entries(groups).map(([id, value]) => (
                <div key={id}>
                  <b>{id}</b>
                  <NumberEdit
                    label={id}
                    disabled={busy}
                    value={value}
                    onSave={(qty) => send({ op: "group", id, qty })}
                  />
                </div>
              ))}
            </div>
          </section>
          <section>
            <input
              placeholder="Find product, size or barcode"
              type="search"
              value={q}
              onChange={(e) => set(e.target.value)}
            />
            <p>
              Free upstairs is estimated from Shopify available stock after
              subtracting shelves and prepared units. Check discrepancies
              manually.
            </p>
            <table>
              <thead>
                <tr>
                  {[
                    "Product",
                    "Shopify",
                    "Free upstairs",
                    "Ready",
                    "Prepare",
                    "Waiting",
                    "Target",
                    "Shelf",
                  ].map((t) => (
                    <th key={t}>{t}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items
                  .filter((i) =>
                    [i.title, i.variantTitle, i.group, ...i.codes]
                      .join(" ")
                      .toLowerCase()
                      .includes(q.toLowerCase()),
                  )
                  .map((i) => (
                    <tr key={i.id}>
                      <td>
                        {i.title} {i.variantTitle}
                        <small>
                          {i.group} ·{" "}
                          {i.override === null ? "Group" : "Override"}
                        </small>
                      </td>
                      <td>{i.available ?? "—"}</td>
                      <td>{i.free}</td>
                      <td>{i.ready}</td>
                      <td>{i.prepare}</td>
                      <td>{i.waiting}</td>
                      <td>
                        <NumberEdit
                          label={i.title + " target"}
                          disabled={busy}
                          value={i.target}
                          onSave={(qty) =>
                            send({ op: "target", id: i.id, qty })
                          }
                        />
                        {i.override !== null && (
                          <button
                            disabled={busy}
                            onClick={() =>
                              send({ op: "target", id: i.id, qty: null })
                            }
                          >
                            Use group
                          </button>
                        )}
                      </td>
                      <td>
                        <NumberEdit
                          label={i.title + " shelf"}
                          disabled={busy || !since}
                          value={i.shelf}
                          onSave={(qty) =>
                            send({ op: "correct", id: i.id, qty })
                          }
                        />
                      </td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </section>
        </>
      )}
      <section>
        <h2>Latest activity</h2>
        {history.map((e) => (
          <details key={e.id}>
            <summary>
              {new Date(e.createdAt).toLocaleString()} · {e.actor} · {e.action}
              {e.details.manual ? " (manual · no barcode)" : ""} ·{" "}
              {e.details.title} {e.details.qty}
            </summary>
            {(e.details.changes || e.details.moved || [e.details]).map(
              (v, n) => (
                <p key={n}>
                  {v.order} {v.title} ·{" "}
                  {v.from != null ? v.from + " → " + v.to : v.qty}{" "}
                  {v.upstairs != null ? " · From upstairs " + v.upstairs : ""}
                </p>
              ),
            )}
          </details>
        ))}
      </section>
    </main>
  );
}
