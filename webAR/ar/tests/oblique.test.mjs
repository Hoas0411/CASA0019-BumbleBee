import test from 'node:test';
import assert from 'node:assert/strict';
import { modelViewToWorld, worldToModelView, imageHomography, rigidFromHomography, targetWorldFromCopy, offNormalDegrees, pitchDegrees } from '../src/oblique.js';

const K = [[540, 0, 360], [0, 540, 270], [0, 0, 1]];
const rad = d => d * Math.PI / 180;
/** Rx(pitch) Rz(roll) as rows, with a translation: a 3 x 4 model-view transform in the target's pixel units. */
function pose(pitchDeg, rollDeg, t) {
  const a = rad(pitchDeg), b = rad(rollDeg), ca = Math.cos(a), sa = Math.sin(a), cb = Math.cos(b), sb = Math.sin(b);
  const R = [[cb, -sb, 0], [ca * sb, ca * cb, -sa], [sa * sb, sa * cb, ca]];
  return R.map((row, i) => [...row, t[i]]);
}
const near = (a, b, eps = 1e-6) => assert.ok(Math.abs(a - b) <= eps * Math.max(1, Math.abs(b)), `${a} vs ${b}`);

test('MindAR\'s world matrix and the 3 x 4 model-view transform convert into each other without loss', () => {
  const m = pose(35, 20, [30, -40, 1400]);
  const back = worldToModelView(modelViewToWorld(m, 750), 750);
  m.forEach((row, i) => row.forEach((v, j) => near(back[i][j], v)));
});

test('the rigid pose behind a target-to-image homography is recovered exactly', () => {
  for (const [pitch, roll] of [[0, 0], [30, 10], [55, -25], [68, 40]]) {
    const m = pose(pitch, roll, [25, -15, 1300]);
    const rigid = rigidFromHomography(imageHomography(m, K), K);
    m.forEach((row, i) => row.forEach((v, j) => near(rigid[i][j], v, 1e-6)));
  }
});

test('a copy of the target made by any plane-to-plane warp gives back the target\'s pose (similarity warp: exact)', () => {
  // copy px = s * target px + offset: the copy's own pose has columns of the same unit length but its translation scaled by s (and shifted by the offset)
  const s = 0.6, ox = 33, oy = -12, target = pose(52, -8, [60, 20, 1600]);
  const T = [[s, 0, ox], [0, s, oy], [0, 0, 1]];
  // copy pose: X = R (target px) + t, with target px = (u - o) / s  =>  X = R u / s + (t - R o / s):  scaled by s for the unit columns => R u + s t - R o
  const R = target.map(row => row.slice(0, 3)), t = target.map(row => row[3]);
  const copyT = [0, 1, 2].map(i => s * t[i] - (R[i][0] * ox + R[i][1] * oy));
  const copy = R.map((row, i) => [...row, copyT[i]]);
  const world = modelViewToWorld(copy, 400);
  const got = targetWorldFromCopy(world, { T, height: 400 }, K, { height: 750 });
  const expected = modelViewToWorld(target, 750);
  expected.forEach((v, i) => near(got[i], v, 1e-6));
});

test('viewing angle helpers: looking straight down is 0° off the normal and no pitch; a pitched model shows both', () => {
  const flat = modelViewToWorld(pose(0, 0, [0, 0, 1000]), 750);
  near(offNormalDegrees(flat), 0, 1e-6); near(pitchDegrees(flat), 0, 1e-6);
  const tilted = modelViewToWorld(pose(50, 0, [0, 0, 1000]), 750);
  near(offNormalDegrees(tilted), 50, 1e-6);
  assert.ok(Math.abs(pitchDegrees(tilted)) > 45 && Math.abs(pitchDegrees(tilted)) < 55);
  assert.equal(Math.sign(pitchDegrees(tilted)), -Math.sign(pitchDegrees(modelViewToWorld(pose(-50, 0, [0, 0, 1000]), 750))), 'the sign follows the direction of the pitch');
});

test('a degenerate homography gives no pose instead of NaN', () => {
  assert.equal(rigidFromHomography([[0, 0, 0], [0, 0, 0], [0, 0, 0]], K), null);
});
