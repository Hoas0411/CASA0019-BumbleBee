import { Vector3 } from 'three';

// Follows the camera's position (cm) from noisy, late, ~30-per-second measurements.
//
// A constant-velocity Kalman filter: held still, it settles on the average of many measurements (very little noise); when the camera
// really starts to move, the measurements stop agreeing with what the filter expects, it notices within a few measurements and listens to
// them again, and it carries the position along its own speed. The shared 2x2 covariance serves all three axes (their noise is alike).
//
// The `leash` makes the displayed position hold still exactly: it only moves once the estimate has left a small ball (a fraction of a
// pixel) around it, and then trails the estimate by just that distance. A phone at rest therefore shows no shimmer at all, and a phone
// in motion shows the filter's own smooth path.

export const POSITION_TRACKER_DEFAULTS = Object.freeze({
  sigma: 0.25,            // cm: expected noise of one measurement per axis (adapts while the camera is still)
  sigmaMin: 0.08, sigmaMax: 0.8,
  qaRest: 0.01,           // cm^2/s^4: how much the speed is allowed to change by itself while nothing seems to move (variance of the acceleration)
  qaMove: 1500,             // the same while measurements disagree with the filter (the camera is being moved)
  surprise: 2, surpriseFull: 5,   // how unlikely the recent measurements are under "nothing moves" (1 = as expected) where the filter starts / finishes listening harder
  motionListen: 0.7,      // how hard the filter listens (0..1) while the phone is known to be turning
  memory: 0.2,            // s over which the measurements' disagreement with the filter is averaged
  sigmaMemory: 2,         // s over which the noise estimate is averaged
  noiseWindow: 8,         // measurements the noise is read from
  maxAhead: 0.3,          // s: the position is never carried further than this along its speed
  leash: 0.08,            // cm: the displayed position holds still until the estimate is this far from it (more when the recogniser is noisier)
});

/** Variance per axis of points about their least-squares straight line over time. */
function lineScatter(points) {
  const n = points.length;
  let tm = 0; for (const p of points) tm += p.t; tm /= n;
  let stt = 0; for (const p of points) stt += (p.t - tm) ** 2;
  if (stt < 1e-9) return 0;
  let rss = 0;
  for (const axis of ['x', 'y', 'z']) {
    let m = 0; for (const p of points) m += p[axis]; m /= n;
    let slope = 0; for (const p of points) slope += (p[axis] - m) * (p.t - tm); slope /= stt;
    for (const p of points) rss += (p[axis] - m - slope * (p.t - tm)) ** 2;
  }
  return rss / (3 * (n - 2));
}

export function createPositionTracker(options = {}) {
  const o = { ...POSITION_TRACKER_DEFAULTS, ...options };
  const x = new Vector3(), v = new Vector3(), r = new Vector3(), bias = new Vector3(), tmp = new Vector3(), shown = new Vector3(), out = new Vector3();
  let p00 = 0, p01 = 0, p11 = 0, stamp = 0, ready = false, surprise = 1, sigma2 = o.sigma ** 2, shownReady = false, recent = [], learned = 0;
  const clamp = (n, lo, hi) => Math.min(hi, Math.max(lo, n));

  function snap(z, t) {
    x.copy(z); v.set(0, 0, 0); bias.set(0, 0, 0); stamp = t; ready = true; surprise = 1; shownReady = false; recent = [{ t, x: z.x, y: z.y, z: z.z }]; learned = 0;
    p00 = sigma2; p01 = 0; p11 = 100;                       // position known to about one measurement, speed unknown (+-10 cm/s)
  }
  return {
    setOptions(next = {}) { Object.assign(o, next); },
    reset() { ready = false; shownReady = false; surprise = 1; sigma2 = o.sigma ** 2; bias.set(0, 0, 0); recent = []; learned = 0; },
    get ready() { return ready; },
    /** Time (s) of the newest measurement. */
    get time() { return stamp; },
    get speed() { return v.length(); },
    get noise() { return Math.sqrt(sigma2); },
    get surprise() { return surprise; },
    /** Start again from this measurement (the camera jumped, or this is the first one). */
    snap,
    /**
     * Take one measurement `z` (cm) made at time `t` (s). `noiseScale` > 1 says it is worse than usual (motion blur); `motion` (0..1) is
     * outside evidence that the camera is being moved (the phone is turning), so the filter listens to the measurements sooner.
     */
    update(z, t, noiseScale = 1, motion = 0) {
      if (!ready) { snap(z, t); return; }
      const dt = clamp(t - stamp, 0.004, 0.25);
      x.addScaledVector(v, dt);
      r.copy(z).sub(x);
      const noise = sigma2 * noiseScale * noiseScale;
      // How far the recent measurements are from what "nothing moves" predicts, in units of what noise alone would give (about 1 when
      // nothing moves unexpectedly). Two views: this measurement alone (a sudden jump) and a running mean of the disagreement (a camera
      // that drifts by less than the noise per measurement, but always the same way).
      const base = p00 + 2 * dt * p01 + dt * dt * p11 + o.qaRest * dt ** 4 / 4 + noise;
      const k = 1 - Math.exp(-dt / o.memory);
      bias.addScaledVector(tmp.copy(r).sub(bias), k);
      const single = r.lengthSq() / (3 * base), mean = bias.lengthSq() / (3 * base * k / (2 - k));
      surprise = Math.max(mean, single * .5);
      const listen = Math.max(clamp((surprise - o.surprise) / (o.surpriseFull - o.surprise), 0, 1), clamp(motion, 0, 1) * o.motionListen);
      const qa = o.qaRest * (o.qaMove / o.qaRest) ** listen;
      const a00 = p00 + 2 * dt * p01 + dt * dt * p11 + qa * dt ** 4 / 4, a01 = p01 + dt * p11 + qa * dt ** 3 / 2, a11 = p11 + qa * dt * dt;
      const s = a00 + noise, k0 = a00 / s, k1 = a01 / s;
      x.addScaledVector(r, k0); v.addScaledVector(r, k1);
      p00 = (1 - k0) * a00; p01 = (1 - k0) * a01; p11 = a11 - k1 * a01;
      stamp = t;
      // The noise level: the scatter of the last few measurements about a straight line through them (a camera moving at a steady speed
      // leaves none), learned while the phone is not being turned.
      recent.push({ t, x: z.x, y: z.y, z: z.z }); if (recent.length > o.noiseWindow) recent.shift();
      if (motion < 0.05 && noiseScale < 1.2 && recent.length >= 6) {
        const sample = lineScatter(recent);
        const weight = Math.max(1 - Math.exp(-dt / o.sigmaMemory), 1 / (++learned + 1));
        sigma2 = clamp(sigma2 + (sample - sigma2) * weight, o.sigmaMin ** 2, o.sigmaMax ** 2);
      }
    },
    /** Position at time `t` (s): the estimate carried along its speed, held still while it stays within the leash of what was shown. */
    at(t) {
      if (!ready) return null;
      out.copy(x).addScaledVector(v, clamp(t - stamp, 0, o.maxAhead));
      if (!shownReady) { shown.copy(out); shownReady = true; return shown; }
      const d = shown.distanceTo(out), leash = o.leash * Math.max(1, Math.sqrt(sigma2) / o.sigma);
      if (d > leash) shown.lerp(out, (d - leash) / d);
      return shown;
    },
  };
}
