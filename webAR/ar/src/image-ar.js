import { Matrix4, Vector4 } from 'three';
import { createTrackingEnvelope, createPoseFilter, POSE_STEADINESS } from './calibration.js';
import { createGestureTracker, spinForDrag, spinForTwist } from './placement-gesture.js';
import { MODEL_SPEC } from './model-spec.js';
import { createCameraLightSampler } from './camera-light.js';
import { installInputPrep } from './input-prep.js';
import { useTrackingLevel } from './tracker-level.js';
import { glProjection, parkMatrixFromWorld, placementMatrix, normalizePlacement, DEFAULT_PLACEMENT } from './image-target.js';
import { TARGET_MIND_B64 } from './target-data.js';
import { STEEP_MIND_B64, STEEP_COPIES, STEEP_ORIGINALS } from './steep-data.js';
import { imageHomography, rigidFromHomography } from './oblique.js';
import { createOrientationSensor } from './orientation.js';
import { createPoseAnchor, ANCHOR_STEADINESS } from './pose-anchor.js';

// "Scan the model": image-target AR. MindAR's feature matcher finds the target and its template tracker follows it; this controller turns
// that pose into the park anchor and the virtual model rises over it. Recognition matches natural features, so it needs texture, light and
// a view not too far from overhead. When the phone's motion sensor is available it is combined with the picture (pose-anchor.js): the model
// is then fixed in the room like a real object, so it neither shimmers when the phone is still nor flies about when the phone is shaken.

const FOCAL_KEY = 'bumblebee-frame-focal-v1';     // shared with the marker base: same phone camera, same focal length
const DEFAULT_FOCAL = 0.75;                        // focal length / long image side for a typical phone main camera
const ANALYSIS_LONG_SIDE = 720;
const TRACKING_LEVEL = 0;                          // which copy of the target the tracker follows: 0 = 256 px (finer), 1 = MindAR's default 128 px
const HOLD_MS = 450;                               // keep the last pose through a few missed frames
const REPLAY_AFTER_MS = 6000;                      // the build-up replays only if the model was out of sight this long (a quick tilt away and back just fades the model in)
const PLACEMENT_KEY = 'bumblebee-image-placement-v3';      // v3: the default model size is now 3x the drawing (v2 = 2x; a bumped key drops sizes saved by older versions)
const STEADINESS_KEY = 'bumblebee-steadiness-v1';           // 'quick' | 'balanced' | 'steady'
const DEFAULT_STEADINESS = 'steady';                        // the model is shown large (3x), so a little less shake at rest is worth a touch more lag when the phone moves fast
const UPGRADE_AFTER_MS = 2000;                    // model not found for this long (at the start, or after losing it): also look for it from steep angles
const SIZE_KEY = 'bumblebee-analysis-size-v1';               // "WxH": frame size the engine was last built for (prepared before the camera answers)
const store = {
  get(key) { try { return globalThis.localStorage?.getItem(key) ?? null; } catch { return null; } },
  set(key, value) { try { globalThis.localStorage?.setItem(key, value); return true; } catch { return false; } },
};
/** Analysis frame size to prepare the engine for before the camera reports its own: the last one seen, else by page orientation. */
function expectedSize() {
  const stored = /^(\d+)x(\d+)$/.exec(store.get(SIZE_KEY) || '');
  if (stored) return [Number(stored[1]), Number(stored[2])];
  const portrait = globalThis.innerHeight > globalThis.innerWidth;
  return portrait ? [ANALYSIS_LONG_SIDE * 3 / 4, ANALYSIS_LONG_SIDE] : [ANALYSIS_LONG_SIDE, ANALYSIS_LONG_SIDE * 3 / 4];
}
function storedPlacement() { try { return JSON.parse(store.get(PLACEMENT_KEY)) || {}; } catch { return {}; } }

