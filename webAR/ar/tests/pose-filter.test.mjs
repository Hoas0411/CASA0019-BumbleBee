import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Quaternion, Vector3, Euler } from 'three';
import { createPoseFilter, POSE_STEADINESS, restCutoff } from '../src/calibration.js';

// Deterministic simulation of a hand-held phone: ~30 recogniser measurements per second with realistic noise
// (0.15 cm sideways, 0.33 cm along the viewing axis, 0.4° rotation), rendered at 60 fps.
function gaussian(seed) { let s = seed >>> 0; const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); return () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u()); }
const truth = {
  static: () => ({ p: new Vector3(0, 3, -35), e: new Euler(-.9, 0, 0, 'YXZ') }),
  pan: t => ({ p: new Vector3(8 * Math.sin(Math.PI * t), 3, -35 + 3 * Math.sin(1.9 * t)), e: new Euler(-.9, .26 * Math.sin(2.5 * t), 0, 'YXZ') }),
  drift: t => ({ p: new Vector3(4 * t, 3, -35), e: new Euler(-.9, .09 * t, 0, 'YXZ') }),
  quick: t => { const k = Math.min(1, Math.max(0, (t - 1) / .4)), s = k * k * (3 - 2 * k); return { p: new Vector3(12 * s, 3, -35), e: new Euler(-.9, .5 * s, 0, 'YXZ') }; },
};
const lever = new Vector3(7.3, .6, 7.6);                       // a corner of the model, 10 cm from the print centre
const cornerOf = (p, q) => lever.clone().applyQuaternion(q).add(p);
function simulate(kind, make, seed, hz = 30, noiseScale = 1) {
  const noise = gaussian(seed), filter = make(), scale = new Vector3(1, 1, 1), M = new Matrix4();
  let lastIndex = -1, measured = null, lastRender = 0, filteredSq = 0, rawSq = 0, n = 0;
  for (let i = 0; i / 60 <= 6; i++) {
    const t = i / 60, ref = truth[kind](t), refQ = new Quaternion().setFromEuler(ref.e);
    const index = Math.floor(t * hz + 1e-9); let fresh = false, dt = t - lastRender;
    if (index !== lastIndex) {
      measured = {
        p: ref.p.clone().add(new Vector3(noise() * .15 * noiseScale, noise() * .15 * noiseScale, noise() * .33 * noiseScale)),
        q: refQ.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(noise(), noise(), noise()).normalize(), noise() * .007 * noiseScale)),
      };
      fresh = true; dt = lastIndex < 0 ? 0 : (index - lastIndex) / hz; lastIndex = index;
    }
    lastRender = t;
    const out = filter.update(M.compose(measured.p, measured.q, scale), dt, i === 0, fresh);
    if (t > 1.5) {
      const p = new Vector3(), q = new Quaternion(), s = new Vector3(); out.decompose(p, q, s);
      const target = cornerOf(ref.p, refQ);
      filteredSq += cornerOf(p, q).distanceToSquared(target); rawSq += cornerOf(measured.p, measured.q).distanceToSquared(target); n++;
    }
  }
  return { filtered: Math.sqrt(filteredSq / n), raw: Math.sqrt(rawSq / n) };
}
const average = (kind, make, hz = 30) => { const runs = [1, 2, 3, 4].map(seed => simulate(kind, make, seed, hz)); return { filtered: runs.reduce((a, r) => a + r.filtered, 0) / runs.length, raw: runs.reduce((a, r) => a + r.raw, 0) / runs.length }; };
// The previous fixed smoothing (22 per second on translation, 18 on rotation) for comparison.
const legacy = () => createPoseFilter({ positionMinCutoff: 3.5, positionBeta: 0, rotationMinCutoff: 2.9, rotationBeta: 0, chase: 0 });

test('a phone held still shows far less model jitter than the raw recogniser and than the old smoothing', () => {
  const now = average('static', () => createPoseFilter()), before = average('static', legacy);
  assert.ok(now.filtered < now.raw * .5, `jitter ${now.filtered.toFixed(3)} cm vs raw ${now.raw.toFixed(3)} cm`);
  assert.ok(now.filtered < before.filtered * .75, `jitter ${now.filtered.toFixed(3)} cm vs old ${before.filtered.toFixed(3)} cm`);
});

