import test from 'node:test';
import assert from 'node:assert/strict';
import { createSimulation, PATCHES, NEST } from '../src/engine.js';
import { createEcosystem } from '../src/ecosystem.js';
import { ECO_PATCHES } from '../src/ecology-config.js';

const actors = snapshot => [snapshot, ...snapshot.companions];
const visitCount = snapshot => Object.values(snapshot.visits).reduce((sum, count) => sum + count, 0);
function advance(simulation, seconds, interval = 0.1) {
  for (let left = seconds; left > 1e-8; left -= interval) simulation.tick(Math.min(left, interval));
  return simulation.getSnapshot();
}

test('ambient food sites remain visitable without consuming the two interactive flower boxes', () => {
  const simulation = createEcosystem();
  const initial = simulation.getSnapshot();
  assert.equal(initial.patches.length, PATCHES.length + ECO_PATCHES.length);
  assert.equal(initial.garden.used, 2);
  assert.equal(initial.garden.available, 0);
  assert.equal(initial.patches.filter(p => p.ambient && p.active).length, ECO_PATCHES.length);
  assert.equal(initial.garden.capacity, 2);
  simulation.setPatch('east', false);
  assert.equal(simulation.getSnapshot().garden.available, 1);
  simulation.setPatch('east', true);
  assert.equal(simulation.getSnapshot().garden.used, 2);
  for (const patch of PATCHES) simulation.setPatch(patch.id, false);
  const naturalGarden = advance(simulation, 45);
  assert.equal(naturalGarden.garden.used, 0);
  assert.equal(naturalGarden.activePatchCount, ECO_PATCHES.length);
  assert.ok(ECO_PATCHES.some(p => naturalGarden.visits[p.id] > 0), 'the main bee must actually use ambient food');
});

test('three companions leave in stages and develop their own positions and choices', () => {
  const simulation = createEcosystem();
  let snapshot = simulation.tick(2);
  assert.equal(snapshot.bee.phase, 'departing');
  assert.ok(snapshot.companions.every(b => b.bee.phase === 'resting'));
  snapshot = simulation.tick(2);
  assert.notEqual(snapshot.companions[0].bee.phase, 'resting');
  assert.equal(snapshot.companions[1].bee.phase, 'resting');
  assert.equal(snapshot.companions[2].bee.phase, 'resting');
  assert.notDeepEqual(snapshot.bee, snapshot.companions[0].bee);
  snapshot = simulation.tick(7);
  assert.notEqual(snapshot.companions[1].bee.phase, 'resting');
  assert.equal(snapshot.companions[2].bee.phase, 'resting');
  snapshot = simulation.tick(9);
  assert.notEqual(snapshot.companions[2].bee.phase, 'resting');
  assert.ok(new Set(actors(snapshot).map(b => b.targetId)).size > 1, 'independent agents can choose different flowers');
  assert.equal(new Set(snapshot.companions.map(b => b.id)).size, 3);
  assert.ok(actors(snapshot).every(b => b.time === snapshot.time));
});

test('weather, wind, playback and reset stay synchronized across the population', () => {
  const simulation = createEcosystem();
  simulation.setWeather('rainy'); simulation.setWindDirection(-90); simulation.setSpeed(2);
  let snapshot = simulation.tick(3);
  assert.ok(Math.abs(snapshot.time - 6) < 1e-8);
  for (const actor of actors(snapshot)) {
    assert.equal(actor.weather, 'rainy'); assert.equal(actor.windDirection, 270); assert.equal(actor.speed, 2);
    assert.deepEqual(actor.weatherMix, snapshot.weatherMix);
  }
  simulation.setWeather('sunny'); snapshot = simulation.tick(0.5);
  assert.ok(snapshot.atmosphere.afterRain > 0);
  assert.ok(snapshot.companions.every(b => b.atmosphere.afterRain === snapshot.atmosphere.afterRain));
  const paused = simulation.setPaused(true);
  assert.deepEqual(simulation.tick(20), paused);
  assert.ok(actors(paused).every(b => b.hardware.state === 'idle'));
  assert.deepEqual(simulation.reset(), createEcosystem().getSnapshot());
});