let libraryLoading = null;
function defaultLoadLibrary() {
  if (globalThis.__BUMBLEBEE_MINDAR) return Promise.resolve(globalThis.__BUMBLEBEE_MINDAR);
  /* global __MINDAR_SRC__ */
  if (typeof __MINDAR_SRC__ === 'undefined') return Promise.reject(new Error('Model recognition is not included in this build.'));
  if (libraryLoading) return libraryLoading;
  libraryLoading = new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([__MINDAR_SRC__], { type: 'text/javascript' }));
    const script = document.createElement('script');
    script.onload = () => { URL.revokeObjectURL(url); script.remove(); globalThis.__BUMBLEBEE_MINDAR ? resolve(globalThis.__BUMBLEBEE_MINDAR) : reject(new Error('Model recognition could not start.')); };
    script.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Model recognition could not be loaded.')); };
    script.src = url;
    document.head.appendChild(script);
  });
  libraryLoading.catch(() => { libraryLoading = null; });
  return libraryLoading;
}
const decodeBase64 = text => Uint8Array.from(atob(text), c => c.charCodeAt(0)).buffer;
const decodeTarget = () => decodeBase64(TARGET_MIND_B64);
const decodeSteepTarget = () => decodeBase64(STEEP_MIND_B64);

/** A world matrix is plausible if the park is in front of the camera, at unit scale and seen from above its ground. */
export function plausiblePose(matrix) {
  const e = matrix.elements;
  if (!e.every(Number.isFinite)) return false;
  const dist = Math.hypot(e[12], e[13], e[14]);
  if (!(e[14] < 0) || dist < 8 || dist > 220) return false;
  const columns = [[e[0], e[1], e[2]], [e[4], e[5], e[6]], [e[8], e[9], e[10]]].map(c => Math.hypot(...c));
  if (columns.some(l => Math.abs(l - 1) > 0.25)) return false;
  // camera height above the park's ground plane: -(R^T t) . up
  const height = -(e[4] * e[12] + e[5] * e[13] + e[6] * e[14]);
  return height > 1;
}

