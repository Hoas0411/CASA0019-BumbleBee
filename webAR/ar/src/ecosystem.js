import { createSimulation, PATCHES } from './engine.js';
import { ECO_PATCHES } from './ecology-config.js';

/** Four illustrated bees share food, weather and a clock, not trip totals. */
export function createEcosystem() {
  const resources = new Map();
  const patches = [...PATCHES, ...ECO_PATCHES];
  // The STL tops out at y=2.8. Horizontal legs clear it, and arrivals/departures stay above their flower site.
  const common = { patches, resourcePool: resources, cruiseY: 3.6, maxVisits: 4 };
  const main = createSimulation(common);
  const companions = [3, 10, 18].map((startDelay, index) => createSimulation({
    ...common, manageResources: false, seed: index + 1, name: ['Moss', 'Sunny', 'Pip'][index], startDelay,
    restOffset: 0.8 + index * 0.75,
  }));
  const agents = [main, ...companions];
  const listeners = new Set();

  function getSnapshot() {
    return {
      ...main.getSnapshot(),
      companions: companions.map((simulation, index) => ({
        ...simulation.getSnapshot(), id: `companion-${index}`,
      })),
      population: { count: agents.length, resources: 'shared', observations: 'main-only' },
    };
  }

  function notify() {
    const snapshot = getSnapshot();
    for (const listener of listeners) listener(snapshot);
    return snapshot;
  }

  function syncLayout() {
    const layout = main.getSnapshot().patches;
    for (const simulation of companions) {
      const current = new Map(simulation.getSnapshot().patches.map(patch => [patch.id, patch.active]));
      // Release boxes before placing any, keeping capacity valid throughout.
      for (const patch of [...layout].sort((a, b) => Number(a.active) - Number(b.active))) {
        if (current.get(patch.id) !== patch.active) simulation.setPatch(patch.id, patch.active);
      }
    }
  }

  function changeLayout(method, ...args) {
    main[method](...args);
    syncLayout();
    return notify();
  }

  function changeAll(method, value) {
    // Validate on the main simulation before any other agent is changed.
    for (const simulation of agents) simulation[method](value);
    return notify();
  }

  return {
    getSnapshot,
    tick(dt) {
      const { paused, speed } = main.getSnapshot();
      if (!Number.isFinite(dt) || dt <= 0 || paused) return getSnapshot();
      let remaining = Math.min(dt, 60);
      // Interleave at the engine's step; advancing one agent a whole frame at a time would let the first one eat tomorrow's food.
      while (remaining > 1e-8) {
        const elapsed = Math.min(remaining, 1 / (40 * speed));
        for (const simulation of agents) simulation.tick(elapsed);
        remaining -= elapsed;
      }
      return notify();
    },
    setWeather: weather => changeAll('setWeather', weather),
    setWindDirection: degrees => changeAll('setWindDirection', degrees),
    setPaused: paused => changeAll('setPaused', paused),
    setSpeed: speed => changeAll('setSpeed', speed),
    setPatch: (id, active) => changeLayout('setPatch', id, active),
    togglePatch: id => changeLayout('togglePatch', id),
    startGardenMission: () => changeLayout('startGardenMission'),
    endGardenMission: () => changeLayout('endGardenMission'),
    reset() {
      // Main resets the shared pool once; companion resets leave it intact.
      for (const simulation of agents) simulation.reset();
      return notify();
    },
    subscribe(listener) {
      if (typeof listener !== 'function') throw new TypeError('A listener function is required');
      listeners.add(listener);
      listener(getSnapshot());
      return () => listeners.delete(listener);
    },
  };
}
