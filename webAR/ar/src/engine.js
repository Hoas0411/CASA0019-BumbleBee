/**
 * Exhibition simulation, not an ecological model.
 * Coordinates and distances are in the printed maquette, not field metres.
 */

// Replace `startArEngine` with whatever function/class webAR/ar/src/engine.js actually exports
import * as ArEngine from "../ar/engine.js";

export class StageAdapter {
  constructor(hostEl) {
    this.hostEl = hostEl || document.getElementById("ar-canvas-host");
    this.hostEl.innerHTML = "";

    // Boot teammate's AR engine inside #ar-canvas-host
    this.ar = ArEngine.createEngine?.(this.hostEl) || ArEngine.default?.(this.hostEl);

    // Pipe live MQTT packets from dataClient.js straight into the AR engine
    window.addEventListener("pollinator:update", (e) => {
      this.ar?.applyState?.(e.detail);
    });
  }

  resetView() {
    this.ar?.resetView?.();
  }
}

import { PATCHES } from './habitat-config.js';
export { PATCHES };

export const WEATHER = Object.freeze({
  sunny: Object.freeze({ label: 'Gentle sunshine', description: 'Follow a complete flower-to-nest journey.' }),
  windy: Object.freeze({ label: 'A stronger breeze', description: 'The flowers sway first; the bees then adjust their approach.' }),
  rainy: Object.freeze({ label: 'Rain arrives', description: 'Pauses between trips grow longer, while flower visits continue.' }),
});

export const NEST = Object.freeze({ x: -6, y: 0.85, z: -5 });
const DELIVERY_DURATION = 1.4;
const CRUISE_Y = 3.2;
const FLIGHT_CLEARANCE = 0.8;
const GARDEN_CAPACITY = 2;
const idleMission = (number = 0) => ({ status: 'idle', closedPatchId: null,
  plantedIds: [], resultPatchId: null, resultText: '', number });
const VISUAL_TARGETS = {
  sunny: { sun: 1, wind: 0.08, rain: 0 },
  windy: { sun: 0.7, wind: 1, rain: 0 },
  rainy: { sun: 0.22, wind: 0.4, rain: 1 },
};
const clamp = (n, min = 0, max = 1) => Math.min(max, Math.max(min, n));
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (t) => { const u = clamp(t); return u * u * (3 - 2 * u); };
const distance = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

