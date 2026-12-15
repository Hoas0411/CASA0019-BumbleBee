import test from 'node:test';
import assert from 'node:assert/strict';
import { Group, Matrix4, PerspectiveCamera, Quaternion, Vector3 } from 'three';
import { createImageARController } from '../src/image-ar.js';
import { PARK_CENTRE, TARGET_CM_PER_PX } from '../src/image-target.js';

const VW = 1280, VH = 960;
const waitMs = ms => new Promise(resolve => setTimeout(resolve, ms));
/** MindAR world matrix for a camera looking straight down at the print from `cm` centimetres. */
const overhead = cm => new Matrix4().makeTranslation(-PARK_CENTRE.x, -PARK_CENTRE.y, -cm / TARGET_CM_PER_PX).toArray();

function environment(t, { getUserMedia, loadLibrary, placement = { layout: 'flat', scale: 1 }, replayAfterMs, size = [VW, VH], storage, upgradeAfterMs, steepCopies, steepOriginals, orientationSensor, gyro, anchorOptions } = {}) {
  const log = { controllers: [], tracks: [], targets: [], reveal: [], intro: 0, tracking: [], styles: [], viewports: [] };
  class FakeController {
    constructor(options) { this.options = options; this.disposed = false; this.processed = null; log.controllers.push(this); }
    addImageTargetsFromBuffer(buffer) { log.targets.push(buffer); this.projectionAtTargets = this.projectionTransform; }
    dummyRun(video) { this.dummy = video; }
    processVideo(video) { this.processed = video; }
    stopProcessVideo() { this.stopped = true; }
    async _detectAndMatch() { return this.nextMatch ?? { targetIndex: -1, modelViewTransform: null }; }
    dispose() { this.disposed = true; }
    emit(event) { this.options.onUpdate(event); }
  }
  const container = { style: { position: '' }, classList: { add() {}, remove() {} }, insertBefore() {} };
  const listeners = new Map();
  const canvas = {
    clientWidth: 390, clientHeight: 844, style: { position: '', zIndex: '' }, parentElement: container,
    addEventListener(type, fn) { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); },
    removeEventListener(type, fn) { listeners.get(type)?.delete(fn); },
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 390, height: 844 }), setPointerCapture() {},
    listenerCount: () => [...listeners.values()].reduce((n, set) => n + set.size, 0),
    touch(type, pointerId, x, y) { const event = { type, pointerId, pointerType: 'touch', button: 0, clientX: x, clientY: y, cancelable: true, preventDefault() {} }; for (const fn of listeners.get(type) || []) fn(event); },
  };
  const park = {
    root: new Group(), camera: new PerspectiveCamera(38, 1, .05, 150), arMode: false,
    renderer: { domElement: canvas, setViewport: (...v) => log.viewports.push(v), getViewport: v => v.set(...(log.viewports.at(-1) || [0, 0, 390, 844])) },
    setARMode(v) { this.arMode = v; }, setModelStyle(s) { log.styles.push(s); }, armReveal() { log.reveal.push('arm'); },
    playIntro() { log.intro++; }, setTrackingVisibility(a) { log.tracking.push(a); }, setCameraLight() {}, resize() {},
  };
  const replace = (key, value) => {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true, writable: true });
    t.after(() => original ? Object.defineProperty(globalThis, key, original) : delete globalThis[key]);
  };
  replace('window', { isSecureContext: true });
  replace('navigator', { mediaDevices: { getUserMedia: getUserMedia || (async () => {
    const track = { stops: 0, stop() { this.stops++; } }; log.tracks.push(track); return { getTracks: () => [track] };
  }) } });
  if (storage) replace('localStorage', { getItem: key => storage.get(key) ?? null, setItem: (key, value) => storage.set(key, String(value)) });
  replace('document', { createElement: () => ({ style: {}, readyState: 4, videoWidth: size[0], videoHeight: size[1], setAttribute() {}, addEventListener() {}, pause() {}, remove() {}, play: async () => {} }) });
  replace('getComputedStyle', () => ({ position: 'relative' }));
  replace('ResizeObserver', class { observe() {} disconnect() {} });
  const states = [];
  const library = { Controller: FakeController };
  const changes = [];
  const controller = createImageARController({
    park, onStatus: s => states.push(s), onPlacementChange: p => changes.push(p), loadLibrary: loadLibrary || (async () => library),
    targetBuffer: () => new ArrayBuffer(8), steepTargetBuffer: () => new ArrayBuffer(16), steepCopies, steepOriginals, upgradeAfterMs, placement, replayAfterMs,
    ...(orientationSensor ? { orientationSensor } : {}), ...(gyro === undefined ? {} : { gyro }), ...(anchorOptions ? { anchorOptions } : {}),
  });
  return { controller, park, log, states, library, canvas, changes };
}