test('shared resources regrow once and a companion harvest is visible to the resting main bee', () => {
  const resources = new Map();
  const owner = createSimulation({ resourcePool: resources, startDelay: 100 });
  const companion = createSimulation({ resourcePool: resources, manageResources: false, startDelay: 3, seed: 1 });
  resources.get('west').nectar = 0.5;
  owner.tick(1); companion.tick(1);
  assert.ok(Math.abs(owner.getSnapshot().patches.find(p => p.id === 'west').nectar - 0.509) < 1e-8,
    'adding a second agent must not double the regrowth rate');
  let arrival;
  for (let i = 0; i < 800; i += 1) {
    owner.tick(0.025); arrival = companion.tick(0.025);
    if (arrival.bee.phase === 'foraging') break;
  }
  assert.equal(arrival.bee.phase, 'foraging');
  const id = arrival.targetId, before = owner.getSnapshot().patches.find(p => p.id === id).nectar;
  for (let i = 0; i < 80; i += 1) { owner.tick(0.025); companion.tick(0.025); }
  const main = owner.getSnapshot(), other = companion.getSnapshot();
  assert.ok(main.patches.find(p => p.id === id).nectar < before - 0.1);
  assert.equal(main.patches.find(p => p.id === id).nectar, other.patches.find(p => p.id === id).nectar);
  assert.equal(main.visits[id], 0, 'companion visits must not be credited to the main bee');
  assert.equal(main.trips, 0);
  assert.ok(other.visits[id] > 0);
});

test('closing habitats and changing the layout cannot strand any bee at an invalid target', () => {
  const simulation = createEcosystem();
  simulation.tick(4);
  const closed = simulation.startGardenMission();
  assert.equal(closed.garden.mission.closedPatchId, 'west');
  for (const actor of actors(closed)) {
    assert.equal(actor.patches.find(p => p.id === 'west').active, false);
    assert.notEqual(actor.targetId, 'west');
  }
  simulation.setPatch('east', false);
  simulation.setPatch('east', true);
  simulation.setPatch('east', false);
  const changed = simulation.getSnapshot();
  for (const actor of actors(changed)) {
    assert.deepEqual(actor.patches.map(p => p.active), changed.patches.map(p => p.active));
    assert.ok(actor.targetId === null || actor.patches.some(p => p.id === actor.targetId && p.active));
  }
  for (const patch of changed.patches) simulation.setPatch(patch.id, false);
  const waiting = advance(simulation, 50);
  assert.ok(actors(waiting).every(b => b.bee.phase === 'resting' && b.targetId === null));
  simulation.setPatch('eco-0', true);
  const restored = advance(simulation, 50);
  assert.ok(actors(restored).every((b, index) => b.visits['eco-0'] > actors(waiting)[index].visits['eco-0']));
  assert.equal(restored.garden.mission.status, 'placing', 'ambient restoration is not interactive mission planting');
});

test('all shared snapshots are isolated and completed records remain specific to the main bee', () => {
  const simulation = createEcosystem();
  const snapshot = advance(simulation, 80);
  assert.ok(snapshot.trips > 0);
  assert.ok(snapshot.companions.some(b => b.trips > 0));
  assert.ok(snapshot.population.observations === 'main-only');
  assert.ok(visitCount(snapshot) < actors(snapshot).reduce((sum, b) => sum + visitCount(b), 0));
  assert.equal(snapshot.previousTrip.number, snapshot.trips);
  for (const other of snapshot.companions) {
    assert.deepEqual(other.patches.map(p => p.nectar), snapshot.patches.map(p => p.nectar));
  }
  snapshot.companions[0].bee.x = 999;
  snapshot.companions[0].patches[0].nectar = 999;
  snapshot.companions[0].garden.observed.push('tampered');
  snapshot.patches[0].nectar = 999;
  snapshot.previousTrip.path[0].x = 999;
  const fresh = simulation.getSnapshot();
  assert.notEqual(fresh.companions[0].bee.x, 999);
  assert.ok(fresh.patches.every(p => p.nectar >= 0 && p.nectar <= 1));
  assert.ok(!fresh.companions[0].garden.observed.includes('tampered'));
  assert.notEqual(fresh.previousTrip.path[0].x, 999);
});

test('interleaved population updates replay consistently at supported display step intervals', () => {
  const a = createEcosystem(), b = createEcosystem();
  for (const simulation of [a, b]) { simulation.setWeather('windy'); simulation.setPatch('east', false); simulation.setPatch('east', true); }
  const first = advance(a, 50, 0.1), second = advance(b, 50, 0.05);
  for (let i = 0; i < 4; i += 1) {
    const left = actors(first)[i], right = actors(second)[i];
    assert.equal(left.targetId, right.targetId);
    assert.deepEqual(left.visits, right.visits);
    assert.ok(Math.abs(left.bee.x - right.bee.x) < 1e-8);
    assert.ok(Math.abs(left.bee.y - right.bee.y) < 1e-8);
    assert.ok(Math.abs(left.bee.z - right.bee.z) < 1e-8);
  }
});

