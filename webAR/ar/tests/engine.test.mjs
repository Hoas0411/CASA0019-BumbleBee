import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, PATCHES, NEST } from '../src/engine.js';

function advance(sim, seconds, dt = 0.1) {
  for (let i = 0; i < Math.ceil(seconds / dt); i += 1) sim.tick(Math.min(dt, seconds - i * dt));
  return sim.getSnapshot();
}

function advanceUntil(sim, condition, seconds = 120) {
  for (let i = 0; i < seconds * 20; i += 1) {
    const state = sim.tick(0.05);
    if (condition(state)) return state;
  }
  assert.fail(`Condition was not reached within ${seconds} simulated seconds`);
}

test('a complete journey visits separated resources and returns to the nest', () => {
  const sim = createSimulation();
  const state = advance(sim, 45);
  assert.ok(state.trips >= 1);
  assert.deepEqual(state.previousTrip.visited, ['west', 'east']);
  assert.equal(state.previousTrip.visits, 2);
  assert.ok(state.previousTrip.distance > 0);
  assert.equal(state.previousTrip.distanceUnit, 'model-units');
  assert.deepEqual(state.patches.map(p => p.id), ['west', 'east']);
  assert.equal(state.hardware.connected, false);
});

test('pause freezes time, position, weather and trail, and stops actuator intent', () => {
  const sim = createSimulation();
  advance(sim, 7);
  sim.setWeather('rainy');
  sim.setPaused(true);
  const before = sim.getSnapshot();
  advance(sim, 10);
  const after = sim.getSnapshot();
  assert.equal(after.time, before.time);
  assert.deepEqual(after.bee, before.bee);
  assert.deepEqual(after.weatherMix, before.weatherMix);
  assert.deepEqual(after.trail, before.trail);
  assert.equal(after.hardware.state, 'idle');
  sim.setPaused(false);
  assert.ok(advance(sim, 1).time > before.time);
});

test('weather first blends visually, then affects behaviour without snapping position', () => {
  const sim = createSimulation();
  advance(sim, 5);
  const before = sim.getSnapshot();
  const changed = sim.setWeather('windy');
  assert.deepEqual(changed.bee, before.bee);
  assert.equal(changed.weatherAmount, before.weatherMix.wind);
  const early = advance(sim, 0.5);
  assert.ok(early.weatherMix.wind > before.weatherMix.wind);
  assert.ok(early.weatherMix.wind < 1);
  assert.equal(early.behaviour.wind, before.behaviour.wind);
  const later = advance(sim, 3);
  assert.ok(later.behaviour.wind > early.behaviour.wind);
});

test('removing a current target reselects a resource from the same continuous position', () => {
  const sim = createSimulation();
  const before = advance(sim, 2.4);
  assert.equal(before.targetId, 'west');
  const after = sim.setPatch('west', false);
  assert.equal(after.targetId, 'east');
  assert.equal(after.bee.x, before.bee.x);
  assert.equal(after.bee.y, before.bee.y);
  assert.equal(after.bee.z, before.bee.z);
  const next = sim.tick(0.016);
  assert.ok(Math.hypot(next.bee.x - after.bee.x, next.bee.y - after.bee.y, next.bee.z - after.bee.z) < 0.1);
});

test('all resources removed returns safely and restored resources restart activity', () => {
  const sim = createSimulation();
  advance(sim, 6);
  for (const patch of PATCHES) sim.setPatch(patch.id, false);
  const empty = advance(sim, 35);
  assert.equal(empty.bee.phase, 'resting');
  assert.equal(empty.bee.x, NEST.x);
  assert.equal(empty.bee.y, NEST.y);
  assert.equal(empty.bee.z, NEST.z);
  assert.equal(empty.activePatchCount, 0);
  const visits = empty.visits.east;
  sim.setPatch('east', true);
  const recovered = advance(sim, 35);
  assert.ok(recovered.visits.east > visits);
  assert.ok(recovered.trips > empty.trips);
});