test('start: rear camera, analysis size, real focal length, target loaded, reveal armed', async t => {
  const env = environment(t);
  const result = await env.controller.start();
  assert.equal(result.active, true);
  const c = env.log.controllers[0];
  assert.equal(env.log.controllers.length, 1);
  assert.equal(c.options.inputWidth, 720); assert.equal(c.options.inputHeight, 540);
  assert.equal(c.options.maxTrack, 1);
  const f = 0.75 * 720;
  assert.deepEqual(c.projectionTransform, [[f, 0, 360], [0, f, 270], [0, 0, 1]], 'MindAR\'s fixed 45° field of view is replaced');
  assert.deepEqual(c.projectionAtTargets, c.projectionTransform, 'and it is in place before the targets are added, when the tracker and the worker copy it');
  assert.equal(env.log.targets.length, 1);
  assert.ok(c.dummy && c.processed, 'warmed up, then started processing the video');
  assert.equal(env.park.arMode, true);
  assert.deepEqual(env.log.styles, ['virtual']);
  assert.ok(env.log.reveal.includes('arm'), 'nothing is shown before the print is recognised');
  assert.equal(env.park.root.visible, false);
  assert.equal(env.states.at(-1).state, 'searching');
  env.controller.stop();
});

test('recognition places the park, then plays the reveal exactly once per acquisition', async t => {
  const env = environment(t); await env.controller.start();
  const c = env.log.controllers[0];
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) });
  env.controller.update();
  assert.equal(env.states.at(-1).state, 'tracking');
  assert.equal(env.park.root.visible, false, 'fades in from transparent instead of popping');
  const e = env.park.root.matrix.elements;
  assert.ok(Math.abs(e[14] + 30) < 1, `park centre ≈30 cm ahead (z=${e[14].toFixed(2)})`);
  assert.equal(env.log.intro, 0, 'the reveal waits a moment so the pose has settled');
  await waitMs(220);
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) });
  env.controller.update(); env.controller.update();
  assert.equal(env.log.intro, 1);
  assert.equal(env.park.root.visible, true);
  await waitMs(40); c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  assert.equal(env.log.intro, 1, 'no repeated reveal while the park stays recognised');
  env.controller.stop();
});

test('implausible poses are ignored and counted, never rendered', async t => {
  const env = environment(t); await env.controller.start();
  const c = env.log.controllers[0];
  c.emit({ type: 'updateMatrix', worldMatrix: new Matrix4().makeTranslation(0, 0, 40 / TARGET_CM_PER_PX).toArray() });   // behind the camera
  env.controller.update();
  assert.equal(env.park.root.visible, false);
  assert.equal(env.controller.diagnostics.rejected, 1);
  assert.equal(env.controller.diagnostics.tracked, 0);
  env.controller.stop();
});

test('losing the print: held briefly, then lost, then the reveal is re-armed only after a long absence', async t => {
  const env = environment(t, { replayAfterMs: 900, upgradeAfterMs: 1e9 }); await env.controller.start();
  const c = env.log.controllers[0];
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  await waitMs(220); c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  c.emit({ type: 'updateMatrix', worldMatrix: null });
  env.controller.update();
  assert.equal(env.park.root.visible, true, 'a single missed frame does not blink the model away');
  const armsBefore = env.log.reveal.length;
  await waitMs(520); env.controller.update();
  assert.equal(env.states.at(-1).state, 'lost');
  await waitMs(950); for (let i = 0; i < 40; i++) { env.controller.update(); await waitMs(20); }
  assert.equal(env.park.root.visible, false);
  assert.ok(env.log.reveal.length > armsBefore, 'after a long absence the model rebuilds from nothing');
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(34) }); env.controller.update();
  assert.equal(env.states.at(-1).state, 'tracking');
  env.controller.stop();
});

test('rescan replays the sequence without touching the camera', async t => {
  const env = environment(t); await env.controller.start();
  const before = env.log.reveal.length;
  env.controller.rescan();
  assert.equal(env.log.reveal.length, before + 1);
  assert.equal(env.log.controllers.length, 1);
  assert.equal(env.log.tracks[0].stops, 0);
  env.controller.stop();
});