export function createImageARController({ park, onStatus = () => {}, onPlacementChange = () => {}, loadLibrary = defaultLoadLibrary, targetBuffer = decodeTarget, steepTargetBuffer = decodeSteepTarget, steepCopies = STEEP_COPIES, steepOriginals = STEEP_ORIGINALS, upgradeAfterMs = UPGRADE_AFTER_MS, debug = false, placement: initialPlacement = {}, steadiness: initialSteadiness, replayAfterMs = REPLAY_AFTER_MS, gyro = true, orientationSensor = createOrientationSensor(), anchorOptions = {} }) {
  let video = null, stream = null, controller = null, resizeObserver = null, saved = null;
  let active = false, starting = false, generation = 0, lastState = '';
  const envelope = createTrackingEnvelope({ replayAfter: replayAfterMs });
  let steadiness = POSE_STEADINESS[initialSteadiness] ? initialSteadiness : POSE_STEADINESS[store.get(STEADINESS_KEY)] ? store.get(STEADINESS_KEY) : DEFAULT_STEADINESS;
  const filter = createPoseFilter(POSE_STEADINESS[steadiness]);
  const sensor = orientationSensor;
  let useGyro = !!gyro, gyroDrawn = false;                    // useGyro: the sensor may be used at all; gyroDrawn: this frame's model comes from the anchor
  const anchor = createPoseAnchor({ sensor, options: anchorOptions, positionOptions: ANCHOR_STEADINESS[steadiness] });
  const cameraLight = createCameraLightSampler(light => park.setCameraLight?.(light));
  const rootMatrix = new Matrix4(), pose = new Matrix4(), smoothed = new Matrix4();
  let latest = null, version = 0, lastUpdateAt = null, lostSince = null, lastDebugReport = 0, filteredVersion = -1, filteredAt = 0;
  let focalRel = DEFAULT_FOCAL;
  const stats = { fps: 0, tracked: 0, rejected: 0, steepMatches: 0, dist: 0, elevation: 0 };
  let steep = false, upgrading = false;       // steep: the recogniser also holds the pre-warped copies of the model photo (see upgradeRecognition)
  let lastWorld = null, lastTarget = -1, lastTag = null;                   // the model's pose as the recogniser last reported it (for diagnostics and the end-to-end tests)
  const fpsWindow = [];
  // Start-up timing in ms since the tap (camera, video, library, engine, warm, searching, detected, shown, built); shown in the debug
  // status line.
  let timings = {};
  const mark = name => { if (timings.t0 != null && timings[name] == null) timings[name] = Math.round(performance.now() - timings.t0); };

  // Where the park stands relative to the recognised target (flat on it, or horizontal in front of an upright one).
  let placement = normalizePlacement({ ...DEFAULT_PLACEMENT, ...storedPlacement(), ...initialPlacement });
  const placementM = placementMatrix(placement);
  /**
   * Reach of the model from the print's centre (cm): the longer it is, the more a small rotation error shows, so rotation is smoothed
   * harder.
   */
  const leverArm = p => p.scale * (MODEL_SPEC.footprint.w / 2 + MODEL_SPEC.footprint.d / 2) * 0.72 + (p.layout === 'upright' ? p.scale * MODEL_SPEC.footprint.d / 2 : 0);
  let analysisFocal = 540, analysisSize = [0, 0];
  const tuneFilter = () => filter.setOptions({ lever: leverArm(placement), focalPx: analysisFocal });
  tuneFilter();
  function applyPlacement(next, { persist = true } = {}) {
    placement = normalizePlacement(next);
    placementMatrix(placement, placementM);
    tuneFilter();
    if (persist) store.set(PLACEMENT_KEY, JSON.stringify(placement));
    return { ...placement };
  }

  const storedFocal = Number(store.get(FOCAL_KEY));
  if (storedFocal > 0.4 && storedFocal < 2) focalRel = storedFocal;

  function report(state, message, extra = {}) {
    if (state === lastState && !extra.force) return;
    lastState = state;
    onStatus({ state, message, active, starting, stats: { ...stats }, ...extra });
  }

  let resnap = false;
  function fitViewport() {
    if (!active || park.beeEye || !video?.videoWidth) return;      // Bumble's eye view owns the viewport until it is left (then refit() is called)
    const surface = park.renderer.domElement;
    const width = surface.clientWidth, height = surface.clientHeight;
    if (!width || !height) return;
    const ratio = video.videoWidth / video.videoHeight;
    let drawWidth = width, drawHeight = width / ratio;
    if (drawHeight > height) { drawHeight = height; drawWidth = height * ratio; }
    park.renderer.setViewport((width - drawWidth) / 2, (height - drawHeight) / 2, drawWidth, drawHeight);
    const longSide = Math.max(video.videoWidth, video.videoHeight);
    park.camera.projectionMatrix.fromArray(glProjection(focalRel * longSide, video.videoWidth, video.videoHeight, 0.3, 300));
    park.camera.projectionMatrixInverse.copy(park.camera.projectionMatrix).invert();
  }

  function cleanup({ notify = true } = {}) {
    active = false; starting = false;
    detachGestures();
    resizeObserver?.disconnect(); resizeObserver = null;
    if (controller) { try { controller.dispose(); } catch { /* the worker may already be gone */ } controller = null; }
    if (stream) stream.getTracks().forEach(track => track.stop());
    stream = null;
    if (video) { video.pause(); video.srcObject = null; video.remove(); video = null; }
    latest = null; lastUpdateAt = null; lostSince = null; steep = false; upgrading = false;
    envelope.reset(); filter.reset(); cameraLight.reset(); anchor.reset(); sensor.stop(); gyroDrawn = false;
    park.setCameraLight?.({ brightness: 1, warmth: 0 });
    park.setTrackingVisibility?.(1);
    if (saved) {
      park.setARMode(false);
      park.root.visible = saved.rootVisible;
      park.root.matrixAutoUpdate = saved.rootAuto;
      park.root.matrix.copy(saved.rootMatrix);
      park.root.position.copy(saved.rootPosition);
      park.root.quaternion.copy(saved.rootQuaternion);
      park.root.scale.copy(saved.rootScale);
      park.camera.position.copy(saved.position);
      park.camera.quaternion.copy(saved.quaternion);
      park.camera.scale.copy(saved.scale);
      park.camera.projectionMatrix.copy(saved.projection);
      park.camera.projectionMatrixInverse.copy(saved.projection).invert();
      park.camera.updateMatrixWorld(true);
      const surface = park.renderer.domElement;
      surface.style.position = saved.canvasPosition;
      surface.style.zIndex = saved.canvasZ;
      park.renderer.setViewport(0, 0, surface.clientWidth, surface.clientHeight);
      saved.container.style.position = saved.containerPosition;
      saved.container.classList.remove('camera-ar-active');
      saved = null;
      park.resize?.();
    }
    if (notify) report('stopped', 'Camera AR stopped. Back to the park.');
  }

  // Touch gestures on the camera picture: one finger drags to turn the model, two fingers pinch to resize and twist to turn. They change
  // `placement` only, not recognition or smoothing. A tap is left alone (it selects flowers and bees).
  let gestureCleanup = null;
  function attachGestures() {
    detachGestures();
    const surface = park.renderer.domElement, tracker = createGestureTracker(), viewport = new Vector4();
    const canvasPoint = (clientX, clientY) => {
      const rect = surface.getBoundingClientRect(); park.renderer.getViewport(viewport);
      return { x: clientX - rect.left - viewport.x, y: clientY - rect.top - (rect.height - (viewport.y + viewport.w)), size: { width: viewport.z, height: viewport.w } };
    };
    const focal = () => ({ x: park.camera.projectionMatrix.elements[0], y: park.camera.projectionMatrix.elements[5] });
    const change = next => { applyPlacement({ ...placement, ...next }, { persist: false }); onPlacementChange({ ...placement }); };
    const ready = () => active && park.root.visible && !park.beeEye;        // not while looking through Bumble's eyes
    const down = event => {
      if (!ready() || (event.pointerType === 'mouse' && event.button !== 0)) return;
      tracker.down(event.pointerId, event.clientX, event.clientY);
      try { surface.setPointerCapture(event.pointerId); } catch { /* the pointer may already be gone */ }
    };
    const move = event => {
      const gesture = tracker.move(event.pointerId, event.clientX, event.clientY);
      if (!gesture || !ready()) return;
      if (event.cancelable) event.preventDefault();
      park.root.updateMatrixWorld(true);
      const model = park.root.matrixWorld;
      if (gesture.type === 'drag') {
        const from = canvasPoint(gesture.fromX, gesture.fromY), to = canvasPoint(gesture.x, gesture.y);
        change({ spin: placement.spin + spinForDrag({ modelMatrix: model, focal: focal(), size: from.size, from, to, ground: MODEL_SPEC.ground }) });
      } else {
        change({ scale: placement.scale * gesture.ratio, spin: placement.spin + spinForTwist({ modelMatrix: model, twist: gesture.twist }) });
      }
    };
    const end = event => { if (tracker.up(event.pointerId)) { applyPlacement(placement); onPlacementChange({ ...placement }); } };
    const abort = event => { if (tracker.cancel()) { applyPlacement(placement); onPlacementChange({ ...placement }); } };
    const quiet = event => event.preventDefault();       // Safari's own pinch-zoom of the page
    surface.addEventListener('pointerdown', down); surface.addEventListener('pointermove', move);
    surface.addEventListener('pointerup', end); surface.addEventListener('pointercancel', abort);
    for (const name of ['gesturestart', 'gesturechange', 'gestureend']) surface.addEventListener(name, quiet, { passive: false });
    gestureCleanup = () => {
      surface.removeEventListener('pointerdown', down); surface.removeEventListener('pointermove', move);
      surface.removeEventListener('pointerup', end); surface.removeEventListener('pointercancel', abort);
      for (const name of ['gesturestart', 'gesturechange', 'gestureend']) surface.removeEventListener(name, quiet);
      tracker.cancel();
    };
  }
  function detachGestures() { gestureCleanup?.(); gestureCleanup = null; }

  function handleUpdate(event) {
    if (!active) return;
    if (event.type === 'processDone') {
      const now = performance.now();
      fpsWindow.push(now); while (fpsWindow.length && now - fpsWindow[0] > 1000) fpsWindow.shift();
      stats.fps = fpsWindow.length;
      return;
    }
    if (event.type !== 'updateMatrix') return;
    if (!event.worldMatrix) { latest = null; return; }          // the recogniser gave up after its own miss tolerance
    lastWorld = event.worldMatrix.slice(); lastTarget = event.targetIndex ?? 0; lastTag = globalThis.__bumblebeeFrameTag ?? null;
    parkMatrixFromWorld(event.worldMatrix, rootMatrix);
    if (!plausiblePose(rootMatrix)) { stats.rejected++; return; }
    stats.tracked++; mark('detected');
    const e = rootMatrix.elements;
    stats.dist = Math.hypot(e[12], e[13], e[14]);
    stats.elevation = Math.asin(Math.max(-1, Math.min(1, -(e[4] * e[12] + e[5] * e[13] + e[6] * e[14]) / stats.dist))) * 180 / Math.PI;
    version++;
    latest = { elements: rootMatrix.elements.slice(), at: performance.now(), version };
  }

  // The recognition engine is built before the camera answers.
  // Starting it is the slowest part of start-up (GPU backend, matching worker, the model's feature data, kernel compile) and needs only the
  // frame size, not the camera. So it is built as soon as the scan dialog opens, alongside the permission prompt, and rebuilt (cheaply) if
  // the camera reports another size.
  let spare = null;                                  // Promise<{ engine, library, width, height }> for the next start

  function buildEngine(library, width, height, { withSteep = false } = {}) {
    const engine = new library.Controller({
      inputWidth: width, inputHeight: height, maxTrack: 1, warmupTolerance: 3, missTolerance: 10,
      onUpdate: event => { if (controller === engine) handleUpdate(event); },     // an engine that has been replaced goes quiet
    });
    // MindAR assumes a 45° vertical field of view; use the phone camera's real focal length instead. Set it BEFORE the targets are added:
    // the tracker and the pose worker copy the projection at that point.
    const f = focalRel * Math.max(width, height);
    engine.projectionTransform = [[f, 0, width / 2], [0, f, height / 2], [0, 0, 1]];
    installInputPrep(engine, width, height);   // red channel, contrast-stretched: the same conversion the targets were compiled with
    const targets = engine.addImageTargetsFromBuffer(withSteep ? steepTargetBuffer() : targetBuffer());
    if (withSteep) handOverSteepMatches(engine, f, width, height);
    useTrackingLevel(engine, targets?.trackingDataList, Number.isInteger(globalThis.__BUMBLEBEE_TRACKING_LEVEL) ? globalThis.__BUMBLEBEE_TRACKING_LEVEL : TRACKING_LEVEL);
    return engine;
  }
  /**
   * A match against a pre-warped copy (the targets after the photos) says "the model is here, seen like this copy". It is turned into the
   * model's own pose (src/oblique.js) and handed to the tracker of the photo the copy was made from, which follows it from then on.
   * The copies are only used to find the model; nothing downstream knows about them.
   */
  function handOverSteepMatches(engine, focal, width, height) {
    const detect = engine._detectAndMatch?.bind(engine);
    if (!detect) return;
    const K = [[focal, 0, width / 2], [0, focal, height / 2], [0, 0, 1]];
    engine._detectAndMatch = async (inputT, indexes) => {
      const found = await detect(inputT, indexes);
      const copy = steepCopies[found.targetIndex - steepOriginals];
      if (!copy) return found;
      const rigid = rigidFromHomography(imageHomography(found.modelViewTransform, K, copy.T), K);
      if (!rigid) return { targetIndex: -1, modelViewTransform: null };
      stats.steepMatches++;
      return { targetIndex: copy.source ?? 0, modelViewTransform: rigid };
    };
  }
  /**
   * Adds recognition from steep viewing angles. The photos alone match well up to about 50° off the model's normal; beyond that the recogniser
   * is rebuilt with pre-warped copies of the front photo (virtual cameras at ±60°). That costs more to build and search, so it only happens
   * when the model has not been found for a while, and it is kept for the rest of the session. Resolves true when the new recogniser is running.
   */
  async function upgradeRecognition() {
    if (!active || steep || upgrading || !video) return steep;
    upgrading = true;
    const run = generation;
    try {
      const library = await loadLibrary();
      if (run !== generation || !active) return false;
      const next = buildEngine(library, analysisSize[0], analysisSize[1], { withSteep: true });
      next.dummyRun(video);
      if (run !== generation || !active) { discardEngine(next); return false; }
      const previous = controller;
      controller = next; steep = true; mark('steep');
      try { previous?.stopProcessVideo(); } catch { /* already stopped */ }
      next.processVideo(video);
      setTimeout(() => discardEngine(previous), 1500);          // its last frame is still being worked on
      return true;
    } catch (error) {
      return false;                                              // keep the photos-only recogniser; the next stretch of searching tries again
    } finally { upgrading = false; }
  }
  /** A stand-in camera frame with many corners and blobs at every scale, so warm-up compiles the same kernels as a real frame. */
  function textureFrame(width, height) {
    const canvas = document.createElement('canvas'); canvas.width = width; canvas.height = height;
    const context = canvas.getContext?.('2d');
    if (!context) return canvas;
    let seed = 12345;
    const random = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    context.fillStyle = '#808080'; context.fillRect(0, 0, width, height);
    for (let i = 0; i < 420; i++) {
      const size = 6 + random() * random() * 120, v = Math.round(random() * 255);
      context.fillStyle = `rgb(${v},${v},${v})`;
      if (random() < 0.5) context.fillRect(random() * width, random() * height, size, size * (0.4 + random()));
      else { context.beginPath(); context.arc(random() * width, random() * height, size / 2, 0, Math.PI * 2); context.fill(); }
    }
    return canvas;
  }
  function discardEngine(engine) { try { engine?.dispose(); } catch { /* the worker may already be gone */ } }
  function prime() {
    if (spare || active) return spare;
    const [width, height] = expectedSize().map(Math.round);
    const made = loadLibrary().then(library => {
      const engine = buildEngine(library, width, height);
      engine.dummyRun(textureFrame(width, height));     // compile the GPU kernels now; the shapes are the same as for the real frames
      return { engine, library, width, height, focalRel };
    });
    spare = made;
    made.catch(() => { if (spare === made) spare = null; });
    return made;
  }

  async function start() {
    if (starting || active) return { active };
    if (!window.isSecureContext || !navigator.mediaDevices?.getUserMedia) {
      const message = 'Camera AR needs HTTPS and a camera-enabled browser. Open the published link in iPhone / iPad Safari.';
      report('error', message);
      throw new Error(message);
    }
    starting = true; lastState = ''; timings = { t0: performance.now() };
    const run = ++generation;
    // The motion sensor needs the user's permission on iPhone / iPad, which Safari only asks for inside a tap: so before the first await.
    if (useGyro) sensor.request().catch(() => {});
    report('loading', 'Preparing recognition. Please allow the rear camera.');
    try {
      // The permission request must start inside the user's tap.
      const cameraPromise = navigator.mediaDevices.getUserMedia({
        audio: false,
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1920 }, height: { ideal: 1440 } },
      }).then(cameraStream => {
        if (run !== generation) { cameraStream.getTracks().forEach(track => track.stop()); throw new Error('Camera startup cancelled.'); }
        stream = cameraStream; mark('camera');
        return cameraStream;
      });
      const engineBuilt = prime();                       // in parallel with the permission prompt
      engineBuilt?.then(() => mark('primed'), () => {});
      await cameraPromise;
      if (run !== generation) return { active: false };
      const surface = park.renderer.domElement;
      const container = surface.parentElement;
      if (!container) throw new Error('The park canvas could not be found.');
      saved = {
        container, containerPosition: container.style.position,
        canvasPosition: surface.style.position, canvasZ: surface.style.zIndex,
        position: park.camera.position.clone(), quaternion: park.camera.quaternion.clone(), scale: park.camera.scale.clone(),
        projection: park.camera.projectionMatrix.clone(), rootVisible: park.root.visible,
        rootAuto: park.root.matrixAutoUpdate, rootMatrix: park.root.matrix.clone(),
        rootPosition: park.root.position.clone(), rootQuaternion: park.root.quaternion.clone(), rootScale: park.root.scale.clone(),
      };
      if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
      container.classList.add('camera-ar-active');
      const cameraVideo = document.createElement('video');
      video = cameraVideo;
      cameraVideo.setAttribute('playsinline', ''); cameraVideo.setAttribute('webkit-playsinline', '');
      cameraVideo.muted = true; cameraVideo.autoplay = true;
      cameraVideo.setAttribute('aria-label', 'Live camera view used to recognise the model');
      cameraVideo.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;object-fit:contain;background:#17231f;z-index:0;pointer-events:none;';
      cameraVideo.srcObject = stream;
      container.insertBefore(cameraVideo, surface);
      surface.style.position = 'relative'; surface.style.zIndex = '1';
      await cameraVideo.play();
      if (run !== generation) return { active: false };
      if (!cameraVideo.videoWidth) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(() => reject(new Error('No camera image received. Please try again.')), 10000);
          cameraVideo.addEventListener('loadedmetadata', () => { clearTimeout(timer); resolve(); }, { once: true });
        });
      }
      mark('video');
      const vw = cameraVideo.videoWidth, vh = cameraVideo.videoHeight, k = Math.min(1, ANALYSIS_LONG_SIDE / Math.max(vw, vh));
      const inputWidth = Math.max(64, Math.round(vw * k)), inputHeight = Math.max(48, Math.round(vh * k));
      cameraVideo.setAttribute('width', String(inputWidth)); cameraVideo.setAttribute('height', String(inputHeight));
      const prepared = await engineBuilt;
      if (run !== generation) return { active: false };          // an engine prepared meanwhile stays cached for the next start
      if (spare === engineBuilt) spare = null;                  // used up (a failed attempt already cleared itself)
      const reused = prepared.width === inputWidth && prepared.height === inputHeight && prepared.focalRel === focalRel;
      controller = reused ? prepared.engine : (discardEngine(prepared.engine), buildEngine(prepared.library, inputWidth, inputHeight));
      timings.engineReused = reused; store.set(SIZE_KEY, `${inputWidth}x${inputHeight}`);
      analysisFocal = focalRel * Math.max(inputWidth, inputHeight); analysisSize = [inputWidth, inputHeight]; tuneFilter();
      mark('engine');
      if (!reused) controller.dummyRun(cameraVideo);           // kernels for another frame size; a matching engine was warmed already
      mark('warm');
      if (run !== generation) { controller.dispose(); controller = null; return { active: false }; }

      park.setARMode(true);
      park.setModelStyle?.('virtual');
      park.armReveal?.();
      park.camera.position.set(0, 0, 0); park.camera.quaternion.identity(); park.camera.scale.set(1, 1, 1);
      park.camera.updateMatrixWorld(true);
      park.root.matrixAutoUpdate = false;
      park.root.visible = false;
      park.setTrackingVisibility?.(0);
      active = true; starting = false;
      latest = null; lastUpdateAt = null; lostSince = null; filteredVersion = -1; envelope.reset(); filter.reset(); cameraLight.reset(); anchor.reset();
      resizeObserver = new ResizeObserver(fitViewport);
      resizeObserver.observe(container);
      fitViewport();
      attachGestures();
      steep = false; upgrading = false;
      controller.processVideo(cameraVideo); mark('searching');
      report('searching', 'Point the camera at the model so the whole board is in view, and hold steady.');
      return { active: true };
    } catch (error) {
      if (run !== generation) return { active: false };
      generation += 1;
      cleanup({ notify: false });
      const message = error.name === 'NotAllowedError'
        ? 'Camera access is not allowed. Enable it in Safari website settings and retry.'
        : error.name === 'NotFoundError'
          ? 'No camera is available. You can still explore the preview.'
          : (error.message || 'Camera AR could not start. Return to the preview and retry.');
      report('error', message);
      throw new Error(message);
    }
  }

  function update() {
    if (!active || !video) return;
    // Bumble's eye view: the park keeps the pose it had when the view was entered (steady first person, independent of the model staying in
    // sight); the first measurement after leaving it is adopted as is.
    if (park.beeEye) { lastUpdateAt = performance.now(); resnap = true; return; }
    fitViewport();
    const now = performance.now();
    const dt = lastUpdateAt == null ? 1 / 60 : Math.max(0, (now - lastUpdateAt) / 1000);
    // A long frame (heavy render, page stall) delays the recogniser's events too; it must not count as losing the model.
    const stall = lastUpdateAt == null ? 0 : Math.min(2000, Math.max(0, now - lastUpdateAt - 120));
    lastUpdateAt = now;
    const imageSeen = !!latest && now - latest.at < HOLD_MS + stall;
    // With the motion sensor the model stays where it was for a few seconds after the print leaves the picture (a shake, a step too close).
    const held = !imageSeen && useGyro && anchor.holding(now);
    const detected = imageSeen || held;
    const tracking = envelope.step(detected, now);
    cameraLight.update(video, now, imageSeen);
    if (detected) {
      if (imageSeen) {
        lostSince = null;
        // The filter learns from recogniser measurements (about 20-30 per second), not from render frames: only a new measurement advances
        // it, in between it just eases the displayed pose.
        const fresh = latest.version !== filteredVersion;
        const measurementDt = fresh ? (filteredVersion < 0 ? 1 / 30 : Math.max(0, (latest.at - filteredAt) / 1000)) : dt;
        pose.fromArray(latest.elements);
        const snap = tracking.snapPose || resnap;
        const next = filter.update(pose, measurementDt, snap, fresh); if (fresh) resnap = false;
        if (fresh) { filteredVersion = latest.version; filteredAt = latest.at; if (useGyro) anchor.measure(pose, latest.at, snap); }
        if (next) smoothed.copy(next);
      } else {
        if (lostSince == null) lostSince = now;
        if (!steep && !upgrading && now - lostSince > upgradeAfterMs) upgradeRecognition();
      }
      // Drawn from the anchor (the sensor says how the phone is turned, the picture where the model stands) once it has settled; until then,
      // and whenever the sensor is missing or disagrees, from the picture alone.
      const anchored = useGyro ? anchor.output(now) : null;
      gyroDrawn = !!anchored && (anchor.settled || !imageSeen);
      if (gyroDrawn) smoothed.copy(anchored);
      // The filter works on the pose of the model itself; the placement (flat / upright) is composed afterwards, so nudging the model never
      // disturbs the plausibility test or the smoothing state.
      park.root.matrix.multiplyMatrices(smoothed, placementM);
      park.root.matrixWorldNeedsUpdate = true;
      const detail = debug ? ` · ${stats.fps} fps · ${Math.round(stats.dist)} cm · elev ${Math.round(stats.elevation)}° · ok ${stats.tracked}/rej ${stats.rejected} · f ${focalRel.toFixed(3)} · motion sensor ${gyroDrawn ? 'on' : sensor.state}` : '';
      const hint = sensor.state === 'denied' ? ' Allow Motion & Orientation for Safari in Settings for a steadier model.' : '';
      report('tracking', `Recognised the model · move around it, keep it in view.${hint}${detail}`, { tracking: true, force: debug && now - lastDebugReport > 300 });
      if (debug && now - lastDebugReport > 300) lastDebugReport = now;
      if (tracking.playIntro) park.playIntro?.();
    } else {
      gyroDrawn = false;
      if (lostSince == null) lostSince = now;
      if (!steep && !upgrading && now - lostSince > upgradeAfterMs) upgradeRecognition();
      if (tracking.transition === 'lost') report('lost', 'Lost sight of the model · aim the camera back at it.', { tracking: false });
      // After a long absence the model is rebuilt on return: hide it again so the reveal starts from nothing.
      if (now - lostSince > replayAfterMs && !tracking.visible) park.armReveal?.();
    }
    park.setTrackingVisibility?.(tracking.alpha);
    park.root.visible = tracking.visible;
    if (tracking.visible) { mark('shown'); if (park.parkModel?.done) mark('built'); }
  }

  return {
    start,
    stop() { generation += 1; cleanup(); },
    update,
    /** Prepare the recognition engine ahead of the tap (called when the scan dialog opens); safe to call repeatedly. */
    prime() { const made = prime(); made?.catch(() => {}); return !!made; },
    /** Fetch and parse the recognition library while the page is idle, so the scan dialog finds it ready. */
    preload() { return loadLibrary().then(() => true, () => false); },
    /** Replay the scan → reveal sequence without losing the camera. */
    rescan() { envelope.reset(); park.armReveal?.(); },
    setLightMatching(enabled) { cameraLight.setEnabled(enabled); },
    getLightMatching() { return cameraLight.getEnabled(); },
    setCalibration() { return {}; },
    /** Current placement: { layout: 'flat' | 'upright', scale, raise, out, spin }. */
    get placement() { return { ...placement }; },
    setPlacement(changes, options) { return applyPlacement({ ...placement, ...changes }, options); },
    /** Move the model by a small step: raise (cm), out (cm), spin (radians), scale (factor); returns the new placement. */
    nudgePlacement({ raise = 0, out = 0, spin = 0, scale = 1 } = {}) {
      return applyPlacement({ ...placement, raise: placement.raise + raise, out: placement.out + out, spin: placement.spin + spin, scale: placement.scale * scale });
    },
    resetPlacement(layout = placement.layout) { return applyPlacement({ ...DEFAULT_PLACEMENT, layout }); },
    /** 'quick' | 'balanced' | 'steady': how strongly small recogniser shakes are smoothed (steadier = more lag when you move). */
    get steadiness() { return steadiness; },
    setSteadiness(level) {
      if (!POSE_STEADINESS[level]) return steadiness;
      steadiness = level; filter.setOptions(POSE_STEADINESS[level]); anchor.setPositionOptions(ANCHOR_STEADINESS[level]); store.set(STEADINESS_KEY, level);
      return steadiness;
    },
    /** Use the phone's motion sensor with the picture (on by default); off = the picture alone, as before. */
    get gyroEnabled() { return useGyro; },
    setGyro(on) { useGyro = !!on; if (!useGyro) { anchor.reset(); gyroDrawn = false; } else if (active) sensor.request().catch(() => {}); return useGyro; },
    /** Rebuild the recogniser to find the model from steep viewing angles too (done by itself after a while without the model). */
    upgradeRecognition() { return upgradeRecognition(); },
    get diagnostics() { return { ...stats, steep, gyro: { sensor: sensor.state, used: gyroDrawn, ...anchor.stats }, focal: focalRel, timings: { ...timings }, world: lastWorld, target: lastTarget, tag: lastTag, analysis: analysisSize }; },
    get isActive() { return active; },
    refit: fitViewport,
    get isStarting() { return starting; },
    get calibration() { return {}; },
  };
}