test('rain remains active, with fewer departures over the same demonstration interval', () => {
  const sun = createSimulation();
  const rain = createSimulation();
  rain.setWeather('rainy');
  const a = advance(sun, 240);
  const b = advance(rain, 240);
  assert.ok(b.trips > 0, 'rain must not disable all foraging');
  assert.ok(b.trips < a.trips, `${b.trips} rain trips should be fewer than ${a.trips} sunny trips`);
});

test('reset clears the entire experiment and returns its initial defaults', () => {
  const sim = createSimulation();
  sim.setWeather('rainy');
  sim.setPatch('east', false);
  sim.setSpeed(2);
  advance(sim, 50);
  sim.setPaused(true);
  const reset = sim.reset();
  const initial = createSimulation().getSnapshot();
  assert.deepEqual(reset, initial);
});

test('snapshots cannot mutate internal state and subscriptions can be removed', () => {
  const sim = createSimulation();
  let notifications = 0;
  const unsubscribe = sim.subscribe(() => { notifications += 1; });
  const exposed = sim.getSnapshot();
  exposed.bee.x = 999;
  exposed.patches[0].active = false;
  exposed.weatherMix.rain = 1;
  exposed.visits.west = 999;
  assert.notEqual(sim.getSnapshot().bee.x, 999);
  assert.equal(sim.getSnapshot().patches[0].active, true);
  assert.equal(sim.getSnapshot().weatherMix.rain, 0);
  sim.tick(0.1);
  assert.equal(notifications, 2);
  unsubscribe();
  sim.tick(0.1);
  assert.equal(notifications, 2);
});

test('double speed changes elapsed demonstration time without changing reset defaults', () => {
  const sim = createSimulation();
  sim.setSpeed(2);
  advance(sim, 2);
  assert.ok(Math.abs(sim.getSnapshot().time - 4) < 1e-8);
  assert.throws(() => sim.setSpeed(0), RangeError);
  assert.throws(() => sim.setWeather('snow'), RangeError);
  assert.throws(() => sim.setPatch('unknown', true), RangeError);
});

test('trip records identify weather transitions and mid-trip resource changes for fair comparisons', () => {
  const sim = createSimulation();
  sim.setWeather('windy');
  advance(sim, 3);
  sim.setPatch('east', false);
  for (let i = 0; i < 800 && !sim.getSnapshot().previousTrip; i += 1) sim.tick(0.1);
  const first = sim.getSnapshot().previousTrip;
  assert.ok(first);
  assert.equal(first.weatherChanged, true, 'starting during a transition is a mixed-condition trip');
  assert.equal(first.patchesChanged, true);
  assert.deepEqual(first.patchesAtDeparture, ['west', 'east']);
  assert.deepEqual(first.patchesAtReturn, ['west']);
  first.patchesAtDeparture.push('tampered');
  assert.deepEqual(sim.getSnapshot().previousTrip.patchesAtDeparture, ['west', 'east']);
  const number = first.number;
  for (let i = 0; i < 800 && sim.getSnapshot().trips === number; i += 1) sim.tick(0.1);
  const next = sim.getSnapshot().previousTrip;
  assert.equal(next.weatherChanged, false);
  assert.equal(next.patchesChanged, false);
});

test('character states explain warm-up, wind correction and temporary rain shelter', () => {
  const sim = createSimulation();
  const warm = advance(sim, 1.5);
  assert.equal(warm.bee.action, 'warming');
  assert.equal(warm.character.action, 'warming');
  assert.match(warm.character.reason, /prepare/);
  sim.setWeather('windy');
  let correction;
  for (let i = 0; i < 500; i += 1) {
    const s = sim.tick(0.1);
    if (s.character.action === 'correcting') { correction = s; break; }
  }
  assert.ok(correction);
  assert.match(correction.character.reason, /Correcting/);
  sim.setWeather('rainy');
  let shelter;
  for (let i = 0; i < 800; i += 1) {
    const s = sim.tick(0.1);
    if (s.character.action === 'sheltering') { shelter = s; break; }
  }
  assert.ok(shelter, 'rain has a temporary pause near a visited flower');
  assert.equal(shelter.bee.phase, 'foraging', 'existing UI phase contract remains stable');
  assert.match(shelter.character.reason, /keep collecting/);
  assert.ok(shelter.character.energy >= 0 && shelter.character.energy <= 1);
  assert.equal(shelter.character.energyMeaning, 'narrative-only');
});

