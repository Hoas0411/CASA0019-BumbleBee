import test from 'node:test';
import assert from 'node:assert/strict';
import { Euler, Quaternion, Vector3 } from 'three';
import { deviceQuaternion, createOrientationSensor } from '../src/orientation.js';

const DEG = Math.PI / 180;
const forward = q => new Vector3(0, 0, -1).applyQuaternion(q);          // where the rear camera looks
const upward = q => new Vector3(0, 1, 0).applyQuaternion(q);            // the top of the camera picture
const near = (a, b, message) => assert.ok(a.distanceTo(b) < 1e-9, `${message}: ${a.toArray().map(n => n.toFixed(3))} vs ${b.toArray().map(n => n.toFixed(3))}`);

// World axes of the sensor: x east, y north, z up (W3C DeviceOrientation).
test('device angles give the camera direction a browser promises', () => {
  near(forward(deviceQuaternion(0, 0, 0)), new Vector3(0, 0, -1), 'flat on a table the camera looks at the floor');
  near(forward(deviceQuaternion(0, 90, 0)), new Vector3(0, 1, 0), 'held upright with alpha 0 it looks north');
  near(upward(deviceQuaternion(0, 90, 0)), new Vector3(0, 0, 1), 'and the top of the picture is up');
  near(forward(deviceQuaternion(90, 90, 0)), new Vector3(-1, 0, 0), 'turning anticlockwise by alpha 90 it looks west');
  near(forward(deviceQuaternion(0, 90, 30)), new Vector3(-Math.sin(30 * DEG), Math.cos(30 * DEG), 0), 'gamma tilts the right side down: the camera swings to the left');
  near(forward(deviceQuaternion(0, 45, 0)), new Vector3(0, Math.SQRT1_2, -Math.SQRT1_2), 'tilted 45 degrees it looks half down');
});

test('a landscape screen turns the picture: the top of the picture is the device\'s side', () => {
  near(upward(deviceQuaternion(0, 90, 0, 90)), new Vector3(1, 0, 0), 'screen angle 90 (anticlockwise landscape): the picture\'s top is the device\'s right edge');
  near(upward(deviceQuaternion(0, 90, 0, 270)), new Vector3(-1, 0, 0), 'screen angle 270: the left edge');
  near(forward(deviceQuaternion(0, 90, 0, 90)), forward(deviceQuaternion(0, 90, 0, 0)), 'the camera still looks the same way');
});

test('the angles round-trip: any orientation survives the Euler form a browser reports', () => {
  let seed = 5; const random = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 200; i++) {
    const q = new Quaternion().setFromEuler(new Euler((random() - .5) * 3, (random() - .5) * 3, random() * 6, 'XYZ')).normalize();
    const e = new Euler().setFromQuaternion(q, 'ZXY');
    const back = deviceQuaternion(e.z / DEG, e.x / DEG, e.y / DEG);
    assert.ok(back.angleTo(q) < 1e-6, `orientation ${i}: ${back.angleTo(q)}`);
  }
});

function fakeWindow({ permission, angle = 0 } = {}) {
  const handlers = new Set();
  const Event = function DeviceOrientationEvent() {};
  if (permission !== undefined) Event.requestPermission = typeof permission === 'function' ? permission : async () => permission;
  return { DeviceOrientationEvent: Event, screen: { orientation: { angle } }, addEventListener: (type, fn) => { if (type === 'deviceorientation') handlers.add(fn); }, removeEventListener: (type, fn) => handlers.delete(fn), emit: event => handlers.forEach(fn => fn(event)), handlers };
}

test('permission: Android style starts listening at once, iOS style waits for the answer, a refusal or a missing sensor is reported', async () => {
  let win = fakeWindow(), sensor = createOrientationSensor({ win });
  assert.equal(sensor.state, 'idle');
  assert.equal(await sensor.request(), 'listening'); assert.equal(win.handlers.size, 1);
  sensor.stop(); assert.equal(win.handlers.size, 0); assert.equal(sensor.state, 'idle');

  win = fakeWindow({ permission: 'granted' }); sensor = createOrientationSensor({ win });
  assert.equal(await sensor.request(), 'listening'); assert.equal(win.handlers.size, 1);

  win = fakeWindow({ permission: 'denied' }); sensor = createOrientationSensor({ win });
  assert.equal(await sensor.request(), 'denied'); assert.equal(win.handlers.size, 0, 'nothing is listened to without permission');
  win.emit({ alpha: 1, beta: 2, gamma: 3 }); assert.equal(sensor.isLive(), false);

  win = fakeWindow({ permission: async () => { throw new Error('needs a tap'); } }); sensor = createOrientationSensor({ win });
  assert.equal(await sensor.request(), 'denied');

  sensor = createOrientationSensor({ win: { addEventListener() {} } });          // a browser without the event (desktop Node here)
  assert.equal(await sensor.request(), 'unsupported'); assert.equal(sensor.isLive(), false); assert.equal(sensor.sample(0), null);
});

test('readings: empty desktop events are ignored, samples are blended in time, liveness and turning rate follow the clock', async () => {
  const win = fakeWindow(); let clock = 0;
  const sensor = createOrientationSensor({ win, now: () => clock });
  await sensor.request();
  win.emit({ alpha: null, beta: null, gamma: null });
  assert.equal(sensor.readings, 0); assert.equal(sensor.isLive(), false);
  // turning about the vertical by 90 degrees per second, a reading every 1/60 s
  for (let i = 0; i <= 60; i++) { clock = i * 1000 / 60; win.emit({ alpha: (90 * i / 60) % 360, beta: 90, gamma: 0 }); }
  assert.equal(sensor.state, 'live'); assert.ok(sensor.isLive(clock));
  assert.ok(Math.abs(sensor.rate(clock) - 90) < 1, `rate ${sensor.rate(clock)}`);
  const half = sensor.sample(500), expected = deviceQuaternion(45, 90, 0);
  assert.ok(half.angleTo(expected) < 1e-3, 'between two readings the orientation is blended');
  assert.ok(sensor.sample(5000).angleTo(deviceQuaternion(90, 90, 0)) < 1e-9, 'after the newest reading it holds the newest');
  assert.ok(sensor.sample(-5000).angleTo(deviceQuaternion(0, 90, 0)) < 1e-9, 'before the oldest it holds the oldest');
  assert.equal(sensor.isLive(clock + 1000), false, 'no readings for a second: not live');
});

test('a reading across the 0/360 degree seam does not make the orientation jump', async () => {
  const win = fakeWindow(); let clock = 0;
  const sensor = createOrientationSensor({ win, now: () => clock });
  await sensor.request();
  for (const alpha of [358, 359, 0, 1, 2]) { win.emit({ alpha, beta: 60, gamma: 0 }); clock += 16; }
  assert.ok(sensor.rate(clock - 16) < 70, `rate ${sensor.rate(clock - 16)} deg/s: one degree per reading is about 60 deg/s, not 360`);
});

test('the screen angle is read at every reading, so turning the phone to landscape changes the camera frame', async () => {
  const win = fakeWindow({ angle: 0 }); let clock = 0;
  const sensor = createOrientationSensor({ win, now: () => clock });
  await sensor.request();
  win.emit({ alpha: 0, beta: 90, gamma: 0 }); clock = 100;
  win.screen.orientation.angle = 90; win.emit({ alpha: 0, beta: 90, gamma: 0 });
  near(upward(sensor.sample(100)), new Vector3(1, 0, 0), 'after the turn');
  near(upward(sensor.sample(0)), new Vector3(0, 0, 1), 'before the turn');
});