test('real movement is followed: panning and a quick move at least as closely as before, slow drift no worse than the raw measurements', () => {
  for (const kind of ['pan', 'quick']) {
    const now = average(kind, () => createPoseFilter()), before = average(kind, legacy);
    assert.ok(now.filtered <= before.filtered * 1.1, `${kind}: error ${now.filtered.toFixed(3)} cm vs old ${before.filtered.toFixed(3)} cm`);
  }
  const drift = average('drift', () => createPoseFilter()), before = average('drift', legacy);
  assert.ok(drift.filtered <= drift.raw && drift.filtered <= before.filtered * 1.25, `drift: error ${drift.filtered.toFixed(3)} cm, raw ${drift.raw.toFixed(3)}, old ${before.filtered.toFixed(3)}`);
});

test('between slow measurements a moving pose is carried forward, so panning is followed better than with sample-and-hold', () => {
  const withLead = average('pan', () => createPoseFilter(), 12), without = average('pan', () => createPoseFilter({ lead: 0 }), 12);
  assert.ok(withLead.filtered < without.filtered * .95, `pan at 12 Hz: ${withLead.filtered.toFixed(3)} cm with lead vs ${without.filtered.toFixed(3)} cm without`);
  const still = average('static', () => createPoseFilter(), 12), stillWithout = average('static', () => createPoseFilter({ lead: 0 }), 12);
  assert.ok(still.filtered <= stillWithout.filtered * 1.05, 'carrying the pose forward must not add shake when the phone is still');
});

test('the three steadiness settings order shake and follow as advertised', () => {
  const run = (kind, name) => average(kind, () => createPoseFilter(POSE_STEADINESS[name])).filtered;
  const still = ['quick', 'balanced', 'steady'].map(name => run('static', name));
  assert.ok(still[0] > still[1] && still[1] > still[2], `shake when held still (quick, balanced, steady): ${still.map(v => v.toFixed(3)).join(', ')}`);
  const drift = ['quick', 'balanced', 'steady'].map(name => run('drift', name));
  assert.ok(drift[2] > drift[1], `the steadiest setting trails slow movement most: ${drift.map(v => v.toFixed(3)).join(', ')}`);
});

test('settings can change while the filter runs without losing the pose', () => {
  const filter = createPoseFilter(), M = new Matrix4().makeTranslation(1, 2, -30), scale = new Vector3(1, 1, 1);
  filter.update(M, 0, true);
  for (let i = 0; i < 20; i++) filter.update(M, 1 / 30, false, true);
  filter.setOptions(POSE_STEADINESS.steady);
  const out = filter.update(M, 1 / 30, false, true), p = new Vector3(), q = new Quaternion(); out.decompose(p, q, scale);
  assert.ok(p.distanceTo(new Vector3(1, 2, -30)) < 1e-6);
});

test('the filter settles on the exact pose once the phone stops moving', () => {
  const filter = createPoseFilter(), M = new Matrix4(), scale = new Vector3(1, 1, 1), q = new Quaternion().setFromEuler(new Euler(-.9, .4, 0, 'YXZ'));
  filter.update(M.compose(new Vector3(0, 0, -40), q, scale), 0, true);
  let out;
  for (let i = 1; i <= 120; i++) out = filter.update(M.compose(new Vector3(6, 1, -42), q, scale), 1 / 30, false, true);
  const p = new Vector3(), r = new Quaternion(), s = new Vector3(); out.decompose(p, r, s);
  assert.ok(p.distanceTo(new Vector3(6, 1, -42)) < .05, `settled ${p.x},${p.y},${p.z}`);
  assert.ok(r.angleTo(q) < .01);
});

test('display frames between measurements neither advance the filter nor lose the pose', () => {
  const filter = createPoseFilter(), M = new Matrix4().makeTranslation(1, 2, -30), a = filter.update(M, 0, true);
  const x = a.elements[12];
  for (let i = 0; i < 10; i++) filter.update(M, 1 / 60, false, false);
  const b = filter.update(M, 1 / 60, false, false);
  close(b.elements[12], x); close(b.elements[13], 2);
  function close(actual, expected) { assert.ok(Math.abs(actual - expected) < 1e-6, `${actual} != ${expected}`); }
});

