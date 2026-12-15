import { Quaternion, Vector3 } from 'three';

// The phone's own motion sensor (gyroscope + accelerometer, fused by the operating system). It does not see the world, but it knows how
// the phone has turned, smoothly and with almost no delay. The image recogniser sees the model, but each answer is a little noisy and late.
// pose-anchor.js combines the two: the sensor carries the fast part (turning the phone), the picture corrects the slow part.

const DEG = Math.PI / 180;
const AXIS_X = new Vector3(1, 0, 0), AXIS_Y = new Vector3(0, 1, 0), AXIS_Z = new Vector3(0, 0, 1);
const step = new Quaternion();

/**
 * Orientation of the camera as a quaternion (camera -> the sensor's world), from the W3C DeviceOrientation angles in degrees.
 * The sensor world is East-North-Up, but only changes of orientation are used, so its heading does not matter.
 * The device turns alpha about Z, then beta about the new X, then gamma about the new Y (R = Rz Rx Ry). The rear camera looks out of
 * the back of the phone, and the camera picture is drawn upright for the screen: that is the device frame turned about Z by minus the
 * screen angle (0 in portrait, 90 when the phone is turned anticlockwise to landscape).
 */
export function deviceQuaternion(alpha, beta, gamma, screenAngle = 0, out = new Quaternion()) {
  out.setFromAxisAngle(AXIS_Z, alpha * DEG);
  out.multiply(step.setFromAxisAngle(AXIS_X, beta * DEG));
  out.multiply(step.setFromAxisAngle(AXIS_Y, gamma * DEG));
  if (screenAngle) out.multiply(step.setFromAxisAngle(AXIS_Z, -screenAngle * DEG));
  return out.normalize();
}

/**
 * Reads the phone's orientation events into a short history that can be sampled at any moment.
 * state: 'idle' (not started) | 'asking' (waiting for the permission answer) | 'listening' (allowed, no reading yet) | 'live' |
 *        'denied' (the user said no, or the browser needs a tap first) | 'unsupported' (no sensor, e.g. a desktop browser).
 */
export function createOrientationSensor({ win, now = () => performance.now(), liveMs = 400, keepMs = 1500 } = {}) {
  const history = [];                       // [{ t, q }] oldest first
  let state = 'idle', listening = false, lastAt = -Infinity, readings = 0;
  const host = () => win ?? globalThis.window ?? globalThis;
  const before = new Quaternion(), after = new Quaternion();

  function onReading(event) {
    // desktop browsers send one empty event; a missing axis means there is no real sensor
    if (event.alpha == null || event.beta == null || event.gamma == null) return;
    const w = host();
    const angle = w.screen?.orientation?.angle ?? w.orientation ?? 0;
    const t = now();
    const q = deviceQuaternion(event.alpha, event.beta, event.gamma, Number(angle) || 0);
    const last = history[history.length - 1];
    if (last && last.q.dot(q) < 0) { q.x = -q.x; q.y = -q.y; q.z = -q.z; q.w = -q.w; }   // same hemisphere as the previous reading, so blending never takes the long way round
    history.push({ t, q });
    while (history.length > 120 || (history.length > 1 && t - history[0].t > keepMs)) history.shift();
    lastAt = t; readings++;
    if (state !== 'denied') state = 'live';
  }
  function listen() {
    if (listening) return;
    host().addEventListener?.('deviceorientation', onReading);
    listening = true;
    if (state !== 'live') state = 'listening';
  }

  /** Quaternion at time `t` (ms, the clock of `now`), blended between the two nearest readings; null while there is no reading. */
  function sample(t, out = new Quaternion()) {
    const n = history.length;
    if (!n) return null;
    if (t >= history[n - 1].t || n === 1) return out.copy(history[n - 1].q);
    if (t <= history[0].t) return out.copy(history[0].q);
    let i = n - 1; while (i > 0 && history[i - 1].t > t) i--;       // history[i - 1].t <= t < history[i].t
    const a = history[i - 1], b = history[i], k = (t - a.t) / Math.max(1e-6, b.t - a.t);
    return out.copy(a.q).slerp(b.q, k);
  }

  return {
    get state() { return state; },
    get readings() { return readings; },
    /**
     * Start reading. On iPhone and iPad this asks the user for "Motion & Orientation" access, which Safari only allows from inside a tap:
     * call it directly from the tap handler (before any await). Resolves with the state.
     */
    async request() {
      const w = host();
      const Event = w.DeviceOrientationEvent ?? globalThis.DeviceOrientationEvent;
      if (!Event || typeof w.addEventListener !== 'function') { state = 'unsupported'; return state; }
      if (typeof Event.requestPermission === 'function') {
        state = 'asking';
        try { state = (await Event.requestPermission()) === 'granted' ? 'listening' : 'denied'; }
        catch { state = 'denied'; }
        if (state === 'listening') listen();
        return state;
      }
      listen();
      return state;
    },
    stop() {
      if (listening) host().removeEventListener?.('deviceorientation', onReading);
      listening = false; history.length = 0; lastAt = -Infinity; readings = 0;
      if (state !== 'denied' && state !== 'unsupported') state = 'idle';
    },
    sample,
    /** True while readings keep arriving. */
    isLive(t = now()) { return history.length >= 3 && t - lastAt < liveMs; },
    /** How fast the phone is turning at time `t`, in degrees per second (measured over about 0.12 s). */
    rate(t = now()) {
      if (history.length < 2) return 0;
      const t1 = Math.min(t, history[history.length - 1].t), t0 = Math.max(history[0].t, t1 - 120);
      if (t1 - t0 < 15) return 0;
      sample(t0, before); sample(t1, after);
      return before.angleTo(after) / DEG / ((t1 - t0) / 1000);
    },
  };
}
