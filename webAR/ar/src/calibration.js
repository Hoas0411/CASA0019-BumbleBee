import { Matrix4, Quaternion, Vector3 } from 'three';

// Shared by the camera AR controller: tracking-state envelope and adaptive camera-pose filter.

const LEAD = { lead: 0.1, leadWindow: 5, leadKappa: 3.5 };   // dead reckoning between measurements: at most `lead` s ahead, using only the part of the speed above noise (`leadKappa`, `leadWindow`)

export const POSE_STEADINESS = Object.freeze({
  quick:    Object.freeze({ jitterPx: 0.7,  positionMinCutoff: 0.3,  rotationMinCutoff: 0.4,  positionBeta: 1.5, rotationBeta: 25, kappa: 1.8, ...LEAD }),
  balanced: Object.freeze({ jitterPx: 0.3,  positionMinCutoff: 0.1,  rotationMinCutoff: 0.12, positionBeta: 1.0, rotationBeta: 16, kappa: 2.5, ...LEAD }),
  steady:   Object.freeze({ jitterPx: 0.12, positionMinCutoff: 0.04, rotationMinCutoff: 0.05, positionBeta: 1.0, rotationBeta: 16, kappa: 3.0, ...LEAD }),
});
export const POSE_FILTER_DEFAULTS = Object.freeze({
  ...POSE_STEADINESS.balanced,
  positionDeadband: 1.0, rotationDeadband: 0.02,                          // cm/s, rad/s: speeds below these never open the filter
  focalPx: 540, lever: 18,                                                // camera focal length in analysis pixels; model reach from the print's centre in cm (set by the controller)
  maxRestCutoff: 4,                                                       // Hz: the least smoothing at rest
  noiseMemory: 1.2,                                                       // seconds over which the noise estimate is averaged
  window: 8, longWindow: 20, warmCutoff: 3, chase: 0.012,                  // measurements (a short and a long fit: the long one notices slow, steady movement), Hz, seconds
  jumpCm: 6, jumpSpeed: 80, jumpRad: 0.45, jumpTurn: 3,                    // outlier gate: allowed move = base + speed × interval (cm, cm/s, rad, rad/s)
});

/** Cut-off (Hz) of a one-pole smoother that turns noise `sigma` into noise `target`, for measurements `dt` s apart; clamped to [low, high]. */
export function restCutoff(sigma, target, dt, low, high) {
  if (!(sigma > 0) || !(dt > 0)) return high;
  const ratio = (target / sigma) ** 2;                                   // output variance / input variance of a one-pole smoother is a / (2 - a)
  if (ratio >= 1) return high;
  const a = 2 * ratio / (1 + ratio);
  return Math.min(high, Math.max(low, -Math.log(1 - a) / (2 * Math.PI * dt)));
}