test('stop releases the camera and the recogniser and restores the park', async t => {
  const env = environment(t);
  const home = env.park.root.matrix.clone(), projection = env.park.camera.projectionMatrix.clone();
  await env.controller.start();
  env.controller.stop();
  assert.equal(env.log.tracks[0].stops, 1);
  assert.equal(env.log.controllers[0].disposed, true);
  assert.equal(env.park.arMode, false);
  assert.equal(env.park.root.matrixAutoUpdate, true);
  assert.ok(env.park.root.matrix.equals(home));
  assert.ok(env.park.camera.projectionMatrix.equals(projection));
  assert.equal(env.controller.isActive, false);
  assert.equal(env.states.at(-1).state, 'stopped');
});

test('failures are reported plainly and leave nothing running', async t => {
  const denied = environment(t, { getUserMedia: async () => { throw Object.assign(new Error('x'), { name: 'NotAllowedError' }); } });
  await assert.rejects(denied.controller.start(), /not allowed/i);
  assert.equal(denied.states.at(-1).state, 'error');
  assert.equal(denied.controller.isActive, false);
  const missing = environment(t, { loadLibrary: async () => { throw new Error('Model recognition could not be loaded.'); } });
  await assert.rejects(missing.controller.start(), /could not be loaded/);
  assert.equal(missing.log.tracks[0].stops, 1, 'the camera stream is released when the library fails');
  assert.equal(missing.controller.isStarting, false);
});

test('a stop during startup cancels it cleanly', async t => {
  let release; const gate = new Promise(r => { release = r; });
  const env = environment(t, { loadLibrary: async () => { await gate; return env.library; } });
  const starting = env.controller.start();
  await waitMs(5);
  env.controller.stop();
  release();
  const result = await starting;
  assert.equal(result.active, false);
  assert.ok(env.log.controllers.every(c => !c.processed && !c.disposed), 'nothing is running; an engine prepared meanwhile is kept for the next start');
  assert.equal(env.log.tracks[0].stops >= 1, true);
  const again = await env.controller.start();
  assert.equal(again.active, true);
  assert.equal(env.log.controllers.length, 1, 'the prepared engine is used by the next start');
  env.controller.stop();
});

test('upright print: the model lies horizontally in front of it, on the print\'s bottom edge, and nudges move it', async t => {
  const env = environment(t, { placement: { layout: 'upright', scale: 1 } }); await env.controller.start();
  const c = env.log.controllers[0];
  const settle = async () => { c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update(); await waitMs(220); c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update(); env.controller.update(); };
  await settle();
  const ground = (x = 0, y = 0.6, z = 0) => new Vector3(x, y, z).applyMatrix4(env.park.root.matrix);
  const d = 15.217;
  const centre = ground();
  assert.ok(Math.abs(centre.y + d / 2) < 0.05, `ground sits at the print's bottom edge (y=${centre.y.toFixed(2)})`);
  assert.ok(Math.abs(centre.z + 30 - d / 2) < 0.05, `centre is half a model-depth in front of the print (z=${centre.z.toFixed(2)})`);
  assert.ok(ground(0, 2.6).y > centre.y + 1.9, 'the model\'s height points up the print');
  assert.ok(Math.abs(ground(0, 0.6, d / 2).z + 30) < 0.05, 'the edge at the top of the photo touches the print');
  assert.ok(ground(0, 0.6, -d / 2).z > centre.z + 7, 'the edge at the bottom of the photo faces the visitor');
  const before = ground().clone();
  env.controller.nudgePlacement({ raise: 1.5, out: 2 }); await settle();
  const after = ground();
  assert.ok(Math.abs(after.y - before.y - 1.5) < 0.05 && Math.abs(after.z - before.z - 2) < 0.05, 'raise / out move the model by the asked distance');
  assert.equal(env.controller.placement.layout, 'upright');
  env.controller.setPlacement({ layout: 'flat' }); await settle();
  assert.ok(Math.abs(ground().z + 30) < 0.05 && Math.abs(ground().y) < 0.05, 'flat puts the ground back on the print');
  env.controller.stop();
});

test('a long frame is not a lost print, a real loss still is', async t => {
  const env = environment(t); await env.controller.start();
  const c = env.log.controllers[0];
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  await waitMs(260); c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update(); env.controller.update();
  await waitMs(800);                                              // the page stalled for 0.8 s: no updates, no recogniser events
  env.controller.update();
  assert.equal(env.states.at(-1).state, 'tracking', 'still tracking after the stall');
  for (let i = 0; i < 8; i++) { await waitMs(100); env.controller.update(); }   // steady frames with no recogniser events
  assert.equal(env.states.at(-1).state, 'lost', 'a genuine loss is still reported');
  env.controller.stop();
});


