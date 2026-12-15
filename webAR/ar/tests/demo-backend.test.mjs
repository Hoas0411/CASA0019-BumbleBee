import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDemoBackend } from '../../public/js/demoBackend.js';
import { buildDemoModel } from '../../../tools/build-static.mjs';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const seeded = (seed = 3) => () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296);
const make = (options = {}) => { const packets = []; return { packets, demo: createDemoBackend({ random: seeded(), onPacket: p => packets.push(p), ...options }) }; };

test('the in-page scoring model is the backend\'s own code: demoModel.js matches ingestion/server.js', () => {
  assert.equal(fs.readFileSync(path.join(repo, 'webAR/public/js/demoModel.js'), 'utf8'), buildDemoModel(),
    'ingestion/server.js changed: run `node tools/build-static.mjs` to bring the static site up to date');
});

test('a fresh page starts with a full chart history and a current state, before any tick', () => {
  const { demo, packets } = make();
  const history = demo.history();
  assert.equal(history.count, 40); assert.equal(history.points.length, 40); assert.equal(packets.length, 0, 'the earlier readings are not announced as new');
  const ts = history.points.map(p => Date.parse(p.t));
  assert.ok(ts.every((t, i) => i === 0 || t > ts[i - 1]), 'in time order'); assert.ok(Date.now() - ts.at(-1) < 5000, 'ending now');
  for (const key of ['score', 'temp_c', 'wind_ms', 'rain_mm_h', 'uv_index', 'humidity_pct', 'sim_hour']) assert.ok(history.points.every(p => Number.isFinite(p[key])), key);
  const latest = demo.latest;
  assert.ok(latest.foraging.score >= 0 && latest.foraging.score <= 100); assert.ok(latest.ar_directives); assert.equal(latest.control.mode, 'synthetic');
  assert.ok(Number.isFinite(latest.weather.wind_dir_deg), 'the wind direction is a real number');
});

test('ticks advance the simulated day and are announced; pausing stops them', async () => {
  const { demo, packets } = make();
  const hour = demo.latest.ar_context.sim_hour;
  demo.tick(); demo.tick();
  assert.equal(packets.length, 2);
  assert.ok(Math.abs(((packets[1].ar_context.sim_hour - hour + 24) % 24) - 0.5) < 1e-6, 'a quarter of an hour per tick');
  const before = demo.history().count;
  await demo.control({ paused: true });
  assert.equal(packets.length, 3, 'the new state (paused) is announced once');
  assert.equal(packets.at(-1).control.paused, true);
  assert.equal(demo.tick(), null); assert.equal(packets.length, 3, 'and then the ticks stop');
  assert.equal(demo.history().count, before, 'pausing adds no chart point');
  await demo.control({ paused: false }); assert.ok(demo.tick(), 'play again');
});

test('scenario buttons: the preset is shown at once, with its score, and ticks stop overwriting it', async () => {
  const { demo, packets } = make();
  const optimal = await demo.control({ scenario: 'spring_optimal' }), winter = await demo.control({ scenario: 'december_winter' });
  assert.equal(optimal.control.scenario, 'spring_optimal'); assert.equal(winter.control.scenario, 'december_winter');
  assert.ok(optimal.foraging.score > 85, `spring ${optimal.foraging.score}`); assert.ok(winter.foraging.score < 30, `winter ${winter.foraging.score}`);
  assert.equal(packets.at(-1), winter);
  assert.equal(demo.tick(), null, 'a scenario holds until "Replay" is pressed');
  const replay = await demo.control({ mode: 'synthetic' });
  assert.equal(replay.control.mode, 'synthetic'); assert.ok(demo.tick(), 'the generator runs again');
  assert.equal((await demo.control({ scenario: 'nonsense' })).control.scenario, 'spring_meadow_cycle', 'an unknown scenario is ignored');
});

