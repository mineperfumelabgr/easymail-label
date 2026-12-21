// A choice belongs to the exact shipment shown on the tablet.
export function priorLabel(order, row) {
  if (
    order.displayFulfillmentStatus !== "UNFULFILLED" ||
    !row?.voucher ||
    row.orderId !== order.id ||
    !["ACS", "Geniki"].includes(row.carrier) ||
    (row.carrier === "ACS"
      ? order.acs?.value !== row.voucher
      : !!order.acs?.value) ||
    /pending|creating|submitting|cancelling|cancelled|superseded|failed/i.test(
      row.status,
    )
  )
    return null;
  return {
    id: row.id,
    voucher: row.voucher,
    carrier: row.carrier,
    pieces: row.pieces || 1,
    cod: row.codAmount,
    pickupDate: row.pickupDate,
    status: row.trackingState || row.status,
    canReuse:
      (!row.trackingState || row.trackingState === "LABEL_CREATED") &&
      !row.completedAt &&
      !row.genikiTerminalSynced &&
      !/delivered|return|transit|delivery attempted/i.test(row.status),
  };
}
export function matchesChoice(choice, label) {
  return (
    !!label &&
    choice?.id === label.id &&
    choice.voucher === label.voucher &&
    choice.carrier === label.carrier &&
    (choice.mode === "new" || (choice.mode === "reuse" && label.canReuse))
  );
}

export function packedContents(lines) {
  return JSON.stringify(lines.map(({id,quantity})=>[id,quantity]).sort(([a],[b])=>a.localeCompare(b)));
}

export function acceptsPackedParcel(form,pending,defer) {
  if(form.get("alreadyPacked")!=="yes")return false;
  if(!defer||pending.carrier==="Pickup"||pending.state!=="queued"||
    !["reuse","new"].includes(pending.voucherChoice?.mode)||
    form.get("packedSession")!==pending.id)
    throw new Error("Packing session changed. Reload.");
  return true;
}
