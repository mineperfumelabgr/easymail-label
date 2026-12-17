import {useRef,useState} from 'react';
import {isStorePickup} from "../services/order-display";

export function SelectAllOrders() {
  return <input type="checkbox" aria-label="Select all visible" onChange={event => {
    for (const box of event.target.form.querySelectorAll('input[name="selected"]:enabled')) {
      // Pickup orders require their own confirmation, even after Select all.
      if (!event.target.checked || box.dataset.storePickup !== "true") box.checked = event.target.checked;
    }
  }}/>;
}

export function OrderSelection({row, view, sandbox}) {
  const box=useRef(null);
  const [confirm,setConfirm]=useState(false);
  const pickup = view === "orders" && isStorePickup(row);
  const disabled = (view === "orders" && (
    (!row.shippingAddress && !pickup && row.displayFulfillmentStatus !== "FULFILLED") ||
    row.packingAssignedTo || row.cancelledAt || row.displayFulfillmentStatus === "ON_HOLD"
  )) || (view === "tracking" && (row.status === "Cancelled" || (sandbox && row.carrier === "ACS")));
  return <><input ref={box} type="checkbox" name="selected" value={row.id}
    data-fulfilled={row.displayFulfillmentStatus === "FULFILLED"}
    data-store-pickup={pickup}
    aria-label={"Select " + (row.name || row.orderName) + (pickup ? " · Store pickup (confirmation required)" : "")}
    title={pickup ? "Store pickup — select individually to confirm" : undefined}
    disabled={Boolean(disabled)}
    onChange={event => {
      if(pickup&&event.target.checked){event.target.checked=false;setConfirm(true);}else setConfirm(false);
    }}/>{confirm&&<span className="confirm-action-panel" role="group" aria-label="Confirm store pickup"><span>{row.name||row.orderName} is Store pickup. Ship by courier anyway?</span><button type="button" onClick={()=>{if(box.current&&!box.current.disabled)box.current.checked=true;setConfirm(false);}}>Confirm courier shipment</button><button type="button" onClick={()=>setConfirm(false)}>Cancel</button></span>}</>;
}

export function StorePickupNotice() {
  return <div className="store-pickup-notice">
    <strong className="store-pickup-badge">Store pickup</strong>
    <small>Select individually to confirm. Excluded from Select all.</small>
  </div>;
}
