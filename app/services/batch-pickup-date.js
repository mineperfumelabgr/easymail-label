export function batchPickupDate(form, orderId, today) {
  const date = String(form.get("pickup-" + orderId) || form.get("batchPickupDate") || today);
  const parsed = new Date(date + "T12:00:00Z");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== date || date < today)
    throw new Error("Choose today or a future pickup date in the calendar.");
  return date;
}