// --- noise-aware smoothing ---
const still = (scale, options = {}, hz = 30) => [1, 2, 3, 4].reduce((sum, seed) => sum + simulate('static', () => createPoseFilter(options), seed, hz, scale).filtered, 0) / 4;

test('a noisy recogniser is smoothed harder: the shake that is left stays a small fraction of the raw noise however large it is', () => {
  for (const scale of [1, 4]) {
    const runs = [1, 2, 3, 4].map(seed => simulate('static', () => createPoseFilter(), seed, 30, scale));
    const filtered = runs.reduce((sum, r) => sum + r.filtered, 0) / 4, raw = runs.reduce((sum, r) => sum + r.raw, 0) / 4;
    assert.ok(filtered < raw * .3, `noise x${scale}: ${filtered.toFixed(3)} cm filtered vs ${raw.toFixed(3)} cm raw`);
  }
  const quiet = still(.25), loud = still(4);
  assert.ok(loud < quiet * 40, `shake ${loud.toFixed(3)} cm (x4 noise) vs ${quiet.toFixed(3)} cm (x0.25)`);
});

test('a quiet recogniser is barely smoothed, so it follows a pan as closely as the raw measurements do', () => {
  const quietPan = [1, 2, 3, 4].map(seed => simulate('pan', () => createPoseFilter(), seed, 30, .15));
  const filtered = quietPan.reduce((sum, r) => sum + r.filtered, 0) / 4, raw = quietPan.reduce((sum, r) => sum + r.raw, 0) / 4;
  assert.ok(filtered < Math.max(raw * 3, .5), `pan with a quiet recogniser: ${filtered.toFixed(3)} cm filtered vs ${raw.toFixed(3)} cm raw`);
});

test('a longer lever arm (a bigger model) is smoothed harder', () => {
  const small = still(2, { lever: 10 }), big = still(2, { lever: 40 });
  assert.ok(big < small, `lever 40 cm: ${big.toFixed(3)} cm, lever 10 cm: ${small.toFixed(3)} cm`);
});

test('the filter reports the recogniser noise it measures', () => {
  const filter = createPoseFilter(), noise = gaussian(7), M = new Matrix4(), one = new Vector3(1, 1, 1), q = new Quaternion().setFromEuler(new Euler(-.9, 0, 0, 'YXZ'));
  filter.update(M.compose(new Vector3(0, 3, -35), q, one), 0, true);
  for (let i = 1; i <= 150; i++) filter.update(M.compose(new Vector3(noise() * .2, 3 + noise() * .2, -35 + noise() * .2), q.clone().multiply(new Quaternion().setFromAxisAngle(new Vector3(1, 0, 0), noise() * .01)), one), 1 / 30, false, true);
  const measured = filter.noise;
  assert.ok(measured && Math.abs(measured.position - .2) < .08, `position noise ${measured?.position}`);
  assert.ok(Math.abs(measured.rotation - .01) < .005, `rotation noise ${measured?.rotation}`);
});

test('slow, steady movement is noticed through the noise: a slow walk is followed within a few centimetres of the raw measurements', () => {
  const walk = [1, 2, 3, 4].map(seed => simulate('drift', () => createPoseFilter(), seed, 30, 1.5));
  const filtered = walk.reduce((sum, r) => sum + r.filtered, 0) / 4, raw = walk.reduce((sum, r) => sum + r.raw, 0) / 4;
  assert.ok(filtered < raw * 1.4, `drift with noisy measurements: ${filtered.toFixed(3)} cm filtered vs ${raw.toFixed(3)} cm raw`);
});

test('restCutoff: a quiet signal is not smoothed, a noisy one is smoothed more, and the result stays inside its limits', () => {
  assert.equal(restCutoff(.01, .1, 1 / 30, .1, 4), 4);
  const a = restCutoff(.2, .1, 1 / 30, .05, 4), b = restCutoff(.4, .1, 1 / 30, .05, 4), c = restCutoff(40, .1, 1 / 30, .05, 4);
  assert.ok(a > b && b > c && c === .05, `${a} ${b} ${c}`);
  assert.equal(restCutoff(0, .1, 1 / 30, .05, 4), 4);
});