test('the time slider: any hour of the day, clamped, runs paused, and day and night differ', async () => {
  const { demo } = make();
  const noon = await demo.control({ sim_hour: 13 }), night = await demo.control({ sim_hour: 2 });
  assert.equal(noon.ar_context.sim_hour, 13); assert.equal(noon.control.paused, true); assert.equal(demo.runtime.scenario, 'time_scrub');
  assert.ok(noon.weather.uv_index > 3 && night.weather.uv_index === 0, `UV ${noon.weather.uv_index} at 13:00, ${night.weather.uv_index} at 02:00`);
  assert.ok(noon.foraging.score > night.foraging.score, 'bees forage by day');
  assert.equal((await demo.control({ sim_hour: 99 })).ar_context.sim_hour, 23.95);
  assert.equal((await demo.control({ sim_hour: 'abc' })).ar_context.sim_hour, 23.95, 'nonsense leaves the state as it was');
});

test('what-if weather from the AR controls changes the score; planters switch the flowers on and off', async () => {
  const { demo } = make();
  const calm = await demo.control({ weather: { temp_c: 20, wind_ms: 1, rain_mm_h: 0, uv_index: 5 }, sim_hour: 12 });
  const storm = await demo.control({ weather: { temp_c: 6, wind_ms: 12, rain_mm_h: 5 } });
  assert.equal(storm.control.mode, 'what_if'); assert.ok(calm.foraging.score > storm.foraging.score + 40, `${calm.foraging.score} vs ${storm.foraging.score}`);
  const flowers = packet => JSON.stringify(packet.ar_directives);
  const withDaisy = flowers(demo.latest);
  const off = await demo.control({ event: 'planter_updated', species: 'daisy', active: false });
  assert.notEqual(flowers(off), withDaisy, 'the directives change when a planter is removed'); assert.equal(demo.runtime.activePlanters.daisy, false);
  await demo.control({ event: 'planter_updated', species: 'tulip', active: false });
  assert.deepEqual(Object.keys(demo.runtime.activePlanters), ['daisy', 'buttercup', 'lavender'], 'an unknown species is ignored');
  assert.equal(await demo.control(null), demo.latest); assert.equal(await demo.control('x'), demo.latest);
});

test('live weather: asked from the browser (Open-Meteo), with the typed query; a failure keeps the cached values', async t => {
  const { demo } = make(), urls = [];
  const original = globalThis.fetch;
  t.after(() => { globalThis.fetch = original; });
  globalThis.fetch = async url => { urls.push(String(url)); return { ok: true, json: async () => ({ current: { temperature_2m: 17.5, relative_humidity_2m: 61, precipitation: 0, wind_speed_10m: 3.1, wind_gusts_10m: 5, wind_direction_10m: 250, cloud_cover: 40, uv_index: 4.2 } }) }; };
  const live = await demo.control({ mode: 'live_qeop' });
  assert.match(urls[0], /api\.open-meteo\.com\/v1\/forecast\?latitude=51\.5433&longitude=-0\.0166&current=temperature_2m,/, 'the query names its "current" fields');
  assert.equal(live.weather.temp_c, 17.5); assert.equal(live.weather.cloud_cover, 0.4); assert.equal(live.control.mode, 'live_qeop'); assert.equal(demo.tick(), null, 'the generator does not overwrite live weather');
  globalThis.fetch = async () => { throw new Error('offline'); };
  const failed = await demo.control({ mode: 'live_qeop' });
  assert.equal(failed.weather.temp_c, 17.5, 'the last live values are kept');
});

test('monitor: honest about running in the page, counts packets', async () => {
  const { demo } = make();
  demo.tick();
  const m = demo.monitor();
  assert.equal(m.demo, true); assert.equal(m.mqtt_connected, false); assert.equal(m.generator_online, true); assert.equal(m.packets_processed, 41);
  assert.equal(m.active_mode, 'synthetic'); assert.equal(m.history_points, 41); assert.deepEqual(m.active_planters, { daisy: true, buttercup: true, lavender: true });
});

test('start and stop run and clear the timers', async t => {
  const { demo, packets } = make({ tickMs: 20 });
  demo.start(); await new Promise(resolve => setTimeout(resolve, 130)); demo.stop();
  const n = packets.length; assert.ok(n >= 3 && n <= 8, `${n} ticks in 130 ms at 20 ms`);
  await new Promise(resolve => setTimeout(resolve, 80)); assert.equal(packets.length, n, 'stopped');
});