test('after-rain atmosphere is transition-only, bounded and pause-safe', () => {
  const sim = createSimulation();
  advance(sim, 20);
  assert.equal(sim.getSnapshot().atmosphere.afterRain, 0);
  sim.setWeather('windy'); advance(sim, 4); sim.setWeather('sunny');
  assert.equal(advance(sim, 3).atmosphere.afterRain, 0);
  sim.setWeather('rainy'); advance(sim, 4); sim.setWeather('sunny');
  const appearing = advance(sim, 1);
  assert.ok(appearing.atmosphere.afterRain > 0 && appearing.atmosphere.afterRain < 1);
  sim.setPaused(true);
  const frozen = advance(sim, 20);
  assert.deepEqual(frozen.atmosphere, appearing.atmosphere);
  assert.equal(frozen.character.energy, appearing.character.energy);
  sim.setPaused(false);
  const cleared = advance(sim, 12);
  assert.equal(cleared.atmosphere.afterRain, 0);
  assert.equal(sim.reset().atmosphere.wetness, 0);
});

test('comparison paths preserve travel endpoints, stay bounded and cannot mutate the engine', () => {
  const sim = createSimulation();
  sim.setWeather('windy');
  let result;
  for (let i = 0; i < 900; i += 1) {
    result = sim.tick(0.1);
    if (result.previousTrip) break;
  }
  const path = result.previousTrip.path;
  assert.ok(path.length > 10 && path.length <= 128);
  assert.deepEqual(path[0], NEST);
  assert.deepEqual(path.at(-1), NEST);
  assert.ok(path.every(p => Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z)));
  path[0].x = 999;
  assert.equal(sim.getSnapshot().previousTrip.path[0].x, NEST.x);
});

test('wind direction changes smoothly in motion and does not teleport the bee', () => {
  const sim = createSimulation();
  sim.setWeather('windy');
  advance(sim, 12);
  const before = sim.getSnapshot();
  const changed = sim.setWindDirection(180);
  assert.equal(changed.windDirection, 180);
  assert.deepEqual(changed.bee, before.bee);
  const moved = sim.tick(0.016);
  assert.ok(Math.hypot(moved.bee.x - before.bee.x, moved.bee.y - before.bee.y, moved.bee.z - before.bee.z) < 0.1);
  assert.equal(sim.setWindDirection(-90).windDirection, 270);
  assert.throws(() => sim.setWindDirection(NaN), RangeError);
});

test('departing from a visited flower is not described as leaving the nest', () => {
  const sim = createSimulation();
  let leavingFlower;
  for (let i = 0; i < 500; i += 1) {
    const s = sim.tick(0.05);
    if (s.bee.phase === 'departing' && s.visitedThisTrip.length) { leavingFlower = s; break; }
  }
  assert.ok(leavingFlower);
  assert.match(leavingFlower.character.label, /Leaving a flower/);
  assert.doesNotMatch(leavingFlower.character.label, /nest/);
});

test('trip comparison metadata retains the departure wind direction', () => {
  const sim = createSimulation();
  sim.setWindDirection(90);
  let s;
  for (let i = 0; i < 600; i += 1) { s = sim.tick(0.1); if (s.previousTrip) break; }
  assert.equal(s.previousTrip.windDirection, 90);
  sim.setWindDirection(90);
  assert.equal(sim.getSnapshot().windDirection, 90);
  assert.equal(sim.reset().windDirection, 0);
});

test('the two ground sites keep a two-box budget and extensions cannot exceed it', () => {
  // A test-only third resource verifies the budget guard without a production rooftop.
  const extra = { ...PATCHES[1], id: 'test-extra', label: 'Test flowers', active: false };
  const sim = createSimulation({ patches: [...PATCHES, extra] });
  assert.deepEqual(PATCHES.map(p => p.id), ['west', 'east']);
  assert.deepEqual(sim.getSnapshot().patches.filter(p => p.active).map(p => p.id), ['west', 'east']);
  assert.deepEqual([sim.getSnapshot().garden.used, sim.getSnapshot().garden.available], [2, 0]);
  const before = sim.getSnapshot();
  const blocked = sim.setPatch('test-extra', true);
  assert.equal(blocked.event.type, 'garden-limit');
  assert.match(blocked.event.title, /Both flower boxes/);
  assert.deepEqual(blocked.patches, before.patches);
  assert.equal(blocked.garden.used, blocked.garden.capacity);
  sim.setPatch('west', false);
  const moved = sim.setPatch('test-extra', true);
  assert.equal(moved.garden.used, 2);
  assert.equal(moved.patches.find(p => p.id === 'test-extra').active, true);
});

