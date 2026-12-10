export const STRETCH_LOW = 0.02, STRETCH_HIGH = 0.98;

/** Smallest level at which the cumulative share of pixels reaches `share` (histogram of `levels`, `count` pixels). */
export function percentileLevel(histogram, count, share) {
  const wanted = share * count;
  let sum = 0;
  for (let level = 0; level < 256; level++) { sum += histogram[level]; if (sum >= wanted) return level; }
  return 255;
}

/** In place: RGBA bytes -> red channel stretched over its 2-98 % range, written to R, G and B. Returns the limits used. */
export function stretchRed(rgba, histogram = new Uint32Array(256), lut = new Uint8ClampedArray(256)) {
  const count = rgba.length >> 2;
  histogram.fill(0);
  for (let i = 0; i < rgba.length; i += 4) histogram[rgba[i]]++;
  const lo = percentileLevel(histogram, count, STRETCH_LOW), hi = percentileLevel(histogram, count, STRETCH_HIGH);
  const scale = 255 / Math.max(hi - lo, 1);
  for (let level = 0; level < 256; level++) lut[level] = Math.round((level - lo) * scale);   // Uint8ClampedArray clamps to 0..255
  for (let i = 0; i < rgba.length; i += 4) { const v = lut[rgba[i]]; rgba[i] = v; rgba[i + 1] = v; rgba[i + 2] = v; }
  return { lo, hi };
}


export function installInputPrep(controller, width, height, { documentRef = document } = {}) {
  const loader = controller.inputLoader;
  if (!loader || typeof loader.loadInput !== 'function') return false;
  const canvas = documentRef.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const histogram = new Uint32Array(256), lut = new Uint8ClampedArray(256);
  const original = loader.loadInput.bind(loader);
  loader.loadInput = source => {
    context.drawImage(source, 0, 0, width, height);
    const image = context.getImageData(0, 0, width, height);
    stretchRed(image.data, histogram, lut);
    context.putImageData(image, 0, 0);
    return original(canvas);
  };
  return true;
}