// --- touch gestures ---------------------------------------------------------------------------------------------------------------------------
async function recognised(t, placement) {
  const env = environment(t, { placement: { layout: 'flat', scale: 1, ...placement } });
  await env.controller.start();
  env.log.controllers[0].emit({ type: 'updateMatrix', worldMatrix: overhead(30) });
  env.controller.update(); await waitMs(30); env.controller.update();
  assert.equal(env.park.root.visible, true);
  const [x, y, w, h] = env.log.viewports.at(-1);
  env.centre = { x: x + w / 2, y: 844 - (y + h / 2) };                       // where the park centre is on the screen
  return env;
}

test('one finger drag turns the model about its vertical axis, in the direction of the finger, and is saved when the finger lifts', async t => {
  const env = await recognised(t);
  const { canvas, centre } = env;
  canvas.touch('pointerdown', 1, centre.x + 60, centre.y);
  canvas.touch('pointermove', 1, centre.x + 60, centre.y - 10);       // 10 px: past the slop
  canvas.touch('pointermove', 1, centre.x + 60, centre.y - 40);       // right of the centre, moving up the screen: counter-clockwise seen from above
  const spun = env.controller.placement.spin;
  assert.ok(spun > 0.02 && spun < Math.PI, `spin after dragging up on the right: ${spun}`);
  assert.ok(env.changes.length >= 2, 'the panel is told about every change');
  const up = env.controller.placement.spin;
  canvas.touch('pointerup', 1, centre.x + 60, centre.y - 40);
  assert.equal(env.controller.placement.spin, up);
  canvas.touch('pointerdown', 1, centre.x - 60, centre.y);              // left of the centre, moving up: clockwise, the model turns back
  canvas.touch('pointermove', 1, centre.x - 60, centre.y - 12);
  canvas.touch('pointermove', 1, centre.x - 60, centre.y - 40);
  assert.ok(env.controller.placement.spin < up, 'dragging up on the left turns the other way');
  canvas.touch('pointerup', 1, centre.x - 60, centre.y - 40);
});

test('pinching with two fingers resizes the model within its limits', async t => {
  const env = await recognised(t, { scale: 2 });
  const { canvas, centre } = env;
  canvas.touch('pointerdown', 1, centre.x - 40, centre.y); canvas.touch('pointerdown', 2, centre.x + 40, centre.y);
  canvas.touch('pointermove', 2, centre.x + 80, centre.y);               // fingers 80 -> 120 apart: 1.5x
  assert.ok(Math.abs(env.controller.placement.scale - 3) < 0.05, `scale ${env.controller.placement.scale}`);
  assert.ok(Math.abs(env.controller.placement.spin) < 1e-6, 'a straight pinch does not turn the model');
  for (let i = 0; i < 12; i++) { canvas.touch('pointermove', 2, centre.x + 80 + 60 * (i + 1), centre.y); }
  assert.equal(env.controller.placement.scale, 8, 'the largest size is 8x');
  canvas.touch('pointerup', 2, 0, 0); canvas.touch('pointerup', 1, 0, 0);
  canvas.touch('pointerdown', 1, centre.x - 40, centre.y); canvas.touch('pointerdown', 2, centre.x + 40, centre.y);
  for (let i = 0; i < 12; i++) { canvas.touch('pointermove', 2, centre.x + 40 - 6 * (i + 1), centre.y); }
  assert.ok(env.controller.placement.scale >= 0.5 && env.controller.placement.scale < 8, 'pinching in makes it smaller, never below 0.5x');
});

test('a tap, or touching before the model is recognised, changes nothing', async t => {
  const early = environment(t); await early.controller.start();
  early.canvas.touch('pointerdown', 1, 100, 400); early.canvas.touch('pointermove', 1, 200, 400); early.canvas.touch('pointerup', 1, 200, 400);
  assert.equal(early.controller.placement.spin, 0, 'nothing is shown yet, so there is nothing to turn');
  early.controller.stop();
  const env = await recognised(t);
  env.canvas.touch('pointerdown', 1, env.centre.x + 30, env.centre.y); env.canvas.touch('pointermove', 1, env.centre.x + 33, env.centre.y + 2); env.canvas.touch('pointerup', 1, env.centre.x + 33, env.centre.y + 2);
  assert.equal(env.controller.placement.spin, 0); assert.equal(env.changes.length, 0);
});

test('stopping AR removes the touch handlers', async t => {
  const env = await recognised(t);
  assert.ok(env.canvas.listenerCount() >= 4);
  env.controller.stop();
  assert.equal(env.canvas.listenerCount(), 0);
});

