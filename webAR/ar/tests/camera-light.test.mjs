import test from 'node:test';
import assert from 'node:assert/strict';
import { estimateCameraLight, createCameraLightSampler } from '../src/camera-light.js';

const rgba = (r, g, b, alpha = 255) => new Uint8ClampedArray(Array.from({ length: 24 * 18 }, () => [r, g, b, alpha]).flat());
const neutral = { brightness: 1, warmth: 0 };
const video = { readyState: 2, videoWidth: 1280, videoHeight: 720 };

function harness() {
  const calls = [], canvases = [];
  let reads = 0, clears = 0, fail = false;
  const context = {
    drawImage() { if (fail) throw new Error('Canvas readback unavailable'); },
    getImageData() { reads++; return { data: rgba(200, 170, 140) }; },
    clearRect() { clears++; },
  };
  const sampler = createCameraLightSampler(light => calls.push(light), () => {
    const canvas = { getContext: () => context }; canvases.push(canvas); return canvas;
  });
  return { sampler, calls, canvases, get reads() { return reads; }, get clears() { return clears; }, fail(value) { fail = value; } };
}

test('camera colour estimate stays conservative and ignores clipped, saturated or transparent frames', () => {
  for (const pixels of [rgba(0, 0, 0), rgba(255, 255, 255), rgba(255, 0, 0), rgba(150, 150, 150, 0)]) {
    assert.deepEqual(estimateCameraLight(pixels), neutral);
  }
  const warm = estimateCameraLight(rgba(200, 170, 140));
  const cool = estimateCameraLight(rgba(140, 170, 200));
  assert.ok(warm.warmth > 0); assert.ok(cool.warmth < 0);
  for (const sample of [warm, cool, estimateCameraLight(rgba(27, 27, 27)), estimateCameraLight(rgba(237, 237, 237))]) {
    assert.ok(sample.brightness >= .86 && sample.brightness <= 1.12);
    assert.ok(sample.warmth >= -.16 && sample.warmth <= .16);
  }
});

test('sampling is limited to 1Hz, clears pixels, and returns to neutral on loss, disable or cleanup', () => {
  const h = harness();
  h.sampler.update(video, 0, true);
  h.sampler.update(video, 500, true);
  assert.equal(h.reads, 1); assert.equal(h.clears, 1);
  assert.ok(h.calls.at(-1).warmth > 0);
  h.sampler.update(video, 1000, true); assert.equal(h.reads, 2);
  h.sampler.update(video, 1100, false); assert.deepEqual(h.calls.at(-1), neutral);
  h.sampler.setEnabled(false); h.sampler.update(video, 5000, true);
  assert.equal(h.reads, 2); assert.equal(h.sampler.getEnabled(), false);
  assert.equal(h.canvases.at(-1).width, 1); assert.equal(h.canvases.at(-1).height, 1);
  h.sampler.setEnabled(true); h.sampler.update(video, 6000, true);
  assert.equal(h.reads, 3); assert.equal(h.sampler.getEnabled(), true);
  h.sampler.reset(); assert.deepEqual(h.calls.at(-1), neutral);
});

test('canvas sampling failure is contained and retries after backoff without stopping AR', () => {
  const h = harness(); h.sampler.update(video, 0, true);
  h.fail(true); assert.doesNotThrow(() => h.sampler.update(video, 1000, true));
  assert.deepEqual(h.calls.at(-1), neutral);
  assert.equal(h.canvases.at(-1).width, 1);
  h.fail(false); h.sampler.update(video, 4000, true); assert.equal(h.reads, 1);
  h.sampler.update(video, 6000, true); assert.equal(h.reads, 2);
  h.sampler.update({ ...video, readyState: 0 }, 7000, true);
  assert.deepEqual(h.calls.at(-1), neutral); assert.equal(h.reads, 2);
});
