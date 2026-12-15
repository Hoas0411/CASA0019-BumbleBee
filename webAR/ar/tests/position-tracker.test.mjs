import test from 'node:test';
import assert from 'node:assert/strict';
import { Vector3 } from 'three';
import { createPositionTracker } from '../src/position-tracker.js';
import { gaussian } from './helpers/anchor-sim.mjs';

// A camera followed from 30 measurements a second, each 80 ms late and about 0.25 cm off per axis; drawn 60 times a second, 50 ms behind.
function run(path, { seconds = 8, noise = .25, seed = 1, options = {}, motion = () => 0 } = {}) {
  const tracker = createPositionTracker(options), random = gaussian(seed);
  const frames = [];
  let k = 0;
  for (let i = 0; i <= seconds * 60; i++) {
    const t = i / 60;
    while (k / 30 + .08 <= t) {
      const c = k / 30;
      tracker.update(path(c).add(new Vector3(random(), random(), random()).multiplyScalar(noise)), c, 1, motion(c)); k++;
    }
    if (tracker.ready) frames.push({ t, shown: tracker.at(t - .05).clone(), truth: path(t - .05) });
  }
  return { tracker, frames };
}
const error = (frames, from) => Math.sqrt(frames.filter(f => f.t >= from).reduce((sum, f) => sum + f.shown.distanceToSquared(f.truth), 0) / frames.filter(f => f.t >= from).length);
const pathLength = (frames, from, to) => { const part = frames.filter(f => f.t >= from && f.t <= to); let sum = 0; for (let i = 1; i < part.length; i++) sum += part[i].shown.distanceTo(part[i - 1].shown); return sum; };

test('held still, the displayed position settles close to the truth and barely moves', () => {
  for (const seed of [1, 2, 3]) {
    const { frames } = run(() => new Vector3(3, 28, 24), { seed });
    assert.ok(error(frames, 3) < .12, `seed ${seed}: error ${error(frames, 3).toFixed(3)} cm`);
    // measurement noise alone would make it travel ~0.25 cm x 60 frames x 3 s; the leash keeps the picture still
    assert.ok(pathLength(frames, 3, 6) < .5, `seed ${seed}: it travelled ${pathLength(frames, 3, 6).toFixed(3)} cm in 3 s`);
  }
});

test('a still camera shows no movement at all for long stretches', () => {
  const { frames } = run(() => new Vector3(3, 28, 24), { seconds: 10 });
  const part = frames.filter(f => f.t >= 4); let still = 0;
  for (let i = 1; i < part.length; i++) if (part[i].shown.distanceTo(part[i - 1].shown) === 0) still++;
  assert.ok(still / part.length > .7, `${(still / part.length * 100).toFixed(0)} % of the frames are exactly the frame before`);
});

test('a camera moving at a steady speed is followed without trailing behind it', () => {
  const { frames } = run(t => new Vector3(8 * Math.max(0, t - 1), 28, 24));
  assert.ok(error(frames, 3) < .6, `error ${error(frames, 3).toFixed(3)} cm at 8 cm/s`);
});

test('a camera that starts moving is caught within a moment', () => {
  const smooth = t => { const k = Math.min(1, Math.max(0, (t - 2) / .5)); return new Vector3(5 * k * k * (3 - 2 * k), 28, 24); };
  const { frames } = run(smooth);
  const at = time => frames.find(f => f.t >= time);
  assert.ok(at(3).shown.distanceTo(at(3).truth) < .8, `0.5 s after the move: ${at(3).shown.distanceTo(at(3).truth).toFixed(2)} cm off`);
  assert.ok(error(frames, 4) < .15, `settled ${error(frames, 4).toFixed(3)} cm`);
});

test('a slow drift is noticed through the noise', () => {
  const { frames } = run(t => new Vector3(.6 * t, 28, 24), { seconds: 10 });
  assert.ok(error(frames, 5) < .5, `error ${error(frames, 5).toFixed(3)} cm for 0.6 cm/s`);
});

test('a noisier recogniser is learned and smoothed harder instead of making the model shake', () => {
  const quiet = run(() => new Vector3(3, 28, 24), { noise: .25, seed: 4, seconds: 10 }), loud = run(() => new Vector3(3, 28, 24), { noise: .75, seed: 4, seconds: 10 });
  assert.ok(loud.tracker.noise > quiet.tracker.noise * 1.6, `noise estimate ${loud.tracker.noise.toFixed(2)} vs ${quiet.tracker.noise.toFixed(2)}`);
  assert.ok(pathLength(loud.frames, 5, 8) < 1, `3x the noise: it travelled ${pathLength(loud.frames, 5, 8).toFixed(2)} cm in 3 s`);
  assert.ok(error(loud.frames, 5) < .3, `error ${error(loud.frames, 5).toFixed(3)} cm`);
});

test('snap starts again from a measurement; the position is never carried far past the last measurement', () => {
  const tracker = createPositionTracker();
  assert.equal(tracker.at(0), null);
  tracker.snap(new Vector3(1, 2, 3), 10);
  assert.deepEqual(tracker.at(10).toArray(), [1, 2, 3]);
  for (let i = 1; i <= 20; i++) tracker.update(new Vector3(1 + i * .3, 2, 3), 10 + i / 30);   // 9 cm/s
  const near = tracker.at(10 + 20 / 30 + .1).x, far = tracker.at(10 + 20 / 30 + 5).x;
  assert.ok(far - near < 9 * .35, `carried on for at most about 0.3 s, not 5 s (${(far - near).toFixed(2)} cm)`);
});