test('the steadiness setting is kept, applied to the filter and validated', async t => {
  const env = environment(t);
  assert.equal(env.controller.steadiness, 'steady', 'the model is shown large, so the steadiest smoothing is the default');
  assert.equal(env.controller.setSteadiness('balanced'), 'balanced');
  assert.equal(env.controller.setSteadiness('steady'), 'steady');
  assert.equal(env.controller.setSteadiness('nonsense'), 'steady');
  assert.equal(env.controller.steadiness, 'steady');
});

test('a short loss (tilting the phone away and back) does not rebuild the model; it fades back in', async t => {
  const env = environment(t); await env.controller.start();                       // default: the build-up replays only after several seconds
  const c = env.log.controllers[0];
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  await waitMs(260); c.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  const armsBefore = env.log.reveal.length, introsBefore = env.log.intro;
  c.emit({ type: 'updateMatrix', worldMatrix: null });
  env.controller.update(); await waitMs(1300); for (let i = 0; i < 20; i++) { env.controller.update(); await waitMs(20); }
  assert.equal(env.park.root.visible, false, 'the model has faded out');
  assert.equal(env.log.reveal.length, armsBefore, 'but it is not reset to nothing');
  c.emit({ type: 'updateMatrix', worldMatrix: overhead(34) }); env.controller.update(); await waitMs(300); env.controller.update();
  assert.equal(env.park.root.visible, true);
  assert.equal(env.log.intro, introsBefore, 'the build-up sequence does not play again');
  env.controller.stop();
});

test('the engine is built while the camera is still being asked for, and used as it is when the frame size matches', async t => {
  let allow; const permission = new Promise(r => { allow = r; });
  const env = environment(t, { getUserMedia: async () => { await permission; const track = { stops: 0, stop() { this.stops++; } }; env.log.tracks.push(track); return { getTracks: () => [track] }; } });
  const starting = env.controller.start();
  await waitMs(10);
  assert.equal(env.log.controllers.length, 1, 'built during the permission prompt');
  const c = env.log.controllers[0];
  assert.ok(c.dummy && c.dummy !== c.processed, 'kernels were warmed on a stand-in frame');
  assert.equal(env.log.targets.length, 1);
  allow();
  assert.equal((await starting).active, true);
  assert.equal(env.log.controllers.length, 1, 'the same engine is used');
  assert.equal(c.processed !== null, true);
  assert.equal(env.controller.diagnostics.timings.engineReused, true);
  assert.equal(c.disposed, false);
  env.controller.stop();
});

test('a camera frame size other than the expected one: the prepared engine is dropped and one for the real size is made', async t => {
  const env = environment(t, { size: [960, 1280] });
  await env.controller.start();
  assert.equal(env.log.controllers.length, 2);
  assert.equal(env.log.controllers[0].disposed, true);
  const c = env.log.controllers[1];
  assert.equal(c.options.inputWidth, 540); assert.equal(c.options.inputHeight, 720);
  assert.ok(c.processed && c.dummy === c.processed, 'warmed on the real camera image');
  assert.equal(env.controller.diagnostics.timings.engineReused, false);
  assert.deepEqual(c.projectionAtTargets, c.projectionTransform);
  assert.deepEqual(c.projectionTransform, [[0.75 * 720, 0, 270], [0, 0.75 * 720, 360], [0, 0, 1]]);
  env.controller.stop();
});

test('the analysis frame size is remembered, so the next start prepares the right engine at once', async t => {
  const storage = new Map();
  const env = environment(t, { size: [960, 1280], storage });
  await env.controller.start(); env.controller.stop();
  assert.equal(storage.get('bumblebee-analysis-size-v1'), '540x720');
  assert.equal(env.log.controllers.length, 2, 'first time: expected a landscape frame, got a portrait one');
  await env.controller.start();
  assert.equal(env.log.controllers.length, 3, 'one more engine, and it is the right one at once');
  assert.equal(env.log.controllers[2].options.inputWidth, 540);
  assert.equal(env.controller.diagnostics.timings.engineReused, true);
  env.controller.stop();
});

test('prime() prepares one engine ahead of the tap, however often it is called, and start() uses it', async t => {
  const env = environment(t);
  assert.equal(env.controller.prime(), true); env.controller.prime();
  await waitMs(10);
  assert.equal(env.log.controllers.length, 1);
  await env.controller.start();
  assert.equal(env.log.controllers.length, 1);
  assert.equal(env.controller.diagnostics.timings.engineReused, true);
  env.controller.stop();
  assert.equal(await env.controller.preload(), true);
});

