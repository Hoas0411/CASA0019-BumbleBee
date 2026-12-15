// The backend, run inside the page. Used when the site is opened from a plain static host (GitHub Pages, Cloudflare Pages, Netlify ...)
// or when the Docker backend is not running, so the weather, the foraging score, the charts, the scenario buttons, the time slider and
// the AR bees all still work. It does what ingestion/server.js and data-generation/index.js do together, for the one person looking at it:
//   - the foraging model (scenarios, scoring, AR directives) is ingestion/server.js itself, cut out by tools/build-static.mjs (demoModel.js);
//   - the weather generator below is the one of data-generation/index.js (a slow random walk through a day);
//   - control commands are handled as ingestion/server.js `applyControl` does.
// Live weather (the "Live" button) asks Open-Meteo straight from the browser, as the real backend does.
import { createModel } from "./demoModel.js";

const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v, dp = 2) => Number(Number(v).toFixed(dp));

/** The weather generator of data-generation/index.js. */
function createGenerator({ random = Math.random, minutesPerTick = 15, startHour = 7 } = {}) {
  const state = { simHour: startHour, dayTempOffset: 0, cloudCover: 0.25, rainMmH: 0, tempC: 12, windBaseMs: 2.2, windGustMs: 0, humidityPct: 68, windDirDeg: 225 };
  const drift = (current, target, pull, noise) => current + (target - current) * pull + (random() * 2 - 1) * noise;
  return {
    get simHour() { return state.simHour; },
    next() {
      state.simHour = (state.simHour + minutesPerTick / 60) % 24;
      const h = state.simHour;
      state.dayTempOffset = clamp(drift(state.dayTempOffset, 0, 0.03, 0.25), -3.5, 3.5);
      state.cloudCover = clamp(drift(state.cloudCover, 0.35, 0.05, 0.09), 0, 1);
      if (state.cloudCover > 0.72) {
        state.rainMmH = clamp(drift(state.rainMmH, (state.cloudCover - 0.7) * 12, 0.35, 0.4), 0, 6);
      } else {
        state.rainMmH = state.rainMmH > 0.05 ? state.rainMmH * 0.55 : 0;
      }
      const isDaylight = h >= 6 && h <= 20;
      const sunArc = isDaylight ? Math.sin(((h - 6) / 14) * Math.PI) : 0;
      const uvIndex = clamp(6.5 * sunArc * (1 - 0.75 * state.cloudCover) + (isDaylight ? (random() - 0.5) * 0.15 : 0), 0, 9);
      const diurnalWave = Math.sin(((h - 9) / 24) * 2 * Math.PI);
      const tempTarget = 15.5 + 5.5 * diurnalWave + state.dayTempOffset - state.cloudCover * 1.6 * sunArc - Math.min(2.5, state.rainMmH * 0.7);
      state.tempC = clamp(drift(state.tempC, tempTarget, 0.25, 0.2), 2, 32);
      state.windBaseMs = clamp(drift(state.windBaseMs, 2.4 + state.cloudCover * 1.8, 0.12, 0.45), 0.3, 8.5);
      state.windGustMs *= 0.6;
      if (random() < (state.rainMmH > 0 ? 0.28 : 0.1)) state.windGustMs += 1.5 + random() * 3.5;
      const windMs = clamp(state.windBaseMs + state.windGustMs, 0.2, 13);
      const humidityTarget = 66 - (state.tempC - 15) * 2.3 + state.cloudCover * 14 + (state.rainMmH > 0 ? 18 : 0);
      state.humidityPct = clamp(drift(state.humidityPct, humidityTarget, 0.3, 1.5), 28, 99);
      state.windDirDeg = (state.windDirDeg + (random() * 2 - 1) * 8 + 360) % 360;
      return {
        sim_hour: round(state.simHour, 2),
        weather: {
          temp_c: round(state.tempC, 1), rain_mm_h: round(state.rainMmH, 2), uv_index: round(uvIndex, 2), wind_ms: round(windMs, 2),
          wind_gust_ms: round(state.windGustMs, 2), wind_dir_deg: Math.round(state.windDirDeg), cloud_cover: round(state.cloudCover, 2), humidity_pct: round(state.humidityPct, 1),
        },
      };
    },
  };
}

/**
 * @param onPacket called with every new state packet (the page's equivalent of the MQTT state topic)
 * @param prefill   how many earlier readings to create at the start, so the charts are not empty
 */