test('ecology cruise legs stay above the maximum printed building height', () => {
  const simulation = createEcosystem();
  let measured = 0, previous = simulation.getSnapshot();
  for (let i = 0; i < 400; i += 1) {
    const snapshot = simulation.tick(0.1);
    actors(snapshot).forEach((actor, index) => {
      const before = actors(previous)[index];
      const target = actor.patches.find(p => p.id === actor.targetId) || NEST;
      // Exclude a frame that spans the cruise/descent boundary: the horizontal motion happened at cruise height, before the sampled descent
      // position.
      if (actor.targetId === before.targetId
        && Math.hypot(actor.bee.x - target.x, actor.bee.z - target.z) > 0.05
        && Math.hypot(actor.bee.x - before.bee.x, actor.bee.z - before.bee.z) > 0.001) {
        assert.ok(actor.bee.y >= 3.6 - 1e-8);
        measured++;
      }
    });
    previous = snapshot;
  }
  assert.ok(measured > 50);
});

test('removed courtyard and rooftop cannot appear as targets, visits, records or hidden food resources', () => {
  const simulation = createEcosystem();
  assert.deepEqual(PATCHES.map(p => p.id), ['west', 'east']);
  assert.deepEqual(PATCHES.map(p => p.speciesName), ['Daisy', 'Lavender']);
  const removedIds = ['central', 'roof'];
  for (const id of removedIds) {
    const before = simulation.getSnapshot();
    assert.throws(() => simulation.setPatch(id, true), RangeError);
    assert.throws(() => simulation.togglePatch(id), RangeError);
    assert.deepEqual(simulation.getSnapshot(), before, 'invalid sites must not mutate any agent');
  }
  for (let i = 0; i < 800; i++) {
    const snapshot = simulation.tick(0.1);
    for (const actor of actors(snapshot)) {
      assert.equal(actor.patches.length, 12);
      for (const id of removedIds) {
        assert.ok(!actor.patches.some(p => p.id === id));
        assert.ok(!Object.hasOwn(actor.visits, id));
        assert.notEqual(actor.targetId, id);
        assert.notEqual(actor.decision.targetId, id);
        assert.ok(!actor.previousTrip?.visited.includes(id));
        assert.ok(!actor.previousTrip?.patchesAtDeparture.includes(id));
        assert.ok(!actor.previousTrip?.patchesAtReturn.includes(id));
        assert.ok(!actor.garden.observed.includes(id));
      }
    }
  }
});

test('all four bees collect food, return to the actual nest and visibly deliver it', () => {
  const simulation = createEcosystem();
  const seen = Array.from({ length: 4 }, () => ({ collect: false, return: false, deliver: false }));
  let final;
  for (let i = 0; i < 1800; i++) {
    final = simulation.tick(0.1);
    actors(final).forEach((actor, index) => {
      const bee = actor.bee;
      if (bee.action === 'collecting' && bee.pollen > 0 && bee.nectar > 0) seen[index].collect = true;
      if (bee.phase === 'returning' && bee.pollen > 0 && bee.nectar > 0) seen[index].return = true;
      if (bee.action === 'delivering') {
        seen[index].deliver = true;
        assert.deepEqual({ x: bee.x, y: bee.y, z: bee.z }, NEST);
        assert.equal(bee.heading, 0);
        assert.deepEqual(actor.previousTrip.path.at(-1), NEST);
      }
    });
    if (actors(final).every(actor => actor.nest.deliveries > 0)) break;
  }
  for (const progress of seen) assert.deepEqual(progress, { collect: true, return: true, deliver: true });
  for (const actor of actors(final)) {
    assert.ok(actor.nest.deliveries >= 1);
    assert.ok(actor.nest.storedPollen > 0 && actor.nest.storedNectar > 0);
    assert.ok(actor.nest.lastDeliveryAt > 0);
  }
  assert.deepEqual(actors(final).map(actor => actor.bee.name), ['Bumble', 'Moss', 'Sunny', 'Pip']);
  assert.deepEqual(simulation.reset(), createEcosystem().getSnapshot());
});
