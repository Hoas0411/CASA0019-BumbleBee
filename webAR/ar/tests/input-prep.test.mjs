import test from 'node:test';
import assert from 'node:assert/strict';
import { stretchRed, percentileLevel, installInputPrep } from '../src/input-prep.js';

function rgba(reds, green = 7, blue = 9) {
  const data = new Uint8ClampedArray(reds.length * 4);
  reds.forEach((r, i) => { data[4 * i] = r; data[4 * i + 1] = green; data[4 * i + 2] = blue; data[4 * i + 3] = 255; });
  return data;
}

test('percentileLevel returns the first level whose cumulative share reaches the target', () => {
  const histogram = new Uint32Array(256); histogram[10] = 50; histogram[200] = 50;
  assert.equal(percentileLevel(histogram, 100, 0.02), 10);
  assert.equal(percentileLevel(histogram, 100, 0.5), 10);
  assert.equal(percentileLevel(histogram, 100, 0.51), 200);
  assert.equal(percentileLevel(histogram, 100, 0.98), 200);
});

test('the red channel is stretched to 0..255 and copied to all three colour channels; alpha is untouched', () => {
  const reds = Array.from({ length: 1000 }, (_, i) => 40 + Math.floor(i / 10));        // 40..139, 10 of each
  const data = rgba(reds);
  const { lo, hi } = stretchRed(data);
  assert.equal(lo, 41); assert.equal(hi, 137);
  for (let i = 0; i < reds.length; i++) {
    assert.equal(data[4 * i], data[4 * i + 1]); assert.equal(data[4 * i], data[4 * i + 2]); assert.equal(data[4 * i + 3], 255);
  }
  assert.equal(data[0], 0);                                  // below the low limit
  assert.equal(data[4 * 999], 255);                          // above the high limit
  const mid = reds.indexOf(90);
  assert.equal(data[4 * mid], Math.round((90 - 41) * 255 / 96));
});

test('exposure changes of the same scene give the same output (dark and bright copies)', () => {
  const scene = Array.from({ length: 2000 }, (_, i) => 20 + ((i * 37) % 100));          // 20..119
  const a = rgba(scene), b = rgba(scene.map(v => Math.min(255, v * 2)));
  stretchRed(a); stretchRed(b);
  let worst = 0; for (let i = 0; i < scene.length; i++) worst = Math.max(worst, Math.abs(a[4 * i] - b[4 * i]));
  assert.ok(worst <= 3, `dark and bright versions differ by ${worst} levels`);
});

test('a flat frame does not divide by zero', () => {
  const data = rgba(new Array(64).fill(90));
  const { lo, hi } = stretchRed(data);
  assert.equal(lo, 90); assert.equal(hi, 90);
  assert.ok(data.every(v => Number.isFinite(v)));
});

test('installInputPrep routes frames through a stretched copy', () => {
  const seen = [];
  const controller = { inputLoader: { loadInput(source) { seen.push(source); return 'tensor'; } } };
  const px = rgba(Array.from({ length: 16 }, (_, i) => 100 + i));
  let put = null;
  const context = {
    drawImage() {}, getImageData: () => ({ data: px }), putImageData: image => { put = image; },
  };
  const canvas = { width: 0, height: 0, getContext: () => context };
  const documentRef = { createElement: () => canvas };
  assert.equal(installInputPrep(controller, 4, 4, { documentRef }), true);
  assert.equal(controller.inputLoader.loadInput({ video: true }), 'tensor');
  assert.equal(seen[0], canvas);                             // the recogniser reads the prepared canvas
  assert.equal(canvas.width, 4);
  assert.equal(put.data[0], 0); assert.equal(put.data[4 * 15], 255);
  assert.equal(installInputPrep({}, 4, 4, { documentRef }), false);   // a controller without an input loader is left alone
});