export function createSimulation({ patches = PATCHES, seed = 0, name = 'Bumble', startDelay = 0, restOffset = 0,
  resourcePool = new Map(), manageResources = true, cruiseY = CRUISE_Y, maxVisits = Infinity } = {}) {
  const patchConfigs = patches.map(patch => ({ ...patch }));
  const personality = Number.isFinite(seed) ? seed : 0;
  const beeName = String(name || 'Bumble');
  const departureDelay = Math.max(0, Number(startDelay) || 0);
  const restVariation = Math.max(0, Number(restOffset) || 0);
  const minimumCruise = Math.max(CRUISE_Y, Number(cruiseY) || CRUISE_Y);
  const listeners = new Set();
  let state;
  let motion;
  let phaseElapsed;
  let forageDuration;
  let forageStartPollen;
  let forageStartNectar;
  let forageNectar;
  let collectedNectar;
  let harvestedNectar;
  let restDuration;
  let weatherAge;
  let behaviour;
  let trailClock;
  let trip;
  let energy;
  let afterRainElapsed;
  let wetness;
  let pathClock;
  let windAngle;
  let delivery;
  let eventSequence = 0;

  function message(title, description, type = 'story') {
    state.event = { title, description, type, id: ++eventSequence, time: state.time };
  }

  function initialise() {
    for (const patch of patchConfigs) {
      if (manageResources || !resourcePool.has(patch.id)) {
        resourcePool.set(patch.id, { nectar: 1, lastVisitedAt: null });
      }
    }
    state = {
      weather: 'sunny', previousWeather: 'sunny',
      windDirection: 0,
      weatherMix: { ...VISUAL_TARGETS.sunny },
      // Accessors keep all agents on one food pool while snapshots stay plain copies; only the owner's clock regrows resources.
      patches: patchConfigs.map((patch) => Object.defineProperties({ ...patch }, {
        nectar: { enumerable: true, get: () => resourcePool.get(patch.id).nectar,
          set: value => { resourcePool.get(patch.id).nectar = clamp(value); } },
        lastVisitedAt: { enumerable: true, get: () => resourcePool.get(patch.id).lastVisitedAt,
          set: value => { resourcePool.get(patch.id).lastVisitedAt = value; } },
      })),
      bee: { ...NEST, name: beeName, heading: 0, phase: 'resting', pollen: 0, nectar: 0 },
      nest: { storedPollen: 0, storedNectar: 0, deliveries: 0, lastDeliveryAt: null },
      paused: false, speed: 1, time: 0, trail: [],
      visits: Object.fromEntries(patchConfigs.map(patch => [patch.id, 0])),
      distance: 0, trips: 0, previousTrip: null, targetId: null,
      garden: { capacity: GARDEN_CAPACITY, mission: idleMission(), observed: [] },
      decision: { targetId: null, reason: '', nectar: null },
    };
    motion = null;
    phaseElapsed = 0;
    forageDuration = 2.4;
    forageStartPollen = 0;
    forageStartNectar = 0;
    forageNectar = 0;
    collectedNectar = 0;
    harvestedNectar = 0;
    restDuration = Math.max(1.2, departureDelay);
    weatherAge = 10;
    behaviour = { wind: 0.08, rain: 0 };
    trailClock = 0;
    trip = null;
    energy = 0.92;
    wetness = 0;
    afterRainElapsed = null;
    pathClock = 0;
    windAngle = 0;
    delivery = null;
    eventSequence = 0;
    message('The park wakes up', `Follow ${beeName} to discover the first flowers of the day.`);
  }

  function activePatches() {
    return state.patches.filter((patch) => patch.active);
  }

  function usedFlowerBoxes() {
    return state.patches.filter(patch => patch.active && !patch.ambient).length;
  }

  function chooseNextPatch() {
    // Resources are destinations, not corridors; empty land is flyable. The small exploration term is deterministic so demos replay the
    // same. These are narrative weights, not fitted biology.
    if (trip && trip.visited.length >= maxVisits) return null;
    const candidates = activePatches()
      .filter((patch) => !trip?.visited.includes(patch.id))
      .map(patch => {
        const distance = Math.hypot(patch.x - state.bee.x, patch.z - state.bee.z, patch.landingY - state.bee.y);
        const recent = patch.lastVisitedAt === null ? 0 : Math.exp(-(state.time - patch.lastVisitedAt) / 45);
        const index = patchConfigs.findIndex(p => p.id === patch.id);
        const exploration = (Math.sin((index + 1) * 2.31 + (state.trips + 1) * 1.73 + personality * 2.4) + 1)
          * (personality ? 0.20 : 0.065);
        const direction = personality ? Math.cos(Math.atan2(patch.x - NEST.x, patch.z - NEST.z) - personality * 2.4) * 0.23 : 0;
        return { patch, distance, recent, score: patch.nectar * 2.4 - distance * 0.11 - recent * 0.65 + exploration + direction };
      }).sort((a, b) => b.score - a.score || a.patch.id.localeCompare(b.patch.id));
    const choice = candidates[0];
    if (!choice) return null;
    const nearest = [...candidates].sort((a, b) => a.distance - b.distance)[0];
    const reason = nearest.patch.id !== choice.patch.id
      ? choice.patch.nectar > nearest.patch.nectar + 0.05
        ? `${choice.patch.label} has more nectar, making the longer flight worthwhile.`
        : nearest.recent > choice.recent + 0.1
          ? `${nearest.patch.label} was visited recently; try ${choice.patch.label} this time.`
          : `Explore a new direction toward ${choice.patch.label}.`
      : choice.patch.nectar > 0.6
        ? `${choice.patch.label} is nearby and still has plenty of nectar.`
        : `${choice.patch.label} still offers some nectar.`;
    state.decision = { targetId: choice.patch.id, reason, nectar: choice.patch.nectar };
    return choice.patch;
  }

  function startMotion(target, kind, targetId = null) {
    const start = { x: state.bee.x, y: state.bee.y, z: state.bee.z };
    const horizontal = Math.hypot(target.x - start.x, target.z - start.z);
    const cruise = Math.max(minimumCruise, Math.max(start.y, target.y) + FLIGHT_CLEARANCE);
    const liftDuration = Math.max(0.08, (cruise - start.y) / 2.2);
    const flightDuration = Math.max(0.18, horizontal / 1.8);
    const landDuration = Math.max(0.3, (cruise - target.y) / 1.9);
    motion = {
      start, target: { ...target }, kind, elapsed: 0, cruise,
      liftDuration, flightDuration, landDuration,
      duration: liftDuration + flightDuration + landDuration,
    };
    state.targetId = targetId;
    state.bee.phase = kind === 'return' ? 'returning' : 'departing';
    phaseElapsed = 0;
    if (horizontal > 0.001) state.bee.heading = Math.atan2(target.x - start.x, target.z - start.z);
  }

  function flyTo(patch) {
    startMotion({ x: patch.x, y: patch.landingY, z: patch.z }, 'outbound', patch.id);
    message('Looking for flowers', state.decision.reason || `Fly toward ${patch.label}.`);
  }

  function returnToNest(reason) {
    if (state.bee.phase === 'returning') return;
    startMotion(NEST, 'return');
    state.decision = { targetId: null, reason: 'Carry this trip’s pollen and nectar home.', nectar: null };
    message('Returning home', reason || state.decision.reason);
  }

  function beginTrip() {
    if (!activePatches().length) return;
    const weatherTarget = VISUAL_TARGETS[state.weather];
    const weatherStillChanging = weatherAge < 3
      || Math.abs(behaviour.wind - weatherTarget.wind) > 0.08
      || Math.abs(behaviour.rain - weatherTarget.rain) > 0.08
      || Math.abs(Math.atan2(Math.sin(state.windDirection * Math.PI / 180 - windAngle), Math.cos(state.windDirection * Math.PI / 180 - windAngle))) > 0.05;
    trip = {
      startedAt: state.time, distance: 0, visited: [], weather: state.weather,
      windDirection: state.windDirection,
      weatherChanged: weatherStillChanging,
      patchesAtDeparture: activePatches().map((patch) => patch.id), patchesChanged: false,
      path: [{ x: state.bee.x, y: state.bee.y, z: state.bee.z }],
    };
    pathClock = 0;
    state.bee.pollen = 0;
    state.bee.nectar = 0;
    const patch = chooseNextPatch();
    if (patch) flyTo(patch);
  }

  function finishTrip() {
    if (trip?.visited.length) {
      state.trips += 1;
      state.previousTrip = {
        number: state.trips,
        distance: trip.distance,
        duration: state.time - trip.startedAt,
        visited: [...trip.visited],
        visits: trip.visited.length,
        weather: trip.weather,
        windDirection: trip.windDirection,
        weatherChanged: trip.weatherChanged,
        patchesAtDeparture: [...trip.patchesAtDeparture],
        patchesAtReturn: activePatches().map((patch) => patch.id),
        patchesChanged: trip.patchesChanged,
        pollen: state.bee.pollen,
        nectar: state.bee.nectar,
        completedAt: state.time,
        distanceUnit: 'model-units',
        path: boundedPath([...trip.path, { x: state.bee.x, y: state.bee.y, z: state.bee.z }]),
      };
      message('A foraging trip is complete', `Visited ${trip.visited.length} flower patches. Keep the weather steady to compare another layout.`);
    } else {
      message('Resting at home', 'No flowers are available. Open a flower patch to invite another trip.');
    }
    trip = null;
    motion = null;
    state.targetId = null;
    state.decision = { targetId: null, reason: '', nectar: null };
    state.bee.phase = 'resting';
    state.bee.heading = 0;
    delivery = state.bee.pollen > 0 || state.bee.nectar > 0
      ? { elapsed: 0, pollen: state.bee.pollen, nectar: state.bee.nectar, progress: 0 }
      : null;
    if (delivery) message('Delivering pollen', 'Pollen and nectar arrive at the nest.', 'nest-arrival');
    phaseElapsed = 0;
    restDuration = 1.8 + behaviour.wind * 1.3 + behaviour.rain * 6 + restVariation
      + (personality ? (Math.sin(personality * 1.7 + state.trips * 2.2) + 1) * 0.45 : 0);
  }

  function enterForaging() {
    const patch = state.patches.find((p) => p.id === state.targetId && p.active);
    if (!patch) { reconsiderTarget(); return; }
    motion = null;
    state.bee.phase = 'foraging';
    phaseElapsed = 0;
    forageDuration = 2.4 + behaviour.wind * 0.7 + behaviour.rain * 0.6 + shelterDuration();
    forageStartPollen = state.bee.pollen;
    forageStartNectar = state.bee.nectar;
    forageNectar = patch.nectar;
    collectedNectar = 0;
    harvestedNectar = 0;
    state.visits[patch.id] += 1;
    patch.lastVisitedAt = state.time;
    if (!state.garden.observed.includes(patch.id)) state.garden.observed.push(patch.id);
    if (trip && !trip.visited.includes(patch.id)) trip.visited.push(patch.id);
    const mission = state.garden.mission;
    if (mission.status === 'watching' && mission.plantedIds.includes(patch.id)) {
      mission.status = 'complete';
      mission.resultPatchId = patch.id;
      mission.resultText = `${beeName} found your ${patch.label}! Your new flowers became a feeding stop.`;
      message('A new garden was found', mission.resultText, 'garden-complete');
    } else message('Gathering pollen', `Collecting food from ${patch.label}.`);
  }

  function reconsiderTarget() {
    if (state.bee.phase === 'returning' || state.bee.phase === 'resting') return;
    const next = chooseNextPatch();
    if (next) flyTo(next);
    else returnToNest('The available flowers changed; return home for a short rest.');
  }

  function stepMotion(dt) {
    if (!motion) return;
    const m = motion;
    const rate = 1 - 0.22 * behaviour.wind - 0.12 * behaviour.rain;
    m.elapsed += dt * rate;
    phaseElapsed += dt;
    const old = { x: state.bee.x, y: state.bee.y, z: state.bee.z };
    const t = m.elapsed;
    if (t < m.liftDuration) {
      state.bee.x = m.start.x;
      state.bee.z = m.start.z;
      state.bee.y = lerp(m.start.y, m.cruise, smooth(t / m.liftDuration));
    } else if (t < m.liftDuration + m.flightDuration) {
      if (m.kind !== 'return') state.bee.phase = 'travelling';
      const p = smooth((t - m.liftDuration) / m.flightDuration);
      state.bee.x = lerp(m.start.x, m.target.x, p);
      state.bee.z = lerp(m.start.z, m.target.z, p);
      state.bee.y = m.cruise;
      // The gust envelope starts and ends at zero, so the bee corrects its course before landing instead of jumping at an endpoint.
      const correction = Math.sin(Math.PI * p) ** 2
        * Math.sin((t - m.liftDuration) * 3.1) * 0.24 * behaviour.wind;
      const angle = windAngle;
      state.bee.x += Math.cos(angle) * correction;
      state.bee.z += Math.sin(angle) * correction;
    } else {
      if (m.kind !== 'return') state.bee.phase = 'travelling';
      const p = smooth((t - m.liftDuration - m.flightDuration) / m.landDuration);
      state.bee.x = m.target.x;
      state.bee.z = m.target.z;
      state.bee.y = lerp(m.cruise, m.target.y, p);
      if (m.kind === 'return') {
        const turn = Math.atan2(Math.sin(-state.bee.heading), Math.cos(-state.bee.heading));
        state.bee.heading += turn * Math.min(1, dt * 8);
      }
    }
    const moved = distance(old, state.bee);
    state.distance += moved;
    if (trip) trip.distance += moved;
    if (Math.hypot(state.bee.x - old.x, state.bee.z - old.z) > 0.0001) {
      const desiredHeading = Math.atan2(state.bee.x - old.x, state.bee.z - old.z);
      const difference = Math.atan2(Math.sin(desiredHeading - state.bee.heading), Math.cos(desiredHeading - state.bee.heading));
      state.bee.heading += difference * Math.min(1, dt * 8);
    }
    if (trip) {
      pathClock += dt;
      if (pathClock >= 0.22) {
        pathClock = 0;
        trip.path.push({ x: state.bee.x, y: state.bee.y, z: state.bee.z });
        if (trip.path.length > 128) trip.path = boundedPath(trip.path, 96);
      }
    }
    if (m.elapsed >= m.duration) {
      state.bee.x = m.target.x;
      state.bee.y = m.target.y;
      state.bee.z = m.target.z;
      if (m.kind === 'return') finishTrip();
      else enterForaging();
    }
  }

  function step(dt) {
    state.time += dt;
    if (manageResources) for (const patch of state.patches) {
      if (patch.active) patch.nectar = clamp(patch.nectar + dt * 0.009);
    }
    weatherAge += dt;
    const visualBlend = 1 - Math.exp(-dt * 1.8);
    const targetAngle = state.windDirection * Math.PI / 180;
    windAngle += Math.atan2(Math.sin(targetAngle - windAngle), Math.cos(targetAngle - windAngle)) * (1 - Math.exp(-dt * 1.6));
    const target = VISUAL_TARGETS[state.weather];
    for (const key of ['sun', 'wind', 'rain']) {
      state.weatherMix[key] = lerp(state.weatherMix[key], target[key], visualBlend);
    }
    wetness = lerp(wetness, state.weatherMix.rain, 1 - Math.exp(-dt * (state.weatherMix.rain > wetness ? 0.5 : 0.07)));
    if (afterRainElapsed !== null) {
      afterRainElapsed += dt;
      if (afterRainElapsed >= 12) afterRainElapsed = null;
    }
    // Weather is visible before the explanatory behaviour changes.
    if (weatherAge > 1.1) {
      const response = 1 - Math.exp(-dt * 0.8);
      behaviour.wind = lerp(behaviour.wind, target.wind, response);
      behaviour.rain = lerp(behaviour.rain, target.rain, response);
    }

    if (motion) {
      stepMotion(dt);
    } else if (delivery) {
      delivery.elapsed += dt;
      const progress = smooth(delivery.elapsed / DELIVERY_DURATION);
      const handedOver = progress - delivery.progress;
      state.nest.storedPollen += delivery.pollen * handedOver;
      state.nest.storedNectar += delivery.nectar * handedOver;
      state.bee.pollen = delivery.pollen * (1 - progress);
      state.bee.nectar = delivery.nectar * (1 - progress);
      delivery.progress = progress;
      if (delivery.elapsed >= DELIVERY_DURATION) {
        state.nest.deliveries += 1;
        state.nest.lastDeliveryAt = state.time;
        delivery = null;
        phaseElapsed = 0;
        message('Food delivered', 'The food is safely home. Rest before the next trip.', 'nest-delivery');
      }
    } else if (state.bee.phase === 'foraging') {
      phaseElapsed += dt;
      const shelter = shelterDuration();
      // Temporary shelter is part of the illustration, not a rule that rain stops all flights.
      const collectionElapsed = Math.max(0, phaseElapsed - shelter);
      const progress = smooth(collectionElapsed / Math.max(0.1, forageDuration - shelter));
      const patch = state.patches.find(patch => patch.id === state.targetId);
      const collected = Math.min(forageNectar, 0.55) * progress;
      if (patch) {
        const taken = Math.min(patch.nectar, Math.max(0, collected - collectedNectar));
        patch.nectar -= taken;
        harvestedNectar += taken;
      }
      collectedNectar = collected;
      const gathered = forageNectar > 0 ? harvestedNectar / Math.min(forageNectar, 0.55) : 0;
      state.bee.pollen = clamp(forageStartPollen + 0.34 * (0.35 + forageNectar * 0.65) * gathered);
      // Both loads are normalised story values, not real food mass.
      state.bee.nectar = clamp(forageStartNectar + harvestedNectar * 0.5);
      if (phaseElapsed >= forageDuration) {
        const next = chooseNextPatch();
        if (next && state.bee.pollen < 0.99) flyTo(next);
        else returnToNest();
      }
    } else {
      phaseElapsed += dt;
      // Rain lengthens the pause between trips instead of switching activity off.
      const effectiveRest = Math.max(restDuration, 1.8 + behaviour.wind * 1.3 + behaviour.rain * 6);
      if (activePatches().length && phaseElapsed >= effectiveRest && state.time >= departureDelay) beginTrip();
    }

    const flying = ['departing', 'travelling', 'returning'].includes(state.bee.phase);
    // Narrative reserve only: no units, no physiology, and it does not make a loaded bee faster.
    energy = clamp(energy + dt * (flying ? -(0.007 + behaviour.wind * 0.006 + behaviour.rain * 0.004)
      : state.bee.phase === 'resting' ? 0.045 : 0.003), 0.12, 1);

    trailClock += dt;
    state.trail = state.trail.filter((point) => state.time - point.time < 4.3);
    if (motion && trailClock >= 0.1) {
      trailClock = 0;
      state.trail.push({ x: state.bee.x, y: state.bee.y, z: state.bee.z, time: state.time });
      if (state.trail.length > 48) state.trail.shift();
    }
  }

  function boundedPath(points, limit = 128) {
    if (points.length <= limit) return points.map(point => ({ ...point }));
    return Array.from({ length: limit }, (_, index) => ({ ...points[Math.round(index * (points.length - 1) / (limit - 1))] }));
  }

  function shelterDuration() {
    return behaviour.rain > 0.45 ? 0.6 + behaviour.rain * 1.15 : 0;
  }

  function getCharacter() {
    const phase = state.bee.phase;
    const patch = state.patches.find(patch => patch.id === state.targetId);
    const effectiveRest = Math.max(restDuration, 1.8 + behaviour.wind * 1.3 + behaviour.rain * 6);
    let action = 'resting', label = 'Resting at home', reason = 'A short rest before the next flower visit.';
    let chapter = 'home', chapterLabel = 'Home with food', warmup = 0, shelterFactor = 0;
    if (delivery) {
      action = 'delivering'; label = 'Delivering pollen';
      reason = 'Pollen and nectar move from the bee into the nest.';
    } else if (phase === 'resting' && activePatches().length === 0) {
      label = 'Waiting for flowers';
      reason = 'No flowers are available. Open a patch to invite another trip.';
      chapter = 'depart'; chapterLabel = 'A reason to leave';
    } else if (phase === 'resting') {
      if (phaseElapsed >= effectiveRest - 0.8) {
        action = 'warming'; label = 'Warming up';
        reason = 'A little movement to prepare for the next flower visit.';
        warmup = clamp((phaseElapsed - (effectiveRest - 0.8)) / 0.8);
        chapter = 'depart'; chapterLabel = 'A new journey';
      } else if (behaviour.rain > 0.45) {
        label = 'Waiting out the rain';
        reason = 'A longer pause in the rain before visiting more flowers.';
      } else if (!state.trips) {
        chapter = 'depart'; chapterLabel = 'The park wakes up';
      }
    } else if (phase === 'foraging') {
      chapter = 'visit'; chapterLabel = 'A flower visit';
      const shelter = shelterDuration();
      if (shelter > 0 && phaseElapsed < shelter) {
        action = 'sheltering'; label = 'Sheltering by a leaf';
        reason = 'Pause beside the leaves as rain builds, then keep collecting.';
        shelterFactor = Math.sin(Math.PI * clamp(phaseElapsed / shelter));
      } else {
        action = 'collecting'; label = 'Gathering pollen';
        reason = patch?.nectar < 0.3 ? 'Nectar is running low here. Try another patch after collecting.' : 'The pollen baskets grow as the bee gathers food.';
      }
    } else if (phase === 'returning') {
      action = 'returning'; label = 'Returning home';
      reason = state.bee.pollen > 0.1 ? 'This trip is complete. Carry the pollen and nectar back to the nest.'
        : 'The available flowers changed. Return home to wait for another choice.';
    } else {
      chapter = 'visit'; chapterLabel = 'Finding flowers';
      if (phase === 'travelling' && behaviour.wind > 0.5) {
        action = 'correcting'; label = 'Adjusting to the wind';
        reason = `Correcting a small drift while approaching ${patch?.label || 'the flowers'}.`;
      } else {
        action = 'flying'; label = phase === 'departing'
          ? trip?.visited.length ? 'Leaving a flower' : 'Leaving the nest'
          : 'Looking for flowers';
        reason = state.decision.reason || 'Explore a flower patch not yet visited on this trip.';
      }
    }
    return { action, label, reason, energy, pollen: state.bee.pollen, nectar: state.bee.nectar, chapter, chapterLabel,
      deliveryProgress: delivery?.progress ?? 0,
      warmup, shelterFactor, correction: action === 'correcting' ? behaviour.wind : 0,
      energyMeaning: 'narrative-only' };
  }

  function getSnapshot() {
    const flying = ['departing', 'travelling', 'returning'].includes(state.bee.phase);
    const hardwareState = state.paused || (!activePatches().length && !flying) ? 'idle' : flying ? 'active' : 'rest';
    const phaseProgress = delivery ? delivery.progress : motion ? clamp(motion.elapsed / motion.duration)
      : state.bee.phase === 'foraging' ? clamp(phaseElapsed / forageDuration)
        : clamp(phaseElapsed / Math.max(restDuration, 1.8 + behaviour.wind * 1.3 + behaviour.rain * 6));
    const amountKey = state.weather === 'sunny' ? 'sun' : state.weather === 'windy' ? 'wind' : 'rain';
    const character = getCharacter();
    const afterRain = afterRainElapsed === null ? 0
      : smooth(afterRainElapsed / 2) * smooth((12 - afterRainElapsed) / 4);
    return {
      ...state,
      patches: state.patches.map((patch) => ({ ...patch, observed: state.garden.observed.includes(patch.id) })),
      garden: {
        capacity: GARDEN_CAPACITY, used: usedFlowerBoxes(),
        available: GARDEN_CAPACITY - usedFlowerBoxes(),
        mission: { ...state.garden.mission, plantedIds: [...state.garden.mission.plantedIds] },
        observed: [...state.garden.observed],
      },
      decision: { ...state.decision },
      nest: { ...state.nest },
      bee: { ...state.bee, action: character.action },
      character,
      atmosphere: { afterRain, wetness, afterRainElapsed: afterRainElapsed ?? 0 },
      weatherMix: { ...state.weatherMix },
      weatherAmount: state.weatherMix[amountKey],
      weatherTransition: clamp(weatherAge / 3),
      behaviour: { ...behaviour },
      trail: state.trail.map((point) => ({ ...point })),
      visits: { ...state.visits },
      event: { ...state.event },
      previousTrip: state.previousTrip ? {
        ...state.previousTrip,
        visited: [...state.previousTrip.visited],
        patchesAtDeparture: [...state.previousTrip.patchesAtDeparture],
        patchesAtReturn: [...state.previousTrip.patchesAtReturn],
        path: state.previousTrip.path.map(point => ({ ...point })),
      } : null,
      hardware: {
        state: hardwareState,
        activity: hardwareState === 'active' ? clamp(0.78 - behaviour.wind * 0.18 - behaviour.rain * 0.2) : 0,
        event: state.paused ? 'paused' : state.bee.phase,
        connected: false,
      },
      phaseProgress,
      visitedThisTrip: trip ? [...trip.visited] : [],
      tripDistance: trip?.distance ?? 0,
      activePatchCount: activePatches().length,
      distanceUnit: 'model-units',
    };
  }

  function notify() {
    const snapshot = getSnapshot();
    for (const listener of listeners) listener(snapshot);
    return snapshot;
  }

  function tick(dt) {
    if (!Number.isFinite(dt) || dt <= 0 || state.paused) return getSnapshot();
    // Integrate in small steps so frame rate and tab speed do not change decisions.
    let remaining = Math.min(dt, 60) * state.speed;
    while (remaining > 1e-8) {
      const stepSize = Math.min(remaining, 1 / 40);
      step(stepSize);
      remaining -= stepSize;
    }
    return notify();
  }

  function setWeather(weather) {
    if (!Object.hasOwn(WEATHER, weather)) throw new RangeError(`Unknown weather: ${weather}`);
    if (state.weather === weather) return getSnapshot();
    state.previousWeather = state.weather;
    state.weather = weather;
    if (weather === 'sunny' && state.previousWeather === 'rainy' && state.weatherMix.rain > 0.25) afterRainElapsed = 0;
    else if (weather !== 'sunny') afterRainElapsed = null;
    weatherAge = 0;
    if (trip) trip.weatherChanged = true;
    message(WEATHER[weather].label, WEATHER[weather].description);
    return notify();
  }

  function missionPlantingHint() {
    const destination = state.patches.find(patch => !patch.ambient && patch.id !== state.garden.mission.closedPatchId);
    if (!destination) return 'Open a ground flower patch and watch for a new visit.';
    return destination.active
      ? `Daisy meadow is resting. ${destination.label} is already open: remove its box, then replant it and wait for a new visit.`
      : `Daisy meadow is resting. Plant ${destination.label}, then watch for a new visit.`;
  }

  function changePatch(patch, enabled) {
    patch.active = enabled;
    if (trip) trip.patchesChanged = true;
    const mission = state.garden.mission;
    if (!patch.ambient && ['placing', 'watching'].includes(mission.status)) {
      mission.plantedIds = mission.plantedIds.filter(id => id !== patch.id);
      if (enabled) mission.plantedIds.push(patch.id);
      mission.status = mission.plantedIds.length ? 'watching' : 'placing';
      mission.resultText = mission.plantedIds.length
        ? `The new flowers are ready. Wait for ${beeName} to visit.`
        : missionPlantingHint();
    }
    if (!enabled && state.targetId === patch.id) reconsiderTarget();
    if (state.bee.phase === 'resting' && !delivery && enabled && state.time >= departureDelay) {
      // A restored food resource can wake a waiting demo.
      phaseElapsed = Math.max(phaseElapsed, restDuration - 0.8);
    }
  }

  function setPatch(id, active) {
    const patch = state.patches.find((candidate) => candidate.id === id);
    if (!patch) throw new RangeError(`Unknown flower patch: ${id}`);
    const enabled = Boolean(active);
    if (patch.active === enabled) return getSnapshot();
    if (enabled && state.garden.mission.closedPatchId === id) {
      message('This patch is resting', 'Daisy meadow is closed for this experiment. Try another flower patch.', 'garden-closed');
      return notify();
    }
    if (enabled && !patch.ambient && usedFlowerBoxes() >= GARDEN_CAPACITY) {
      message('Both flower boxes are in use', 'Remove a flower box before planting another one.', 'garden-limit');
      return notify();
    }
    changePatch(patch, enabled);
    if (!activePatches().length && state.bee.phase === 'resting') {
      message('Waiting for flowers', 'Place a flower box to give the bees a destination.', 'garden-change');
    } else {
      const description = !patch.ambient && ['placing', 'watching'].includes(state.garden.mission.status)
        ? state.garden.mission.resultText
        : `${patch.label}${enabled ? ' is open. Watch for a visiting bee.' : ' is closed. Replant it when you are ready.'}`;
      message(enabled ? 'New flowers are ready' : 'A flower box was removed', description, 'garden-change');
    }
    return notify();
  }

  function startGardenMission() {
    if (state.garden.mission.status !== 'idle') return getSnapshot();
    state.garden.mission = {
      ...idleMission(state.garden.mission.number + 1), status: 'placing', closedPatchId: 'west',
      resultText: '',
    };
    const west = state.patches.find(patch => patch.id === 'west');
    if (west?.active) changePatch(west, false);
    state.garden.mission.resultText = missionPlantingHint();
    message('Offer a new feeding stop', state.garden.mission.resultText, 'garden-start');
    return notify();
  }

  function endGardenMission() {
    if (state.garden.mission.status === 'idle') return getSnapshot();
    state.garden.mission = idleMission(state.garden.mission.number);
    message('Keep exploring the garden', 'Daisy meadow can reopen. Your flower boxes and observations stay in place.', 'garden-end');
    return notify();
  }

  initialise();
  return {
    tick,
    getSnapshot,
    setWeather,
    setWindDirection(degrees) {
      if (!Number.isFinite(degrees)) throw new RangeError('Wind direction must be a finite angle in degrees');
      const nextDirection = ((degrees % 360) + 360) % 360;
      if (nextDirection === state.windDirection) return getSnapshot();
      state.windDirection = nextDirection;
      if (trip) trip.weatherChanged = true;
      message('The wind has turned', 'Watch the wind lines and the bees adjusting their approach.');
      return notify();
    },
    setPatch,
    startGardenMission,
    endGardenMission,
    togglePatch(id) {
      const patch = state.patches.find((candidate) => candidate.id === id);
      if (!patch) throw new RangeError(`Unknown flower patch: ${id}`);
      return setPatch(id, !patch.active);
    },
    setPaused(paused) { state.paused = Boolean(paused); return notify(); },
    setSpeed(speed) {
      if (speed !== 1 && speed !== 2) throw new RangeError('Speed must be 1 or 2');
      state.speed = speed;
      return notify();
    },
    reset() { initialise(); return notify(); },
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('A listener function is required');
      listeners.add(listener);
      listener(getSnapshot());
      return () => listeners.delete(listener);
    },
  };
}
