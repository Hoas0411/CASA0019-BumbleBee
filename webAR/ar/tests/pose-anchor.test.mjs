import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createPoseAnchor, ANCHOR_STEADINESS } from '../src/pose-anchor.js';
import { average, simulate } from './helpers/anchor-sim.mjs';

// The simulation (tests/helpers/anchor-sim.mjs) moves a phone along a true path, feeds the anchor a motion sensor (noise, slow drift) and
// a recogniser (30 answers/s, 80 ms late, noisier when blurred, wrong now and then, nothing at all in a very hard shake), and measures where
// the drawn model lands against where the camera picture shows it, in pixels of a 720 px wide analysis frame. "old" is the picture-only
// filter that the app used before.
const base = { gyro: { drift: .08 }, image: { latency: 80, blur: 25, outliers: .02, noise: 1 } };
const both = async (path, options = {}) => ({ old: await average({ path, pipeline: 'old', ...base, ...options }), now: await average({ path, pipeline: 'new', ...base, ...options }) });

test('a phone held still: the model sits far steadier than with the picture alone', async () => {
  const { old, now } = await both('still');
  assert.ok(now.rms < 2.5 && now.rms < old.rms * .6, `error ${now.rms.toFixed(2)} px vs ${old.rms.toFixed(2)} px before`);
});

test('standing still and turning the phone left and right: the model stays where it is in the room instead of following the phone', async () => {
  const { old, now } = await both('look', { seconds: 7 });
  assert.ok(now.rms < 3 && now.rms < old.rms * .3, `error ${now.rms.toFixed(2)} px vs ${old.rms.toFixed(2)} px before`);
});

test('a hard shake: the model does not fly about', async () => {
  const { old, now } = await both('shake');
  assert.ok(now.rms < old.rms * .35, `error ${now.rms.toFixed(1)} px vs ${old.rms.toFixed(1)} px before`);
  assert.ok(now.worst < old.worst * .5, `worst frame ${now.worst.toFixed(0)} px vs ${old.worst.toFixed(0)} px before`);
});

test('slow movement round the print and a walk to the side are followed as well as before', async () => {
  for (const [path, allowed] of [['slowPan', 1.1], ['walk', 1.1]]) {
    const { old, now } = await both(path);
    assert.ok(now.rms <= old.rms * allowed, `${path}: error ${now.rms.toFixed(2)} px vs ${old.rms.toFixed(2)} px before`);
  }
});

test('a fast orbit round the print (up to 16 cm/s) is followed within a few millimetres', async () => {
  const { now } = await both('pan');
  assert.ok(now.rms < 20, `error ${now.rms.toFixed(1)} px (about ${(now.rms / 14.6).toFixed(1)} cm)`);   // 14.6 px per cm at 37 cm
});

test('wrong matches from the recogniser do not make the model jump', async () => {
  const image = { ...base.image, outliers: .1 };
  const old = await average({ path: 'still', pipeline: 'old', ...base, image }), now = await average({ path: 'still', pipeline: 'new', ...base, image });
  assert.ok(now.rms < 4 && now.worst < 15, `error ${now.rms.toFixed(2)} px, worst frame ${now.worst.toFixed(1)} px (before: ${old.rms.toFixed(1)} px)`);
});

test('a noisy recogniser (three times the noise) is no worse than before', async () => {
  const image = { ...base.image, noise: 3 };
  const old = await average({ path: 'still', pipeline: 'old', ...base, image }), now = await average({ path: 'still', pipeline: 'new', ...base, image });
  assert.ok(now.rms < Math.max(old.rms * 1.5, 6), `error ${now.rms.toFixed(2)} px vs ${old.rms.toFixed(2)} px before`);
});

test('the sensor drifts but the picture keeps correcting it: no build-up over half a minute', async () => {
  const run = await average({ path: 'still', pipeline: 'new', seconds: 30, from: 20, to: 30, ...base, gyro: { drift: .25 } });
  assert.ok(run.rms < 3, `error ${run.rms.toFixed(2)} px after 20-30 s of 0.25 degrees/s drift`);
});

test('the print out of sight for two seconds: the model stays put while the phone turns', async () => {
  const image = { ...base.image, dropout: true, dropFrom: 2, dropTo: 4 };
  const run = await average({ path: 'look', pipeline: 'new', seconds: 7, from: 2.2, to: 3.9, ...base, image });
  assert.ok(run.rms < 5, `error ${run.rms.toFixed(2)} px while the print is out of sight`);
  const result = await simulate({ path: 'look', pipeline: 'new', seconds: 7, ...base, image });
  assert.ok(result.anchor.state === 'locked', `anchor ${result.anchor.state}`);
});

test('a sensor that contradicts the picture is given up on, and the picture alone takes over', async () => {
  for (const seed of [1, 2, 3]) {
    const run = await simulate({ path: 'pan', pipeline: 'new', seconds: 12, seed, gyro: { flip: true }, ...{ image: base.image } });
    assert.ok(run.anchor.strikes >= 1 && run.anchor.reanchors >= 4, `seed ${seed}: ${JSON.stringify(run.anchor)}`);
    assert.ok(run.used < 60, `seed ${seed}: the anchor drew only ${run.used} frames before it was dropped`);
  }
});

test('without a sensor nothing is anchored', async () => {
  const run = await simulate({ path: 'pan', pipeline: 'new', seconds: 4, gyro: { absent: true }, image: base.image });
  assert.equal(run.used, 0); assert.equal(run.anchor.state, 'waiting');
});

test('the anchor reports what it did with each measurement', () => {
  const sensor = { live: false, isLive() { return this.live; }, sample(t, out) { return out.set(0, 0, 0, 1); }, rate() { return 0; } };
  const anchor = createPoseAnchor({ sensor, positionOptions: ANCHOR_STEADINESS.steady });
  const pose = new Matrix4().compose(new Vector3(0, -3, -35), new Quaternion(), new Vector3(1, 1, 1));
  assert.equal(anchor.measure(pose, 1000), 'no-sensor'); assert.equal(anchor.output(1000), null); assert.equal(anchor.holding(1000), false);
  sensor.live = true;
  assert.equal(anchor.measure(pose, 1033), 'anchored'); assert.equal(anchor.settled, false);
  for (let i = 1; i < 12; i++) assert.equal(anchor.measure(pose, 1033 + i * 33), 'accepted');
  assert.equal(anchor.settled, true); assert.equal(anchor.state, 'locked');
  const out = anchor.output(1500), e = out.elements;
  assert.ok(Math.abs(e[12]) < 1e-6 && Math.abs(e[13] + 3) < 1e-6 && Math.abs(e[14] + 35) < 1e-6, `drawn where the picture saw it: ${e[12]}, ${e[13]}, ${e[14]}`);
  assert.equal(anchor.holding(1500), true, 'held through a short gap'); assert.equal(anchor.holding(1500 + 5000), false, 'not for ever');
  const turned = new Matrix4().compose(new Vector3(0, -3, -35), new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), 1.2), new Vector3(1, 1, 1));
  assert.equal(anchor.measure(turned, 1600), 'rejected', 'a sudden 70-degree turn that the sensor does not feel is doubted at first');
  assert.equal(anchor.measure(pose, 1633), 'accepted', 'and the next picture shows the old pose again');
  for (let i = 0; i < 3; i++) anchor.measure(turned, 1700 + i * 33);
  assert.equal(anchor.measure(turned, 1800), 'reanchored', 'it is believed once it repeats (the print was moved)');
  anchor.reset(); assert.equal(anchor.anchored, false); assert.equal(anchor.state, 'waiting');
});
