export const PRODUCT_PAPER = Object.freeze({ widthMm: 90, heightMm: 210 });
export const MAX_PDF = 12 * 1024 * 1024;
export const MAX_BATCH = 30;
export function productFit(w, h, width, height, margin, dpi) {
  const rotate = w > h ? 90 : 0;
  if (rotate) [w, h] = [h, w];
  if (
    Math.abs((w * 25.4) / 72 - 90) > 10 ||
    Math.abs((h * 25.4) / 72 - 210) > 12
  )
    throw new Error("Expected a 90 × 210 mm label.");
  const scale = Math.min(
    (width - 2 * margin) / w,
    (height - 2 * margin) / h,
    ((dpi === 203 ? 8 : 12) * 25.4) / 72,
  );
  return {
    rotate,
    scale,
    dx: Math.round((width - w * scale) / 2),
    dy: Math.round((height - h * scale) / 2),
  };
}