test('the garden mission closes west continuously and only a newly replanted, still-open visited site succeeds', () => {
  const sim = createSimulation();
  const flying = advance(sim, 2.4);
  const started = sim.startGardenMission();
  assert.equal(started.targetId, 'east');
  assert.equal(started.bee.x, flying.bee.x);
  assert.equal(started.bee.y, flying.bee.y);
  assert.equal(started.bee.z, flying.bee.z);
  assert.equal(started.garden.mission.closedPatchId, 'west');
  assert.equal(started.garden.available, 1);
  assert.equal(started.patches.find(p => p.id === 'east').active, true, 'existing Lavender stays planted');
  assert.match(started.garden.mission.resultText, /Lavender corner is already open.*remove.*replant/);
  assert.equal(sim.setPatch('west', true).event.type, 'garden-closed');
  const existing = advanceUntil(sim, s => s.visits.east > 0);
  assert.equal(existing.garden.mission.status, 'placing', 'a pre-existing flower box does not count as new planting');
  sim.setPatch('east', false); sim.setPatch('east', true);
  assert.equal(sim.getSnapshot().garden.mission.status, 'watching');
  sim.setPatch('east', false);
  const cancelled = advance(sim, 40);
  assert.equal(cancelled.garden.mission.status, 'placing');
  assert.deepEqual(cancelled.garden.mission.plantedIds, []);
  assert.equal(cancelled.garden.mission.resultPatchId, null);
  assert.equal(cancelled.visits.east, existing.visits.east);
  sim.setPatch('east', true);
  assert.equal(sim.getSnapshot().garden.mission.status, 'watching', 'replanting alone is not success');
  const completed = advanceUntil(sim, s => s.garden.mission.status === 'complete');
  assert.equal(completed.garden.mission.resultPatchId, 'east');
  assert.equal(completed.bee.phase, 'foraging');
  assert.equal(completed.targetId, 'east');
  assert.equal(completed.event.type, 'garden-complete');
  assert.ok(completed.visits.east > existing.visits.east);
  assert.ok(completed.garden.observed.includes('east'));
  assert.equal(completed.patches.find(p => p.id === 'east').observed, true);
  assert.equal(completed.garden.mission.closedPatchId, 'west', 'success does not silently reopen the closed habitat');
  const ended = sim.endGardenMission();
  assert.equal(ended.garden.mission.status, 'idle');
  assert.equal(ended.garden.mission.closedPatchId, null);
  assert.equal(ended.patches.find(p => p.id === 'east').active, true);
  assert.deepEqual(ended.garden.observed, completed.garden.observed);
  assert.equal(sim.startGardenMission().garden.mission.number, 2);
  const reset = sim.reset();
  assert.equal(reset.garden.mission.number, 0);
  assert.deepEqual(reset.garden.observed, []);
});

test('missions explain planting an initially closed Lavender and require a fresh arrival', () => {
  const sim = createSimulation();
  sim.setPatch('east', false);
  const started = sim.startGardenMission();
  assert.equal(started.patches.find(p => p.id === 'east').active, false);
  assert.deepEqual(started.garden.mission.plantedIds, []);
  assert.match(started.garden.mission.resultText, /Plant Lavender corner/);
  sim.setPatch('east', true);
  assert.equal(sim.getSnapshot().garden.mission.status, 'watching');
  const completed = advanceUntil(sim, s => s.garden.mission.status === 'complete');
  assert.equal(completed.visits.east, 1);
  assert.equal(completed.garden.mission.resultPatchId, 'east');
  assert.equal(sim.startGardenMission().garden.mission.number, 1, 'starting an active mission is idempotent');
});

