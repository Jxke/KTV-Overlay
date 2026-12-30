export function scaleBoundsFromCenter(bounds, ratio, offsetX = 0, offsetY = 0) {
  if (!bounds || ![bounds.x, bounds.y, bounds.width, bounds.height, ratio, offsetX, offsetY].every(Number.isFinite) || bounds.width <= 0 || bounds.height <= 0 || ratio <= 0) {
    throw new TypeError('overlay bounds and scale ratio must be finite');
  }
  const width = Math.round(bounds.width * ratio);
  const height = Math.round(bounds.height * ratio);
  return {
    x: Math.round(bounds.x - (width - bounds.width) / 2 + offsetX),
    y: Math.round(bounds.y - (height - bounds.height) / 2 + offsetY),
    width,
    height
  };
}
