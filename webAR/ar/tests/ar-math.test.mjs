import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3 } from 'three';
import { createPoseFilter, createTrackingEnvelope } from '../src/calibration.js';

const close = (actual, expected, tolerance = 1e-8) => assert.ok(Math.abs(actual - expected) < tolerance, `${actual} != ${expected}`);
const pose = (x = 0, angle = 0) => new Matrix4().compose(new Vector3(x, 0, -40), new Quaternion().setFromAxisAngle(new Vector3(0, 1, 0), angle), new Vector3(1, 1, 1));

test('pose filtering converges on a steady pose at any frame rate and keeps a normalized rotation', () => {
  const run = hz => {
    const filter = createPoseFilter(); filter.update(pose(), 0);
    let result;
    for (let i = 0; i < hz * 3; i++) result = filter.update(pose(2, .3), 1 / hz);
    return result;
  };
  const a = run(30), b = run(60);
  for (let i = 0; i < 16; i++) close(a.elements[i], b.elements[i], .05);
  const p = new Vector3(), q = new Quaternion(), s = new Vector3();
  a.decompose(p, q, s); close(q.length(), 1); assert.ok(p.x > 1.9, `settled at ${p.x}`);
});

test('a confirmed large camera move uses the fresh pose, and snapping or reacquisition never tweens from a stale one', () => {
  const filter = createPoseFilter(); filter.update(pose(), 0);
  close(filter.update(pose(20), .033).elements[12], 0);          // first sighting of a far pose is held back…
  close(filter.update(pose(20), .033).elements[12], 20);         // …and believed once the next measurement agrees
  close(filter.update(pose(22), .016, true).elements[12], 22);
  const invalid = pose(); invalid.elements[12] = NaN;
  assert.equal(filter.update(invalid, .016), null);
  close(filter.update(pose(22), .016).elements[12], 22);
  close(filter.update(pose(40), .5).elements[12], 40);           // a long gap is a reacquisition, not a move
});

test('a single wrong match from the recogniser never flashes the model across the table', () => {
  const filter = createPoseFilter(); filter.update(pose(1), 0);
  for (let i = 0; i < 10; i++) filter.update(pose(1), 1 / 30);
  const during = filter.update(pose(30, 1.2), 1 / 30);           // one-frame outlier: far away and turned
  close(during.elements[12], 1, 1e-6);
  const after = filter.update(pose(1), 1 / 30);                  // the next frame is back where it was
  assert.ok(Math.abs(after.elements[12] - 1) < .05, `${after.elements[12]}`);
  // persistent disagreement is a real move and is followed after at most a few frames
  let x = 0; for (let i = 0; i < 4; i++) x = filter.update(pose(25), 1 / 30).elements[12];
  assert.ok(Math.abs(x - 25) < .5, `${x}`);
});

test('tracking loss is immediate while the stale visual fades completely within 250 ms', () => {
  const fade = createTrackingEnvelope();
  assert.equal(fade.step(false, 0).visible, false);
  const found = fade.step(true, 10); assert.equal(found.transition, 'acquired'); assert.equal(found.snapPose, true);
  assert.equal(fade.step(true, 210).alpha, 1);
  const lost = fade.step(false, 220); assert.equal(lost.tracking, false); assert.equal(lost.transition, 'lost'); assert.equal(lost.alpha, 1);
  close(fade.step(false, 345).alpha, .5);
  assert.equal(fade.step(false, 470).visible, false);
  assert.equal(fade.step(false, 471).alpha, 0);
});

test('intro waits for stable acquisition, does not repeat after a loss of a few seconds, and returns after a long one', () => {
  const fade = createTrackingEnvelope();
  fade.step(true, 0);
  assert.equal(fade.step(true, 149).playIntro, false);
  assert.equal(fade.step(true, 150).playIntro, true);
  assert.equal(fade.step(true, 200).playIntro, false);
  fade.step(false, 250); fade.step(true, 350);
  assert.equal(fade.step(true, 550).playIntro, false);
  fade.step(false, 600); fade.step(false, 3600); fade.step(true, 3700);
  assert.equal(fade.step(true, 3900).playIntro, false, 'a few seconds away (tilting the phone) just fades the model back in');
  fade.step(false, 4000); fade.step(false, 10100); fade.step(true, 10200);
  assert.equal(fade.step(true, 10350).playIntro, true, 'after a long absence the build-up plays again');
  fade.reset();
  assert.equal(fade.step(false, 2000).visible, false);
  fade.step(true, 2100); assert.equal(fade.step(true, 2250).playIntro, true);
});