test('a failure to load the recogniser is reported, and the next start tries again', async t => {
  let calls = 0;
  const env = environment(t, { loadLibrary: async () => { calls++; if (calls === 1) throw new Error('offline'); return env.library; } });
  await assert.rejects(env.controller.start(), /offline|recogni|could not/i);
  assert.equal(env.controller.isStarting, false);
  assert.equal((await env.controller.start()).active, true);
  assert.equal(calls, 2);
  env.controller.stop();
});

// ---- steep viewing angles: the recogniser with pre-warped copies of the model photo, built only when the model has been missing for a while ----------

test('steep-angle recognition: not built while the model is found, built once it has been missing for a while, then swapped in for good', async t => {
  const env = environment(t, { upgradeAfterMs: 120 }); await env.controller.start();
  const first = env.log.controllers[0];
  for (let i = 0; i < 10; i++) { first.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update(); await waitMs(25); }
  assert.equal(env.log.controllers.length, 1, 'the model is being followed: nothing to improve');
  assert.equal(env.controller.diagnostics.steep, false);
  await waitMs(520); for (let i = 0; i < 6; i++) { env.controller.update(); await waitMs(30); }       // the model is gone and does not come back
  await waitMs(30);
  assert.equal(env.log.controllers.length, 2, 'a second recogniser, with the copies, was made');
  assert.equal(env.log.targets.length, 2); assert.equal(env.log.targets[1].byteLength, 16, 'from the steep-angle target file');
  const second = env.log.controllers[1];
  assert.equal(second.projectionAtTargets && second.projectionAtTargets[0][0], 0.75 * 720, 'same real focal length, set before the targets');
  assert.ok(second.dummy, 'warmed up'); assert.equal(second.processed, first.processed, 'working on the same camera video');
  assert.equal(first.stopped, true, 'the old one was told to stop');
  assert.equal(env.controller.diagnostics.steep, true);
  for (let i = 0; i < 12; i++) { env.controller.update(); await waitMs(30); }
  assert.equal(env.log.controllers.length, 2, 'built once');
  first.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  assert.notEqual(env.states.at(-1).state, 'tracking', 'what the replaced recogniser still reports is ignored');
  second.emit({ type: 'updateMatrix', worldMatrix: overhead(30) }); env.controller.update();
  assert.equal(env.states.at(-1).state, 'tracking', 'the new one drives the park');
  env.controller.stop();
  await waitMs(1600);
  assert.equal(first.disposed, true, 'the old recogniser is released once its last frame is done');
  assert.equal(second.disposed, true);
});

test('steep-angle recognition: a failure to build it leaves the photos-only recogniser running, and a later stretch of searching tries again', async t => {
  let failing = true, calls = 0;
  let env;
  env = environment(t, {
    upgradeAfterMs: 60,
    loadLibrary: async () => { calls++; if (calls > 1 && failing) throw new Error('could not load'); return env.library; },
  });
  await env.controller.start();
  for (let i = 0; i < 8; i++) { env.controller.update(); await waitMs(25); }
  assert.equal(env.log.controllers.length, 1, 'the failed upgrade changed nothing');
  assert.equal(env.controller.diagnostics.steep, false);
  failing = false;
  for (let i = 0; i < 8; i++) { env.controller.update(); await waitMs(25); }
  assert.equal(env.log.controllers.length, 2, 'the next attempt worked');
  env.controller.stop();
});

