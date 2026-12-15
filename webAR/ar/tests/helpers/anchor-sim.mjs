import { Euler, Matrix4, Quaternion, Vector3 } from 'three';
import { createOrientationSensor } from '../../src/orientation.js';
import { createPoseAnchor, ANCHOR_STEADINESS } from '../../src/pose-anchor.js';
import { createPoseFilter, POSE_STEADINESS } from '../../src/calibration.js';

// A deterministic simulation of a hand-held phone looking at the print: a true camera path, a phone motion sensor (small noise, slow
// drift, readings in the W3C alpha/beta/gamma form a browser would deliver) and a recogniser (30 answers/s, noise that grows with motion
// blur, wrong answers now and then, nothing at all when the phone is shaken very hard, each answer 80 ms late).

export const DEG = Math.PI / 180;
export const FOCAL = 540;                                   // analysis pixels
export function gaussian(seed) { let s = seed >>> 0; const u = () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); return () => Math.sqrt(-2 * Math.log(u() || 1e-9)) * Math.cos(2 * Math.PI * u()); }
const up = new Vector3(0, 1, 0);

/** True camera at time t (s): position in the park frame and camera -> park rotation. */
export const paths = {
  still: t => look(new Vector3(0, 28, 24), tremor(t, .12, .05)),
  pan: t => { const a = 25 * DEG * Math.sin(2 * Math.PI * t / 4); return look(new Vector3(24 * Math.sin(a), 28, 24 * Math.cos(a)), tremor(t, .1, .05)); },
  slowPan: t => { const a = 12 * DEG * Math.sin(2 * Math.PI * t / 8); return look(new Vector3(24 * Math.sin(a), 28, 24 * Math.cos(a)), tremor(t, .1, .05)); },
  // hard hand shake from 2 s to 4.5 s: about ±12° at 2.5 Hz (up to ~190 deg/s) and ±1.5 cm of movement
  shake: t => {
    const k = t < 2 || t > 4.5 ? 0 : Math.min(1, (t - 2) / .3, (4.5 - t) / .3), w = 2 * Math.PI * 2.5 * t;
    const e = new Euler(12 * DEG * k * Math.sin(w + 1), 12 * DEG * k * Math.sin(w), 4 * DEG * k * Math.sin(w + 2), 'YXZ');
    return look(new Vector3(1.5 * k * Math.sin(w), 28 + 1 * k * Math.sin(w + 1), 24), new Quaternion().setFromEuler(e).multiply(tremor(t, .1, 0)));
  },
  // standing still and turning the phone left and right by up to 12 degrees
  look: t => look(new Vector3(0, 28, 24), new Quaternion().setFromEuler(new Euler(0, 12 * DEG * Math.sin(2 * Math.PI * t / 5), 0, 'YXZ')).multiply(tremor(t, .1, 0))),
  // a walk 30 cm sideways over 3 s (smooth start and stop), keeping the print in view
  walk: t => { const k = Math.min(1, Math.max(0, (t - 1.5) / 3)), x = 30 * k * k * (3 - 2 * k); return look(new Vector3(x, 28, 24), tremor(t, .1, .05)); },
};
function look(eye, extra) {
  const m = new Matrix4().lookAt(eye, new Vector3(), up), q = new Quaternion().setFromRotationMatrix(m);
  return { C: eye, q: q.multiply(extra instanceof Quaternion ? extra : new Quaternion()) };
}
function tremor(t, deg, cm) {      // hand tremor: a few hertz, fractions of a degree
  const e = new Euler(deg * DEG * (Math.sin(37 * t) + .6 * Math.sin(61 * t + 1)) / 1.6, deg * DEG * (Math.sin(43 * t + 2) + .6 * Math.sin(53 * t)) / 1.6, deg * DEG * .5 * Math.sin(29 * t + 4) / 1.6, 'YXZ');
  return new Quaternion().setFromEuler(e);
}
function parkToCamera(C, qpc, out = new Matrix4()) {
  const R = qpc.clone().invert();
  return out.compose(C.clone().applyQuaternion(R).negate(), R, new Vector3(1, 1, 1));
}
const points = [new Vector3(0, 0, 0), new Vector3(12, 8, 12), new Vector3(-12, 8, -12), new Vector3(12, 8, -12)];
/** Pixel position of the model's points when drawn with matrix M. */
function project(M) { return points.map(p => { const v = p.clone().applyMatrix4(M); return [FOCAL * v.x / -v.z, FOCAL * v.y / -v.z]; }); }
function rms(a, b) { let s = 0; a.forEach((p, i) => { s += (p[0] - b[i][0]) ** 2 + (p[1] - b[i][1]) ** 2; }); return Math.sqrt(s / a.length); }