export function createDemoBackend({ onPacket = () => {}, tickMs = 2000, prefill = 40, random = Math.random, now = () => Date.now() } = {}) {
  const startedAtMs = now();
  const runtime = {
    mode: "synthetic", scenario: "spring_meadow_cycle", paused: false, simHour: 7,
    manualWeather: {}, cachedLiveWeather: {}, lastLiveFetchMs: 0,
    activePlanters: { daisy: true, buttercup: true, lavender: true },
    latestPacket: null, history: [], packetsProcessed: 0,
  };
  const model = createModel(runtime);
  const { SCENARIOS, HISTORY_LIMIT, LIVE_POLL_MS, buildStatePacket, diurnalWeatherForHour, fetchLiveQeopWeather } = model;
  runtime.manualWeather = { ...SCENARIOS.spring_optimal };
  runtime.cachedLiveWeather = { ...SCENARIOS.december_winter };
  const generator = createGenerator({ random, startHour: (7 - prefill * 0.25 + 24 * 4) % 24 });
  let timer = null, liveTimer = null;

  function record(weather, simHour, appendHistory = true, { silent = false, at } = {}) {
    const packet = buildStatePacket(weather, simHour);
    if (at) packet.timestamp_utc = new Date(at).toISOString();
    runtime.latestPacket = packet; runtime.simHour = simHour; runtime.packetsProcessed += 1;
    if (appendHistory) {
      runtime.history.push({
        t: packet.timestamp_utc, sim_hour: packet.ar_context.sim_hour, score: packet.foraging.score, temp_c: packet.weather.temp_c, wind_ms: packet.weather.wind_ms,
        rain_mm_h: packet.weather.rain_mm_h, uv_index: packet.weather.uv_index, humidity_pct: packet.weather.humidity_pct, cloud_cover: packet.weather.cloud_cover,
      });
      if (runtime.history.length > HISTORY_LIMIT) runtime.history.shift();
    }
    if (!silent) onPacket(packet);
    return packet;
  }

  const clockHour = () => { const d = new Date(now()); return d.getHours() + d.getMinutes() / 60; };

  /** The generator's next reading, applied as ingestion/server.js does: only in the running, synthetic mode. */
  function tick() {
    if (runtime.mode !== "synthetic" || runtime.paused) return null;
    const reading = generator.next();
    return record(reading.weather, reading.sim_hour, true);
  }

  /** ingestion/server.js `applyControl` */
  async function control(cmd) {
    if (!cmd || typeof cmd !== "object") return runtime.latestPacket;
    if (cmd.event === "planter_updated" && typeof cmd.species === "string" && cmd.species in runtime.activePlanters) {
      runtime.activePlanters[cmd.species] = Boolean(cmd.active);
      return runtime.latestPacket ? record(runtime.latestPacket.weather, runtime.simHour, false) : runtime.latestPacket;
    }
    if (typeof cmd.paused === "boolean") runtime.paused = cmd.paused;
    if (typeof cmd.scenario === "string" && SCENARIOS[cmd.scenario]) {
      runtime.mode = "scenario"; runtime.scenario = cmd.scenario; runtime.paused = false;
      const preset = SCENARIOS[cmd.scenario];
      runtime.manualWeather = { ...preset };
      return record(preset, preset.sim_hour, true);
    }
    if (cmd.weather && typeof cmd.weather === "object") {
      runtime.mode = "what_if"; runtime.scenario = "ar_what_if";
      for (const key of ["temp_c", "rain_mm_h", "uv_index", "wind_ms", "wind_gust_ms", "wind_dir_deg", "cloud_cover", "humidity_pct"]) {
        if (cmd.weather[key] !== undefined && !Number.isNaN(Number(cmd.weather[key]))) runtime.manualWeather[key] = Number(cmd.weather[key]);
      }
      return record(runtime.manualWeather, cmd.sim_hour !== undefined ? Number(cmd.sim_hour) : runtime.simHour, true);
    }
    if (cmd.sim_hour !== undefined && !Number.isNaN(Number(cmd.sim_hour))) {
      const hour = clamp(Number(cmd.sim_hour), 0, 23.95);
      runtime.mode = "synthetic"; runtime.scenario = "time_scrub"; runtime.paused = true;
      return record(diurnalWeatherForHour(hour), hour, true);
    }
    if (typeof cmd.mode === "string") {
      if (cmd.mode === "live_qeop") {
        runtime.mode = "live_qeop"; runtime.scenario = "live_open_meteo"; runtime.paused = false;
        const live = await fetchLiveQeopWeather(true);
        return record(live, clockHour(), true);
      }
      if (cmd.mode === "synthetic") { runtime.mode = "synthetic"; runtime.scenario = "spring_meadow_cycle"; runtime.paused = false; }
      if (cmd.mode === "what_if") { runtime.mode = "what_if"; runtime.scenario = "ar_what_if"; return record(runtime.manualWeather, runtime.simHour, false); }
    }
    return runtime.latestPacket ? record(runtime.latestPacket.weather, runtime.simHour, false) : runtime.latestPacket;
  }

  // A realistic first screen: the readings of the last hours and the current one, ready before the first tick.
  const lead = prefill * tickMs;
  for (let i = 0; i < prefill; i++) {
    const reading = generator.next();
    record(reading.weather, reading.sim_hour, true, { silent: true, at: startedAtMs - lead + i * tickMs });
  }
  if (!prefill) record(SCENARIOS.spring_optimal, 7, false, { silent: true });

  return {
    runtime,
    get latest() { return runtime.latestPacket; },
    history() { return { count: runtime.history.length, limit: HISTORY_LIMIT, points: runtime.history.slice() }; },
    monitor() {
      return {
        status: "demo", generator_online: true, last_ingest_age_ms: 0, mqtt_connected: false, mqtt_broker: "none (runs in this page)", topic_prefix: "",
        physical_device_online: false, active_mode: runtime.mode, active_scenario: runtime.scenario, paused: runtime.paused,
        active_planters: { ...runtime.activePlanters }, packets_processed: runtime.packetsProcessed, history_points: runtime.history.length,
        uptime_sec: Math.floor((now() - startedAtMs) / 1000), demo: true,
      };
    },
    tick, control,
    start() {
      this.stop();
      timer = setInterval(tick, tickMs);
      liveTimer = setInterval(async () => {
        if (runtime.mode === "live_qeop" && !runtime.paused) record(await fetchLiveQeopWeather(true), clockHour(), true);
      }, LIVE_POLL_MS);
    },
    stop() { clearInterval(timer); clearInterval(liveTimer); timer = liveTimer = null; },
  };
}