test('a match against a pre-warped copy becomes the model itself: same pose, handed to the tracker of the photo the copy was made from', async t => {
  // Three photos (targets 0-2) and two copies (targets 3-4). The copy is its photo at half size: copy px = 0.5 x photo px.
  // MindAR's pose of the copy then has its translation halved (same picture, half the units).
  const scale = 0.5;
  const copies = [{ tilt: 60, T: [[scale, 0, 0], [0, scale, 0], [0, 0, 1]], height: 375, source: 0 }, { tilt: -60, T: [[scale, 0, 0], [0, scale, 0], [0, 0, 1]], height: 375, source: 1 }];
  const env = environment(t, { upgradeAfterMs: 20, steepCopies: copies, steepOriginals: 3 }); await env.controller.start();
  for (let i = 0; i < 6; i++) { env.controller.update(); await waitMs(15); }
  await waitMs(20);
  const steepEngine = env.log.controllers[1]; assert.ok(steepEngine, 'the steep recogniser exists');
  const a = 50 * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a), b = 12 * Math.PI / 180, cb = Math.cos(b), sb = Math.sin(b);
  // R = Rx(a) Rz(b): a model pitched 50° and turned a little; t in target pixels
  const R = [[cb, -sb, 0], [ca * sb, ca * cb, -sa], [sa * sb, sa * cb, ca]], t3 = [40, -30, 1500];
  const modelPose = R.map((row, i) => [...row, t3[i]]);
  const copyPose = R.map((row, i) => [...row, t3[i] * scale]);
  const same = (got, want) => got.forEach((row, i) => row.forEach((v, j) => assert.ok(Math.abs(v - want[i][j]) < 1e-6 * Math.max(1, Math.abs(want[i][j])), `pose [${i}][${j}] ${v} vs ${want[i][j]}`)));
  steepEngine.nextMatch = { targetIndex: 3, modelViewTransform: copyPose };
  let found = await steepEngine._detectAndMatch(null, [0, 1, 2, 3, 4]);
  assert.equal(found.targetIndex, 0, 'copy 3 came from photo 0');
  same(found.modelViewTransform, modelPose);
  steepEngine.nextMatch = { targetIndex: 4, modelViewTransform: copyPose };
  found = await steepEngine._detectAndMatch(null, [0, 1, 2, 3, 4]);
  assert.equal(found.targetIndex, 1, 'copy 4 came from photo 1');
  same(found.modelViewTransform, modelPose);
  assert.equal(env.controller.diagnostics.steepMatches, 2);
  for (const index of [0, 1, 2]) {
    steepEngine.nextMatch = { targetIndex: index, modelViewTransform: modelPose };
    assert.deepEqual(await steepEngine._detectAndMatch(null, [0, 1, 2, 3, 4]), { targetIndex: index, modelViewTransform: modelPose }, `a match of photo ${index} itself passes through untouched`);
  }
  steepEngine.nextMatch = { targetIndex: -1, modelViewTransform: null };
  assert.equal((await steepEngine._detectAndMatch(null, [0, 1, 2, 3, 4])).targetIndex, -1, 'no match stays no match');
  env.controller.stop();
});

// ---- the phone's motion sensor, combined with the picture ----

function fakeSensor({ live = true, state = 'live' } = {}) {
  return {
    state, live, requests: 0, stops: 0, turning: 0, orientation: new Quaternion(),
    async request() { this.requests++; return this.state; },
    stop() { this.stops++; },
    isLive() { return this.live; },
    sample(t, out) { return out.copy(this.orientation); },
    rate() { return this.turning; },
  };
}

/** Recognised, with enough measurements for the anchor to have settled; `jitter` (cm) is the recogniser's noise. */
async function anchored(t, { sensor = fakeSensor(), jitter = 0, ...options } = {}) {
  const env = environment(t, { orientationSensor: sensor, placement: { layout: 'flat', scale: 1 }, ...options });
  await env.controller.start();
  const c = env.log.controllers[0];
  env.sensor = sensor; env.emitAt = cm => { c.emit({ type: 'updateMatrix', worldMatrix: overhead(cm) }); env.controller.update(); };
  for (let i = 0; i < 14; i++) { env.emitAt(30 + (i % 2 ? jitter : -jitter)); await waitMs(18); }
  await waitMs(30); env.emitAt(30);
  return env;
}
const travel = (env, jitter, count) => {
  const e = env.park.root.matrix.elements; let last = e[14], total = 0;
  return (async () => { for (let i = 0; i < count; i++) { env.emitAt(30 + (i % 2 ? jitter : -jitter)); await waitMs(16); total += Math.abs(env.park.root.matrix.elements[14] - last); last = env.park.root.matrix.elements[14]; } return total / count; })();
};

test('motion sensor: asked for inside the tap, before anything is awaited, and released on stop', async t => {
  const sensor = fakeSensor(), env = environment(t, { orientationSensor: sensor });
  const started = env.controller.start();
  assert.equal(sensor.requests, 1, 'iPhone only shows its permission question inside the tap, so it is asked for synchronously');
  await started;
  env.controller.stop();
  assert.ok(sensor.stops >= 1, 'listening to the sensor stops with the camera');
});

test('motion sensor: once settled the model is drawn from the anchor, so the recogniser\'s noise no longer moves it', async t => {
  const env = await anchored(t, { jitter: .6 });
  assert.equal(env.controller.diagnostics.gyro.used, true);
  assert.equal(env.controller.diagnostics.gyro.state, 'locked');
  const gyroTravel = await travel(env, .6, 40);
  const plain = await anchored(t, { gyro: false, jitter: .6 });
  const pictureTravel = await travel(plain, .6, 40);
  assert.equal(plain.controller.diagnostics.gyro.used, false);
  assert.ok(gyroTravel < pictureTravel * .5, `model moves ${gyroTravel.toFixed(3)} cm per frame with the sensor vs ${pictureTravel.toFixed(3)} cm with the picture alone`);
  env.controller.stop(); plain.controller.stop();
});