function fakeWindow() {
  const handlers = new Set();
  return { DeviceOrientationEvent: function DeviceOrientationEvent() {}, screen: { orientation: { angle: 0 } }, addEventListener: (t, f) => handlers.add(f), removeEventListener: (t, f) => handlers.delete(f), emit: e => handlers.forEach(f => f(e)) };
}
function deviceAngles(q) {                   // camera -> world quaternion to the alpha/beta/gamma a browser would report
  const e = new Euler().setFromQuaternion(q, 'ZXY');
  return { alpha: ((e.z / DEG) % 360 + 360) % 360, beta: e.x / DEG, gamma: e.y / DEG };
}

/**
 * Runs one scenario for `seconds` and returns the rms pixel error of the drawn model against the truth (as the camera picture shows it,
 * `videoDelay` ms late), for the picture-only pipeline ('old') or the anchored one ('new'), over the window [from, to].
 */
export async function simulate({ path = 'still', pipeline = 'new', seed = 1, seconds = 6, from = 1.5, to = seconds, gyro = {}, image = {}, steadiness = 'steady', videoDelay = 50, anchorOptions = {}, positionOptions = {}, record = false, oracle = {} } = {}) {
  const noise = gaussian(seed), truth = paths[path];
  const G = new Quaternion().setFromEuler(new Euler(.4, 1.1, -.7));                 // park -> sensor world: arbitrary
  const win = fakeWindow(); let clock = 0;
  const sensor = createOrientationSensor({ win, now: () => clock });
  await sensor.request();
  const anchor = createPoseAnchor({ sensor, positionOptions: { ...ANCHOR_STEADINESS[steadiness], ...positionOptions }, options: anchorOptions });
  const filter = createPoseFilter(POSE_STEADINESS[steadiness]);
  const { drift = .25, jitter = .03, flip = false, absent = false } = gyro;
  const { latency = 80, blur = 25, outliers = .02, dropout = 0, hz = 30, noise: noiseScale = 1 } = image;
  const gyroAt = t => {
    const { C, q } = truth(t), qgc = G.clone().multiply(q);                          // camera -> sensor world = (park -> world) (camera -> park)
    const world = new Quaternion().setFromAxisAngle(new Vector3(0, 0, 1), drift * DEG * t);   // slow drift about the vertical
    const r = new Quaternion().setFromAxisAngle(new Vector3(noise(), noise(), noise()).normalize(), jitter * DEG * noise());
    let out = world.multiply(qgc).multiply(r);
    if (flip) out = out.invert();
    return out;
  };
  const rateAt = t => paths[path](t).q.angleTo(paths[path](t - .05).q) / DEG / .05;
  const events = [];                                                                // answers of the recogniser: { arrive, pose }
  const frames = Math.round(seconds * hz);
  for (let k = 0; k < frames; k++) {
    const capture = k / hz + (noise() * .002), arrive = capture + latency / 1000 + noise() * .006;
    const { C, q } = truth(capture), rate = rateAt(capture), m = 1 + rate / blur;
    if (dropout && (capture > image.dropFrom && capture < image.dropTo)) continue;
    if (rate > 160 && Math.abs(noise()) < .7) continue;                              // too blurred: the recogniser loses the print
    let R = q.clone().invert();
    const shift = new Vector3(noise() * .15 * m, noise() * .15 * m, noise() * .33 * m).multiplyScalar(noiseScale);
    R = new Quaternion().setFromAxisAngle(new Vector3(noise(), noise(), noise()).normalize(), noise() * .007 * m * noiseScale).multiply(R);
    let pose = new Matrix4().compose(C.clone().applyQuaternion(R).negate().add(shift), R, new Vector3(1, 1, 1));
    if (Math.abs(noise()) < outliers * 2.5) {                                        // a wrong match: turned by 20-60 degrees
      const wrong = new Quaternion().setFromAxisAngle(new Vector3(noise(), noise(), noise()).normalize(), (20 + 40 * Math.abs(noise() / 3)) * DEG);
      pose = new Matrix4().compose(C.clone().applyQuaternion(wrong.clone().multiply(R)).negate(), wrong.multiply(R), new Vector3(1, 1, 1));
    }
    events.push({ arrive, pose });
  }
  events.sort((a, b) => a.arrive - b.arrive);
  let next = 0, lastFilterAt = 0, lastEvent = -1, sq = 0, n = 0, snap = true, lastGyro = -1, worst = 0, used = 0;
  const trace = [];
  const matrix = new Matrix4();
  for (let i = 0; i / 60 <= seconds; i++) {
    const t = i / 60; clock = t * 1000;
    while (lastGyro < t - 1e-9) {                                                    // the sensor reports at 60 Hz
      lastGyro = Math.round((lastGyro + 1 / 60) * 60) / 60;
      const angles = deviceAngles(gyroAt(lastGyro));
      const saved = clock; clock = lastGyro * 1000;
      if (!absent) win.emit(angles);
      clock = saved;
    }
    let fresh = false, dt = 1 / 60, measuredAt = 0;
    while (next < events.length && events[next].arrive <= t) {
      const e = events[next++]; matrix.copy(e.pose); fresh = true; measuredAt = e.arrive * 1000;
    }
    let shown = null;
    const imageSeen = events.length && next > 0 && t - events[next - 1].arrive < .45;
    if (fresh) {
      const measurementDt = lastEvent < 0 ? 1 / 30 : Math.max(0, measuredAt / 1000 - lastEvent);
      const filtered = filter.update(matrix, measurementDt, snap, true);
      if (pipeline === 'new') anchor.measure(matrix, measuredAt, snap);
      lastEvent = measuredAt / 1000; snap = false;
      shown = filtered;
    } else if (imageSeen) shown = filter.update(matrix, dt, false, false);
    let output = shown;
    if (pipeline === 'new') {
      const fused = anchor.output(clock);
      if (fused && (anchor.settled || !imageSeen)) {
        output = fused; used++;
        if (oracle.C) {                                                              // debugging aid: the camera position known exactly
          const tt = Math.max(0, t - videoDelay / 1000), real = truth(tt), P = new Vector3(), Q = new Quaternion(), S = new Vector3();
          fused.decompose(P, Q, S); output = new Matrix4().compose(real.C.clone().applyQuaternion(Q).negate(), Q, S);
        }
      }
    }
    const visible = pipeline === 'new' ? (imageSeen || anchor.holding(clock)) : imageSeen;
    if (output && t >= from && t <= to && (visible || !record)) {
      const tt = Math.max(0, t - videoDelay / 1000), real = truth(tt);
      const error = rms(project(output), project(parkToCamera(real.C, real.q)));
      sq += error * error; n++; worst = Math.max(worst, error);
      if (record) trace.push({ t, error, visible });
    }
  }
  return { rms: Math.sqrt(sq / Math.max(1, n)), worst, frames: n, used, anchor: anchor.stats, sensor: sensor.state, trace };
}
export const average = async (options, seeds = [1, 2, 3, 4]) => {
  const runs = []; for (const seed of seeds) runs.push(await simulate({ ...options, seed }));
  return { rms: Math.sqrt(runs.reduce((a, r) => a + r.rms ** 2, 0) / runs.length), worst: Math.max(...runs.map(r => r.worst)), runs };
};