export function createPoseFilter(options = {}) {
  const o = { ...POSE_FILTER_DEFAULTS, ...options };
  const position = new Vector3(), rotation = new Quaternion(), scale = new Vector3();       // filtered measurement
  const shownPosition = new Vector3(), shownRotation = new Quaternion();                     // what is handed to the renderer
  const nextPosition = new Vector3(), nextRotation = new Quaternion(), nextScale = new Vector3();
  const matrix = new Matrix4();
  const mean = new Vector3(), delta = new Vector3(), quatA = new Quaternion(), step = new Quaternion(), axis = new Vector3();
  const velocity = new Vector3(), turnRate = new Vector3(), slowVelocity = new Vector3(), slowTurn = new Vector3(), quickVelocity = new Vector3(), quickTurn = new Vector3(), targetPosition = new Vector3(), targetRotation = new Quaternion();
  let initialized = false, history = [], pending = null, rejected = 0;                       // history: [{ p, q, t }] newest last
  let clock = 0, sinceMeasurement = 0, count = 0, noise = null;                                         // noise: { position, rotation } measured scatter (one sigma per axis), smoothed
  let motion = { position: 0, rotation: 0 };             // speeds and their noise level (cm/s, rad/s)
  let lead = { position: 0, rotation: 0 };                                                   // share of the speed that is clearly above the noise (0..1), for dead reckoning
  const alpha = (cutoff, dt) => 1 - Math.exp(-2 * Math.PI * cutoff * dt);
  const fade = (value, from, full) => { const k = Math.min(1, Math.max(0, (value - from) / Math.max(1e-6, full - from))); return k * k * (3 - 2 * k); };
  /** Rotation of `item` relative to the newest measurement, as a rotation vector (axis × angle). */
  function rotationVector(item, inverse, out) {
    step.copy(item.q).multiply(inverse);
    if (step.w < 0) { step.x = -step.x; step.y = -step.y; step.z = -step.z; step.w = -step.w; }
    const sine = Math.sqrt(step.x * step.x + step.y * step.y + step.z * step.z);
    if (sine < 1e-9) return out.set(0, 0, 0);
    return out.set(step.x, step.y, step.z).multiplyScalar(2 * Math.atan2(sine, step.w) / sine);
  }


  function analyse(count, speed, turn) {
    const n = Math.min(count, history.length);
    if (n < 4) return null;
    const items = history.slice(history.length - n);
    let tMean = 0; for (const item of items) tMean += item.t; tMean /= n;
    let stt = 0; for (const item of items) stt += (item.t - tMean) ** 2;
    if (stt < 1e-6) return null;
    const dof = 3 * (n - 2);
    // position
    mean.set(0, 0, 0); for (const item of items) mean.add(item.p); mean.divideScalar(n);
    speed.set(0, 0, 0); for (const item of items) speed.addScaledVector(delta.copy(item.p).sub(mean), (item.t - tMean) / stt);
    let rssPosition = 0; for (const item of items) { delta.copy(item.p).sub(mean).addScaledVector(speed, -(item.t - tMean)); rssPosition += delta.lengthSq(); }
    // rotation (as rotation vectors relative to the newest measurement)
    const inverse = quatA.copy(items[n - 1].q).invert();
    const vectors = items.map(item => rotationVector(item, inverse, new Vector3()));
    mean.set(0, 0, 0); for (const v of vectors) mean.add(v); mean.divideScalar(n);
    turn.set(0, 0, 0); items.forEach((item, i) => turn.addScaledVector(delta.copy(vectors[i]).sub(mean), (item.t - tMean) / stt));
    let rssRotation = 0; items.forEach((item, i) => { delta.copy(vectors[i]).sub(mean).addScaledVector(turn, -(item.t - tMean)); rssRotation += delta.lengthSq(); });
    const sigmaPosition = Math.sqrt(rssPosition / dof), sigmaRotation = Math.sqrt(rssRotation / dof);
    const slopeNoise = Math.sqrt(3 / stt);                                   // rms of the speed vector that pure noise of sigma 1 per axis produces
    return { sigmaPosition, sigmaRotation, slopeNoise };
  }
  return {
    /** Change settings while running (e.g. a steadiness preset); the filter state is kept. */
    setOptions(options = {}) { Object.assign(o, options); },
    /** The noise (sigma per axis: cm, rad) the filter currently measures, or null before it has enough measurements. */
    get noise() { return noise ? { ...noise } : null; },
    reset() { initialized = false; history = []; clock = 0; pending = null; rejected = 0; sinceMeasurement = 0; count = 0; noise = null; velocity.set(0, 0, 0); turnRate.set(0, 0, 0); quickVelocity.set(0, 0, 0); quickTurn.set(0, 0, 0); lead = { position: 0, rotation: 0 }; },
    update(input, dt, snap = false, fresh = true) {
      if (!input.elements.every(Number.isFinite)) return null;
      input.decompose(nextPosition, nextRotation, nextScale);
      nextRotation.normalize();
      if (nextScale.x <= 0 || nextScale.y <= 0 || nextScale.z <= 0) return null;
      // A single measurement far from where the pose can plausibly have moved is usually a recogniser outlier (a wrong match for one
      // frame): hold it back and believe it only if the next measurement agrees. After reacquisition never tween from a stale camera
      // coordinate system: a confirmed large move uses the fresh measurement.
      let jump = false;
      if (initialized && fresh && !snap && dt <= .25) {
        const far = position.distanceTo(nextPosition) > o.jumpCm + o.jumpSpeed * dt || rotation.angleTo(nextRotation) > o.jumpRad + o.jumpTurn * dt;
        if (!far) { pending = null; rejected = 0; }
        else if (pending && pending.p.distanceTo(nextPosition) < 3 && pending.q.angleTo(nextRotation) < .25 || rejected >= 3) { jump = true; pending = null; rejected = 0; }
        else { pending = { p: nextPosition.clone(), q: nextRotation.clone() }; rejected++; return matrix.compose(shownPosition, shownRotation, scale); }
      }
      if (!initialized || snap || jump || dt > .25) {
        pending = null; rejected = 0;
        position.copy(nextPosition); rotation.copy(nextRotation); scale.copy(nextScale);
        shownPosition.copy(position); shownRotation.copy(rotation);
        history = [{ p: nextPosition.clone(), q: nextRotation.clone(), t: clock = 0 }]; initialized = true; count = 0;
        velocity.set(0, 0, 0); turnRate.set(0, 0, 0); quickVelocity.set(0, 0, 0); quickTurn.set(0, 0, 0); sinceMeasurement = 0; lead = { position: 0, rotation: 0 };
        motion = { position: 0, rotation: 0 };
      } else {
        const elapsed = Math.max(0, Math.min(.1, dt));
        if (fresh && elapsed > 1e-4) {
          clock += elapsed;
          history.push({ p: nextPosition.clone(), q: nextRotation.clone(), t: clock });
          if (history.length > Math.max(o.window, o.longWindow)) history.shift();
          const fit = analyse(o.window, velocity, turnRate);
          let positionCutoff = o.warmCutoff, rotationCutoff = o.warmCutoff;
          if (fit) {
            // noise estimate, averaged over about `noiseMemory` seconds
            const k = 1 - Math.exp(-elapsed / Math.max(.05, o.noiseMemory));
            noise = noise ? { position: noise.position + (fit.sigmaPosition - noise.position) * k, rotation: noise.rotation + (fit.sigmaRotation - noise.rotation) * k } : { position: fit.sigmaPosition, rotation: fit.sigmaRotation };
            // A speed counts once it exceeds both its fixed floor and `kappa` x the noise. The long fit sees slow, steady movement that the
            // short one cannot tell from noise; the short one sees sudden changes first. The noise used is the averaged one: a fit over a
            // few measurements can underestimate it by chance, and a gate set too low lets noise through.
            const slow = analyse(o.longWindow, slowVelocity, slowTurn);
            const positionGate = Math.max(o.positionDeadband, o.kappa * noise.position * fit.slopeNoise), rotationGate = Math.max(o.rotationDeadband, o.kappa * noise.rotation * fit.slopeNoise);
            let positionMotion = Math.max(0, velocity.length() - positionGate), rotationMotion = Math.max(0, turnRate.length() - rotationGate);
            if (slow && history.length >= o.longWindow) {
              positionMotion = Math.max(positionMotion, Math.max(0, slowVelocity.length() - Math.max(o.positionDeadband, o.kappa * noise.position * slow.slopeNoise)));
              rotationMotion = Math.max(rotationMotion, Math.max(0, slowTurn.length() - Math.max(o.rotationDeadband, o.kappa * noise.rotation * slow.slopeNoise)));
            }
            motion = { position: positionMotion, rotation: rotationMotion };
            // resting cut-off: smooth just enough to leave about jitterPx of noise at the model's edge (position and rotation share it)
            const pxPerCm = o.focalPx / Math.max(5, nextPosition.length()), budget = o.jitterPx / Math.SQRT2;
            const positionRest = restCutoff(noise.position, budget / pxPerCm, elapsed, o.positionMinCutoff, o.maxRestCutoff);
            const rotationRest = restCutoff(noise.rotation, budget / (pxPerCm * Math.max(1, o.lever)), elapsed, o.rotationMinCutoff, o.maxRestCutoff);
            positionCutoff = positionRest + o.positionBeta * motion.position;
            rotationCutoff = rotationRest + o.rotationBeta * motion.rotation;
          }
          // Just after (re)acquiring, the estimate is a single noisy measurement, so until about 1/rate of the measurements is used it is a
          // running average.
          count++;
          const startUp = 1 / (count + 1);
          position.lerp(nextPosition, Math.max(alpha(positionCutoff, elapsed), startUp));
          rotation.slerp(nextRotation, Math.max(alpha(rotationCutoff, elapsed), startUp)).normalize();
          scale.copy(nextScale);
          // Speed over the last few measurements only (reacts faster), shrunk towards zero by what noise alone could explain: a pose at
          // rest gets no extrapolation, a moving one almost all.
          lead = { position: 0, rotation: 0 };
          if (o.lead > 0) {
            const quick = analyse(o.leadWindow, quickVelocity, quickTurn);
            if (quick && noise) {
              const moveGate = Math.max(o.positionDeadband, o.leadKappa * noise.position * quick.slopeNoise), turnGate = Math.max(o.rotationDeadband, o.leadKappa * noise.rotation * quick.slopeNoise);
              const moveSpeed = quickVelocity.length(), turnSpeed = quickTurn.length();
              lead = { position: moveSpeed > moveGate ? 1 - moveGate / moveSpeed : 0, rotation: turnSpeed > turnGate ? 1 - turnGate / turnSpeed : 0 };
            }
          }
          sinceMeasurement = 0;
        } else if (!fresh) sinceMeasurement += Math.max(0, dt);
        // Between measurements the pose keeps moving at its speed (dead reckoning, only the clearly real part, for at most `lead` seconds).
        // This removes the stair-steps of a recogniser reporting 10-20 times a second, without adding lag.
        targetPosition.copy(position); targetRotation.copy(rotation);
        if (o.lead > 0) {
          const ahead = Math.min(o.lead, sinceMeasurement);
          if (lead.position > 0) targetPosition.addScaledVector(quickVelocity, ahead * lead.position);
          if (lead.rotation > 0) { const angle = quickTurn.length() * ahead * lead.rotation; if (angle > 1e-6) { step.setFromAxisAngle(axis.copy(quickTurn).normalize(), angle); targetRotation.premultiply(step); } }
        }
        // Display chase: removes the small jump when a new measurement arrives without adding noticeable lag.
        const chase = o.chase > 0 ? 1 - Math.exp(-elapsed / o.chase) : 1;
        shownPosition.lerp(targetPosition, chase); shownRotation.slerp(targetRotation, chase).normalize();
      }
      return matrix.compose(shownPosition, shownRotation, scale);
    },
  };
}