test('motion sensor: the model stays where it is for a few seconds when the print leaves the picture, then it is lost', async t => {
  const env = await anchored(t, { anchorOptions: { holdMs: 900 } });
  const c = env.log.controllers[0], z = () => env.park.root.matrix.elements[14];
  const before = z();
  c.emit({ type: 'updateMatrix', worldMatrix: null });
  await waitMs(600); env.controller.update();
  assert.equal(env.states.at(-1).state, 'tracking', 'without the sensor this is "lost" after half a second');
  assert.equal(env.park.root.visible, true); assert.ok(Math.abs(z() - before) < .5, `it did not move: ${before.toFixed(2)} -> ${z().toFixed(2)}`);
  await waitMs(500); env.controller.update();
  assert.equal(env.states.at(-1).state, 'lost', 'the hold has a limit');
  env.emitAt(32);
  assert.equal(env.states.at(-1).state, 'tracking', 'and the picture brings it back');
  env.controller.stop();
});

test('motion sensor: a phone that is turned so the sensor is not live is simply the picture alone, as before', async t => {
  const sensor = fakeSensor({ live: false, state: 'listening' });
  const env = await anchored(t, { sensor });
  assert.equal(env.controller.diagnostics.gyro.used, false);
  assert.equal(env.park.root.visible, true, 'the model still follows the picture');
  env.log.controllers[0].emit({ type: 'updateMatrix', worldMatrix: null });
  await waitMs(520); env.controller.update();
  assert.equal(env.states.at(-1).state, 'lost', 'nothing is held without a live sensor');
  env.controller.stop();
});

test('motion sensor: a refusal is explained in the status line, a working sensor adds nothing', async t => {
  const denied = fakeSensor({ live: false, state: 'denied' }), a = await anchored(t, { sensor: denied });
  assert.match(a.states.at(-1).message, /Motion & Orientation/);
  const ok = await anchored(t);
  assert.doesNotMatch(ok.states.at(-1).message, /Motion & Orientation/);
  a.controller.stop(); ok.controller.stop();
});

test('motion sensor: pinch and finger turning still work on top of the anchored model', async t => {
  const env = await anchored(t, { placement: { layout: 'flat', scale: 2 } });
  env.emitAt(30);
  const [x, y, w, h] = env.log.viewports.at(-1), centre = { x: x + w / 2, y: 844 - (y + h / 2) };
  const width = () => Math.hypot(...[0, 1, 2].map(i => env.park.root.matrix.elements[i]));
  const before = width();
  env.canvas.touch('pointerdown', 1, centre.x - 40, centre.y); env.canvas.touch('pointerdown', 2, centre.x + 40, centre.y);
  env.canvas.touch('pointermove', 2, centre.x + 80, centre.y);
  env.emitAt(30);
  assert.ok(Math.abs(env.controller.placement.scale - 3) < .05, `scale ${env.controller.placement.scale}`);
  assert.ok(width() > before * 1.3, `drawn size ${before.toFixed(2)} -> ${width().toFixed(2)}`);
  env.canvas.touch('pointerup', 2, 0, 0); env.canvas.touch('pointerup', 1, 0, 0);
  env.canvas.touch('pointerdown', 1, centre.x + 60, centre.y); env.canvas.touch('pointermove', 1, centre.x + 60, centre.y - 10); env.canvas.touch('pointermove', 1, centre.x + 60, centre.y - 40);
  assert.ok(env.controller.placement.spin > .02, `spin ${env.controller.placement.spin}`);
  env.controller.stop();
});

test('motion sensor: it can be switched off (the picture alone) and on again', async t => {
  const env = await anchored(t);
  assert.equal(env.controller.gyroEnabled, true);
  assert.equal(env.controller.setGyro(false), false); env.emitAt(30);
  assert.equal(env.controller.diagnostics.gyro.used, false);
  const requests = env.sensor.requests;
  assert.equal(env.controller.setGyro(true), true);
  assert.equal(env.sensor.requests, requests + 1, 'switching on while running asks again');
  env.controller.stop();
  const off = environment(t, { orientationSensor: fakeSensor(), gyro: false });
  await off.controller.start();
  assert.equal(off.controller.gyroEnabled, false); assert.equal(off.controller.diagnostics.gyro.used, false);
  assert.equal(off.sensor ?? null, null);
  off.controller.stop();
});
