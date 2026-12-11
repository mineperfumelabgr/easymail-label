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
  const pickup = view === "orders" && isStorePickup(row);
  const disabled = (view === "orders" && (
    (!row.shippingAddress && !pickup && row.displayFulfillmentStatus !== "FULFILLED") ||
    row.packingAssignedTo || row.cancelledAt || row.displayFulfillmentStatus === "ON_HOLD"
  )) || (view === "tracking" && (row.status === "Cancelled" || (sandbox && row.carrier === "ACS")));
  return <input type="checkbox" name="selected" value={row.id}
    data-fulfilled={row.displayFulfillmentStatus === "FULFILLED"}
    data-store-pickup={pickup}
    aria-label={"Select " + (row.name || row.orderName) + (pickup ? " · Store pickup (confirmation required)" : "")}
    title={pickup ? "Store pickup — select individually to confirm" : undefined}
    disabled={Boolean(disabled)}
    onChange={event => {
      if (pickup && event.target.checked && !window.confirm(
        (row.name || row.orderName) + " is Store pickup: the customer will collect this order in store. Select it anyway?"
      )) event.target.checked = false;
    }}/>
}

export function StorePickupNotice() {
  return <div className="store-pickup-notice">
    <strong className="store-pickup-badge">Store pickup</strong>
    <small>Select individually to confirm. Excluded from Select all.</small>
  </div>;
}