export function createTrackingEnvelope({ replayAfter = 6000 } = {}) {
  let tracked, everSeen, introPlayed, acquiredAt, lostAt, alpha, fadeStart, pendingIntro;
  function reset() {
    tracked = everSeen = introPlayed = pendingIntro = false;
    acquiredAt = lostAt = null; alpha = fadeStart = 0;
  }
  reset();
  const clamp = n => Math.max(0, Math.min(1, n));
  return {
    reset,
    step(detected, now) {
      let transition = null, playIntro = false, snapPose = false;
      if (detected) {
        if (!tracked) {
          const gap = lostAt == null ? Infinity : now - lostAt;
          tracked = everSeen = true; acquiredAt = now; fadeStart = alpha;
          pendingIntro = !introPlayed || gap >= replayAfter;
          transition = 'acquired'; snapPose = true;
        }
        alpha = fadeStart + (1 - fadeStart) * clamp((now - acquiredAt) / 200);
        if (pendingIntro && now - acquiredAt >= 150) {
          playIntro = introPlayed = true; pendingIntro = false;
        }
      } else {
        if (tracked) {
          tracked = false; lostAt = now; fadeStart = alpha; pendingIntro = false;
          transition = 'lost';
        }
        alpha = everSeen ? fadeStart * (1 - clamp((now - lostAt) / 250)) : 0;
      }
      return { tracking: tracked, alpha, visible: alpha > .001, transition, playIntro, snapPose };
    },
  };
}