test('synthetic elevated resources retain arrival and departure clearance', () => {
  // Height robustness is independent of the production ground-only flower layout.
  const elevated = { ...PATCHES[0], id: 'test-elevated', x: -2, z: 0, baseY: 3.7, landingY: 4.5 };
  const sim = createSimulation({ patches: [elevated] });
  const crossing = advanceUntil(sim, s => s.targetId === elevated.id && s.bee.phase === 'travelling'
    && Math.abs(s.bee.x - elevated.x) > 0.05);
  assert.ok(crossing.bee.y >= elevated.landingY + 0.8 - 1e-8);
  const landed = advanceUntil(sim, s => s.targetId === elevated.id && s.bee.phase === 'foraging');
  assert.equal(landed.bee.y, elevated.landingY);
  assert.ok(landed.bee.y > elevated.baseY);
  const returning = advanceUntil(sim, s => s.bee.phase === 'returning' && Math.abs(s.bee.x - elevated.x) > 0.05);
  assert.ok(returning.bee.y >= elevated.landingY + 0.8 - 1e-8);
});

test('nectar is consumed, regrows only in open gardens and freezes with the experiment', () => {
  const sim = createSimulation();
  sim.setPatch('west', false);
  const arriving = advanceUntil(sim, s => s.targetId === 'east' && s.bee.phase === 'foraging');
  const initial = arriving.patches.find(p => p.id === 'east').nectar;
  const collecting = advance(sim, 2);
  const depleted = collecting.patches.find(p => p.id === 'east').nectar;
  assert.ok(depleted < initial - 0.2);
  sim.setPatch('east', false);
  const closed = advance(sim, 20);
  assert.equal(closed.patches.find(p => p.id === 'east').nectar, depleted);
  sim.setPatch('east', true);
  const regrown = advance(sim, 0.5);
  assert.ok(regrown.patches.find(p => p.id === 'east').nectar > depleted);
  sim.setPaused(true);
  const paused = advance(sim, 20);
  assert.deepEqual(paused.patches, regrown.patches);
  assert.deepEqual(paused.garden, regrown.garden);
  assert.ok(paused.patches.every(p => p.nectar >= 0 && p.nectar <= 1));
});

test('garden progress and decision snapshots are isolated from callers', () => {
  const sim = createSimulation();
  sim.startGardenMission(); sim.setPatch('east', false); sim.setPatch('east', true);
  const state = advanceUntil(sim, s => s.garden.mission.status === 'complete');
  state.garden.mission.plantedIds.push('west');
  state.garden.observed.length = 0;
  state.garden.mission.status = 'idle';
  state.decision.reason = 'tampered';
  state.patches.find(p => p.id === 'east').nectar = 999;
  const fresh = sim.getSnapshot();
  assert.deepEqual(fresh.garden.mission.plantedIds, ['east']);
  assert.ok(fresh.garden.observed.includes('east'));
  assert.equal(fresh.garden.mission.status, 'complete');
  assert.notEqual(fresh.decision.reason, 'tampered');
  assert.ok(fresh.patches.find(p => p.id === 'east').nectar <= 1);
});

test('resource-aware decisions replay deterministically at different display frame intervals', () => {
  const a = createSimulation(), b = createSimulation();
  for (const sim of [a, b]) { sim.setPatch('east', false); sim.setPatch('east', true); }
  const first = advance(a, 180, 0.1), second = advance(b, 180, 0.05);
  assert.equal(first.targetId, second.targetId);
  assert.deepEqual(first.visits, second.visits);
  assert.deepEqual(first.previousTrip.visited, second.previousTrip.visited);
  for (let i = 0; i < first.patches.length; i += 1) assert.ok(Math.abs(first.patches[i].nectar - second.patches[i].nectar) < 1e-8);
  assert.match(first.character.reason, /flower|food|nectar|pollen|nest/i);
});

test('fresh Lavender can be chosen over the nearer, recently depleted meadow', () => {
  const sim = createSimulation();
  sim.setPatch('east', false);
  const depleted = advanceUntil(sim, s => s.trips >= 2 && s.bee.phase === 'resting');
  assert.ok(depleted.patches.find(p => p.id === 'west').nectar < 0.4);
  sim.setPatch('east', true);
  const departing = advanceUntil(sim, s => s.bee.phase === 'departing');
  assert.equal(departing.targetId, 'east');
  assert.equal(departing.decision.targetId, 'east');
  assert.match(departing.decision.reason, /more nectar/);
});

