import {useEffect, useRef} from "react";
import "../styles/scan-sequence.css";

export default function ScanSequence({items, activeId, counts, language, perUnit, panelOnly, disabled, children}) {
  const list = useRef(null);
  const el = language === "el";
  if (perUnit) {
    const progress = {};
    const current = activeId;
    items = items.flatMap(item => Array.from({length:item.quantity}, (_, n) => {
      const id = item.id + ":" + n;
      const scanned = counts[item.id] || 0;
      if (current === item.id && scanned === n) activeId = id;
      progress[id] = Number(n < scanned);
      return {...item, id, quantity:1, unitLabel:item.quantity>1?(n+1)+" / "+item.quantity:null};
    }));
    counts = progress;
  }
  const index = items.findIndex(item => item.id === activeId);
  const show = items.length > 1 && index >= 0;
  useEffect(() => {
    const rail = panelOnly?list.current?.closest(".ps-queue"):list.current;
    if (!rail) return;
    const current = rail.querySelector('[aria-current="step"]');
    if (!current) return;
    // Scroll only the list, never the document or the scanner input.
    const top = current.getBoundingClientRect().top - rail.getBoundingClientRect().top;
    if (!panelOnly || top < 0 || top + current.offsetHeight > rail.clientHeight) rail.scrollTop += top;
  }, [activeId,index,show,panelOnly]);
  if (disabled || !show) return children;
  const panel = (
    <aside className="scan-sequence-panel" aria-label={el?"Σειρά προϊόντων":"Product sequence"}>
      <div className="scan-sequence-title">
        <strong>{el?"Προϊόντα":"Products"}</strong>
        <b>{index + 1} / {items.length}</b>
      </div>
      <ol ref={list}>
        {items.map((item, i) => {
          const active = i === index;
          const count = counts[item.id] || 0;
          const done = !active && count >= item.quantity;
          const caption = active ? (el?"Τώρα":"Now") : i === index + 1 ? (el?"Επόμενο":"Next") : "";
          return <li key={item.id} aria-current={active?"step":undefined} className={done?"sequence-done":undefined}>
            <img src={item.image || "/packing-icon?size=192"} alt="" width="46" height="54" loading={i<=index+2?"eager":"lazy"}/>
            <div>
              <div className="sequence-meta"><span>{done?"✓":caption}</span><b>{item.unitLabel || (active||done?count+" / "+item.quantity:"× "+item.quantity)}</b></div>
              <strong>{item.title}</strong>
              {item.variantTitle && item.variantTitle!=="Default Title" && <span>{item.variantTitle}</span>}
            </div>
          </li>;
        })}
      </ol>
    </aside>);
  if(panelOnly)return panel;
  return <div className="scan-sequence">{panel}
    <div className="scan-sequence-work">{children}</div>
  </div>;
}
