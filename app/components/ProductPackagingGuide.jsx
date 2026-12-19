import {useId,useState} from "react";
import {useTranslation} from "./Language";
import {packagingGuideKey,packingGuides} from "../services/packing-guide";
export function ProductPackagingGuide({line,scannerRef}){
  const tr=useTranslation();
  const [open,setOpen]=useState(false);
  const panelId=useId();
  const key=packagingGuideKey(line);
  if(!key)return null;
  const guide=packingGuides[key];
  function toggle(){
    setOpen(v=>!v);
    // Do not programmatically focus the barcode input on touch devices.
    scannerRef.current?.blur();
  }
  return <section className="ps-pack-guide" aria-label={tr("Product packaging guide")}>
    <button type="button" className="ps-secondary ps-pack-guide-toggle" aria-expanded={open} aria-controls={panelId} onClick={toggle}>
      <span className="ps-pack-guide-info" aria-hidden="true">?</span>
      <span className="ps-pack-guide-caption"><strong>{tr("Packaging guide")}</strong><small>{tr(guide.title)} · {guide.steps.length}{tr(" steps")}</small></span>
      <span className="ps-pack-guide-expand" aria-hidden="true">{open?"−":"+"}</span>
    </button>
    <div id={panelId} hidden={!open}>
      {open&&<ol className="ps-pack-guide-list">
        {guide.steps.map((step,i)=><li className="ps-pack-guide-step" key={step.id}>
          <img src={step.image} width={128} height={160} alt={tr(step.title)} loading="lazy" decoding="async"/>
          <div className="ps-pack-guide-copy"><small>{tr("STEP ")}{i+1}{tr(" OF ")}{guide.steps.length}</small><strong>{tr(step.title)}</strong><p>{tr(step.description)}</p></div>
        </li>)}
      </ol>}
      {open&&<div className="ps-pack-guide-footer"><small>{tr("Illustrations are a reference. Always use the selected fragrance and size.")}</small><button type="button" className="ps-secondary" onClick={toggle}>{tr("Close guide ")}<span aria-hidden="true">×</span></button></div>}
    </div>
  </section>;
}
