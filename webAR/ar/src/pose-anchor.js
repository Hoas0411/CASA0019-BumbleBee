import { Matrix4, Quaternion, Vector3 } from 'three';
import { createPositionTracker } from './position-tracker.js';

// A world anchor for the model, from the camera picture and the phone's motion sensor together.
//
// The print lies still on the table, so its pose in the sensor's world is a constant. The recogniser measures it (noisy, a little late);
// averaging many measurements gives it almost exactly, and then the model is drawn from that constant and the sensor's reading of how
// the phone is turned *right now*. The model therefore does not shake when the phone is held still (nothing noisy is on the drawing
// path), does not fly when the phone is shaken hard (the sensor sees the turn that the blurred picture cannot), and stays put for a
// few seconds when the print is out of sight.
//
//   park -> camera rotation   R = q_cam^-1 · Q          q_cam: sensor reading (camera -> sensor world), Q: park -> sensor world (the anchor)
//   camera position in the park C = -R^T t / s          from the measured translation t; followed by position-tracker.js
//   drawn model matrix        [ s·R | -s·R·C ]
//
// If the sensor is missing, denied or disagrees with the picture again and again, nothing here is used and the picture alone drives
// the model, exactly as before.

const DEG = Math.PI / 180;

export const ANCHOR_DEFAULTS = Object.freeze({
  imageLatency: 80,          // ms from a camera frame being captured to the recogniser's answer arriving (the answer describes that earlier moment)
  displayDelay: 50,          // ms the camera picture on screen is behind the sensor; the model is drawn with the sensor's reading from that moment
  tau: 1.2,                  // s: how fast the anchor follows the picture (the sensor carries everything faster than this)
  startMeasurements: 10,     // the first measurements after (re)anchoring are averaged with equal weight
  leashDeg: 0.05,            // the drawn anchor holds still until the averaged one is this far from it (degrees)
  gateDeg: 5, gateDegPerDps: 0.05,   // a measurement further from the anchor than gateDeg + gateDegPerDps × turning rate (deg/s) is held back
  agreeDeg: 3,               // held-back measurements within this angle of each other agree
  confirmStill: 4, confirmMoving: 2, stillRate: 10,   // how many agreeing measurements re-anchor (more when the phone is still: then the picture is the one to doubt); deg/s
  moveRate: 5, moveSpan: 25, // deg/s: turning faster than moveRate is taken as the phone being moved, fully by moveRate + moveSpan: the position tracker then follows the picture sooner
  blurRate: 40,              // deg/s: at this turning rate the picture's say in the anchor is halved (motion blur)
  holdMs: 3500,              // keep showing the model this long after the last accepted measurement
  strikeReanchors: 4, strikeWindowMs: 10000,   // this many re-anchors this close together mean the sensor and the picture disagree
  retryAfterMs: 15000, maxStrikes: 2,          // the sensor is ignored for a while after that, for good after the second time
});

/** How the steadiness presets (quick / balanced / steady) shape the position tracker: lower = trusts the picture sooner, higher = holds still harder. */
export const ANCHOR_STEADINESS = Object.freeze({
  quick:    Object.freeze({ qaRest: 0.3,  leash: 0.02 }),
  balanced: Object.freeze({ qaRest: 0.05, leash: 0.05 }),
  steady:   Object.freeze({ qaRest: 0.01, leash: 0.08 }),
});