test('a mission can reallocate a full existing garden and cannot complete while paused', () => {
  const sim = createSimulation();
  assert.equal(sim.getSnapshot().garden.available, 0);
  const started = sim.startGardenMission();
  assert.equal(started.garden.available, 1, 'closing the meadow frees its box');
  assert.deepEqual(started.garden.mission.plantedIds, []);
  sim.setPatch('east', false); sim.setPatch('east', true);
  sim.setPaused(true);
  const waiting = advance(sim, 120);
  assert.equal(waiting.garden.mission.status, 'watching');
  assert.equal(waiting.visits.east, 0);
  assert.equal(waiting.garden.mission.resultPatchId, null);
  sim.setPaused(false);
  const completed = advanceUntil(sim, s => s.garden.mission.status === 'complete');
  assert.equal(completed.garden.mission.resultPatchId, 'east');
});

test('nest delivery transfers both loads continuously, freezes when paused and finishes before departure', () => {
  const sim = createSimulation();
  sim.setPatch('west', false);
  const arrival = advanceUntil(sim, s => s.bee.action === 'delivering');
  assert.equal(arrival.bee.phase, 'resting', 'the existing phase enum remains compatible');
  assert.deepEqual({ x: arrival.bee.x, y: arrival.bee.y, z: arrival.bee.z }, NEST);
  assert.equal(arrival.bee.heading, 0);
  assert.equal(arrival.character.label, 'Delivering pollen');
  assert.ok(arrival.previousTrip.pollen > 0 && arrival.previousTrip.nectar > 0);
  const pollen = arrival.nest.storedPollen + arrival.bee.pollen;
  const nectar = arrival.nest.storedNectar + arrival.bee.nectar;
  const midway = advance(sim, 0.5, 0.025);
  assert.ok(midway.bee.pollen < arrival.bee.pollen);
  assert.ok(midway.nest.storedPollen > arrival.nest.storedPollen);
  assert.ok(midway.character.deliveryProgress > 0 && midway.character.deliveryProgress < 1);
  assert.ok(Math.abs(midway.nest.storedPollen + midway.bee.pollen - pollen) < 1e-10);
  assert.ok(Math.abs(midway.nest.storedNectar + midway.bee.nectar - nectar) < 1e-10);
  const paused = sim.setPaused(true);
  assert.deepEqual(sim.tick(20), paused);
  sim.setPatch('west', true);
  assert.equal(sim.getSnapshot().bee.action, 'delivering', 'a newly opened patch cannot interrupt unloading');
  sim.setPaused(false);
  const delivered = advanceUntil(sim, s => s.nest.deliveries === 1);
  assert.equal(delivered.bee.pollen, 0);
  assert.equal(delivered.bee.nectar, 0);
  assert.equal(delivered.bee.action, 'resting');
  assert.ok(Math.abs(delivered.nest.storedPollen - pollen) < 1e-10);
  assert.ok(Math.abs(delivered.nest.storedNectar - nectar) < 1e-10);
  assert.ok(delivered.nest.lastDeliveryAt > arrival.time);
  delivered.nest.storedPollen = 999;
  assert.notEqual(sim.getSnapshot().nest.storedPollen, 999, 'nest snapshots are isolated');
});

test('visible simulation text and short action labels remain English across a full journey', () => {
  const sim = createSimulation();
  const actions = new Set();
  for (let i = 0; i < 1600; i++) {
    const state = sim.tick(0.05);
    actions.add(state.bee.action);
    assert.doesNotMatch(JSON.stringify(state), /\p{Script=Han}/u);
    assert.ok(state.character.label.length <= 28, 'the persistent action bubble must stay compact');
  }
  for (const action of ['warming', 'flying', 'collecting', 'returning', 'delivering', 'resting']) assert.ok(actions.has(action));
  assert.equal(sim.getSnapshot().bee.name, 'Bumble');
});