export function createPoseAnchor({ sensor, options = {}, positionOptions = {} }) {
  const o = { ...ANCHOR_DEFAULTS, ...options };
  const tracker = createPositionTracker(positionOptions);                // the camera's position in the park frame (cm)
  const anchor = new Quaternion(), shownAnchor = new Quaternion();       // park -> sensor world: averaged, and as drawn
  const p = new Vector3(), pRot = new Quaternion(), pScale = new Vector3(), camera = new Vector3(), sensed = new Quaternion(), measured = new Quaternion();
  const inverse = new Quaternion(), turn = new Quaternion(), shift = new Vector3(), unit = new Vector3(1, 1, 1);
  const out = new Matrix4();
  const pending = { q: new Quaternion(), count: 0 };
  let anchored = false, shownReady = false, count = 0, scale = 1, lastAcceptedAt = -Infinity;
  let reanchors = [], strikes = 0, disabledUntil = 0, failed = false;
  const stats = { accepted: 0, rejected: 0, reanchors: 0, residual: 0, rate: 0 };

  const disabled = t => t < disabledUntil;
  const captured = at => (at - o.imageLatency) / 1000;                   // the moment a measurement describes, in seconds
  function begin(at) {
    anchor.copy(measured); anchored = true; count = 1; pending.count = 0; lastAcceptedAt = at; shownReady = false;
    tracker.snap(camera, captured(at));
  }

  return {
    setOptions(next = {}) { Object.assign(o, next); },
    /** Settings of the camera-position tracker (see ANCHOR_STEADINESS). */
    setPositionOptions(next = {}) { tracker.setOptions(next); },
    reset() {
      anchored = false; shownReady = false; count = 0; pending.count = 0; lastAcceptedAt = -Infinity;
      reanchors = []; strikes = 0; disabledUntil = 0; failed = false;
      stats.accepted = stats.rejected = stats.reanchors = 0; stats.residual = 0; stats.rate = 0;
      tracker.reset();
    },
    get anchored() { return anchored; },
    /** Enough measurements have been averaged for the anchor to be trusted on its own. */
    get settled() { return anchored && count >= o.startMeasurements; },
    get failed() { return failed; },
    get state() {
      if (failed) return 'inconsistent';
      return anchored ? (count >= o.startMeasurements ? 'locked' : 'anchoring') : 'waiting';
    },
    get stats() { return { ...stats, state: this.state, strikes, noise: tracker.noise, speed: tracker.speed }; },
    /** The model is still drawn from the anchor although the print has not been seen for a moment. */
    holding(now) { return anchored && !disabled(now) && sensor.isLive(now) && now - lastAcceptedAt < o.holdMs; },

    /**
     * A new recogniser measurement: `pose` is the matrix that takes park coordinates to camera coordinates (cm), `at` the time it arrived
     * (ms). `snap` starts the anchor afresh from this measurement.
     * Returns what was done with it: 'anchored' | 'accepted' | 'rejected' | 'reanchored' | 'disabled' | 'no-sensor' | 'invalid'.
     */
    measure(pose, at, snap = false) {
      if (disabled(at)) return 'disabled';
      if (!pose.elements.every(Number.isFinite)) return 'invalid';
      pose.decompose(p, pRot, pScale); pRot.normalize();
      const s = (pScale.x + pScale.y + pScale.z) / 3;
      if (!(s > 0)) return 'invalid';
      if (!sensor.isLive(at) || !sensor.sample(at - o.imageLatency, sensed)) return 'no-sensor';
      measured.copy(sensed).multiply(pRot);                                         // park -> sensor world, as this picture sees it
      // The camera's position in the park frame needs the rotation too. The picture's own rotation is noisy; once there is an anchor,
      // the sensor's turn of that moment and the anchor give a much better one (the same measured translation, so the model's origin
      // still lands where the picture saw it).
      const useAnchor = anchored && !snap;
      if (useAnchor) turn.copy(sensed).invert().multiply(anchor); else turn.copy(pRot);
      camera.copy(p).negate().applyQuaternion(inverse.copy(turn).invert()).divideScalar(s);
      scale = s;
      const rate = stats.rate = sensor.rate(at);
      if (!useAnchor) { begin(at); return 'anchored'; }

      const residual = anchor.angleTo(measured);
      if (residual > (o.gateDeg + o.gateDegPerDps * rate) * DEG) {
        // far from where the sensor says it should be: usually a wrong match for one frame, so it is only believed once it repeats
        if (pending.count > 0 && pending.q.angleTo(measured) < o.agreeDeg * DEG) pending.count++;
        else { pending.q.copy(measured); pending.count = 1; }
        if (pending.count < (rate < o.stillRate ? o.confirmStill : o.confirmMoving)) { stats.rejected++; return 'rejected'; }
        stats.reanchors++;
        reanchors.push(at); while (reanchors.length && at - reanchors[0] > o.strikeWindowMs) reanchors.shift();
        if (reanchors.length >= o.strikeReanchors) {                                // the sensor keeps contradicting the picture: do not trust it
          strikes++; reanchors = []; anchored = false; failed = true; pending.count = 0;
          disabledUntil = strikes >= o.maxStrikes ? Infinity : at + o.retryAfterMs;
          return 'disabled';
        }
        camera.copy(p).negate().applyQuaternion(inverse.copy(pRot).invert()).divideScalar(s);   // a new start: this picture's own rotation
        begin(at);
        return 'reanchored';
      }
      pending.count = 0; failed = false;
      stats.residual += (residual / DEG - stats.residual) * 0.1;
      const blur = 1 + rate / o.blurRate;
      const dt = Math.min(0.2, Math.max(0.01, tracker.ready ? captured(at) - tracker.time : 1 / 30));
      const weight = count < o.startMeasurements ? 1 / (count + 1) : (1 - Math.exp(-dt / o.tau)) / (blur * blur);
      anchor.slerp(measured, weight).normalize();
      count++; stats.accepted++; lastAcceptedAt = at;
      tracker.update(camera, captured(at), blur, (rate - o.moveRate) / o.moveSpan);
      return 'accepted';
    },

    /** The model's park -> camera matrix for the frame being drawn at `now` (ms), or null when the anchor cannot be used. */
    output(now) {
      if (!anchored || disabled(now) || !sensor.isLive(now) || !sensor.sample(now - o.displayDelay, sensed)) return null;
      const cameraAt = tracker.at((now - o.displayDelay) / 1000);
      if (!cameraAt) return null;
      // the drawn anchor holds still until the averaged one has moved a little, then trails it
      if (!shownReady) { shownAnchor.copy(anchor); shownReady = true; }
      else { const d = shownAnchor.angleTo(anchor), leash = o.leashDeg * DEG; if (d > leash) shownAnchor.rotateTowards(anchor, d - leash); }
      turn.copy(sensed).invert().multiply(shownAnchor);                             // park -> camera
      shift.copy(cameraAt).applyQuaternion(turn).multiplyScalar(-scale);
      return out.compose(shift, turn, unit.set(scale, scale, scale));
    },
  };
}
