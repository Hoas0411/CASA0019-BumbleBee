const express = require("express");
const cors = require("cors");
const mqtt = require("mqtt");

// ---------------- CONFIGURATION ----------------
const PORT = Number(process.env.PORT) || 3000;
const MQTT_URL = process.env.MQTT_URL || "mqtt://broker:1883";
// the broker address without the password, for logs and the monitor API
const MQTT_URL_SAFE = MQTT_URL.replace(/\/\/([^:@/]+):[^@/]*@/, "//$1:***@");
const TOPIC_PREFIX =
  process.env.MQTT_TOPIC_PREFIX || "student/CASA0019/bumblebee/qeop/pollinator";

const TOPIC_STATE = `${TOPIC_PREFIX}/state`;
const TOPIC_CONTROL = `${TOPIC_PREFIX}/control`;
const TOPIC_DEVICE_STATUS = `${TOPIC_PREFIX}/device/status`;

const QEOP_LAT = 51.5433;
const QEOP_LON = -0.0166;
const LIVE_POLL_MS = 60_000;
const GENERATOR_TIMEOUT_MS = 6_000;
const HISTORY_LIMIT = 120;

const SCENARIOS = {
  spring_optimal: {
    temp_c: 21.0,
    rain_mm_h: 0.0,
    uv_index: 5.2,
    wind_ms: 1.8,
    wind_gust_ms: 0.4,
    wind_dir_deg: 215,
    cloud_cover: 0.18,
    humidity_pct: 54.0,
    sim_hour: 13.0,
  },
  gusty_meadow: {
    temp_c: 19.5,
    rain_mm_h: 0.0,
    uv_index: 4.5,
    wind_ms: 7.8,
    wind_gust_ms: 3.2,
    wind_dir_deg: 245,
    cloud_cover: 0.42,
    humidity_pct: 58.0,
    sim_hour: 14.5,
  },
  passing_shower: {
    temp_c: 17.0,
    rain_mm_h: 2.4,
    uv_index: 1.4,
    wind_ms: 3.5,
    wind_gust_ms: 1.8,
    wind_dir_deg: 230,
    cloud_cover: 0.92,
    humidity_pct: 91.0,
    sim_hour: 15.0,
  },
  cool_overcast: {
    temp_c: 11.2,
    rain_mm_h: 0.2,
    uv_index: 1.1,
    wind_ms: 3.2,
    wind_gust_ms: 0.8,
    wind_dir_deg: 200,
    cloud_cover: 0.82,
    humidity_pct: 78.0,
    sim_hour: 10.0,
  },
  december_winter: {
    temp_c: 6.0,
    rain_mm_h: 0.4,
    uv_index: 0.4,
    wind_ms: 5.5,
    wind_gust_ms: 2.1,
    wind_dir_deg: 260,
    cloud_cover: 0.88,
    humidity_pct: 88.0,
    sim_hour: 12.0,
  },
};

// ---------------- MATH & ECOLOGICAL SCORING MODEL ----------------
const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
const round = (v, dp = 2) => Number(Number(v).toFixed(dp));

function lerp(x, x0, x1, y0, y1) {
  if (x1 === x0) return y0;
  const t = clamp((x - x0) / (x1 - x0), 0, 1);
  return y0 + t * (y1 - y0);
}

function scoreTemp(t) {
  if (t <= 5) return 0;
  if (t <= 10) return lerp(t, 5, 10, 0, 50);
  if (t <= 18) return lerp(t, 10, 18, 50, 100);
  if (t <= 25) return 100;
  if (t <= 34) return lerp(t, 25, 34, 100, 0);
  return 0;
}

function scoreWind(w) {
  if (w <= 3) return 100;
  if (w <= 6) return lerp(w, 3, 6, 100, 40);
  if (w <= 9) return lerp(w, 6, 9, 40, 0);
  return 0;
}

function scoreRain(r) {
  if (r <= 0) return 100;
  if (r <= 0.8) return lerp(r, 0, 0.8, 100, 35);
  if (r <= 2.0) return lerp(r, 0.8, 2.0, 35, 0);
  return 0;
}

function scoreUv(uv) {
  if (uv <= 0.05) return 0;
  if (uv <= 1.5) return lerp(uv, 0.05, 1.5, 25, 75);
  if (uv <= 3.0) return lerp(uv, 1.5, 3.0, 75, 100);
  if (uv <= 7.0) return 100;
  return lerp(uv, 7.0, 11.0, 100, 75);
}

function humidityModifier(rh) {
  if (rh >= 35 && rh <= 75) return { factor: 1.0, efficiency: "optimal" };
  if (rh > 75) {
    return {
      factor: lerp(rh, 75, 100, 1.0, 0.85),
      efficiency: "reduced_damp_pollen",
    };
  }
  return {
    factor: lerp(rh, 35, 15, 1.0, 0.9),
    efficiency: "reduced_dry_nectar",
  };
}

function ledState(subscore) {
  if (subscore >= 70) return "ok";
  if (subscore >= 30) return "warn";
  return "block";
}

function selectQeopSpecies(tempC, score) {
  if (score < 20) return [];
  const species = ["Bombus terrestris (Buff-tailed Bumblebee)"];
  if (tempC >= 11 && score >= 40) {
    species.push("Bombus pascuorum (Common Carder Bee)");
  }
  if (tempC >= 15 && score >= 65) {
    species.push("Bombus lapidarius (Red-tailed Bumblebee)");
  }
  if (tempC >= 17 && score >= 75) {
    species.push("Osmia bicornis (Red Mason Bee)");
  }
  return species;
}

// Deterministic spring diurnal curve for instant time-scrubber previews
function diurnalWeatherForHour(hour) {
  const h = ((hour % 24) + 24) % 24;
  const isDay = h >= 6 && h <= 20;
  const sunArc = isDay ? Math.sin(((h - 6) / 14) * Math.PI) : 0;
  const diurnalWave = Math.sin(((h - 9) / 24) * 2 * Math.PI);

  const uv_index = round(clamp(5.8 * sunArc, 0, 9), 2);
  const temp_c = round(clamp(15.5 + 5.5 * diurnalWave, 4, 30), 1);
  const wind_ms = round(clamp(2.2 + 1.4 * Math.sin(h * 0.55), 0.5, 8), 2);
  const rain_mm_h = 0.0;
  const cloud_cover = round(clamp(0.22 + 0.12 * Math.cos(h * 0.4), 0.08, 0.5), 2);
  const humidity_pct = round(clamp(68 - (temp_c - 15) * 2.2, 35, 95), 1);

  return {
    temp_c,
    rain_mm_h,
    uv_index,
    wind_ms,
    wind_gust_ms: 0.4,
    wind_dir_deg: 220,
    cloud_cover,
    humidity_pct,
  };
}

// Fallback if an incoming payload omits cloud_cover / gusts / direction
function normalizeExtendedWeather(w, simHour) {
  const isDay = simHour >= 6 && simHour <= 20;
  const clearSkyUv = isDay ? 6.5 * Math.sin(((simHour - 6) / 14) * Math.PI) : 0;

  let cloudCover = w.cloud_cover;
  if (cloudCover === undefined || Number.isNaN(Number(cloudCover))) {
    if (w.rain_mm_h > 0.2) {
      cloudCover = clamp(0.75 + w.rain_mm_h * 0.08, 0.75, 1.0);
    } else if (clearSkyUv > 0.4) {
      cloudCover = clamp(1 - w.uv_index / clearSkyUv, 0.08, 0.95);
    } else {
      cloudCover = 0.35;
    }
  }

  return {
    ...w,
    cloud_cover: round(clamp(Number(cloudCover), 0, 1), 2),
    wind_gust_ms: round(
      w.wind_gust_ms !== undefined && !Number.isNaN(Number(w.wind_gust_ms))
        ? Number(w.wind_gust_ms)
        : Math.max(0, Number(w.wind_ms) - 4.0) * 0.6,
      2
    ),
    wind_dir_deg: Math.round(
      w.wind_dir_deg !== undefined && !Number.isNaN(Number(w.wind_dir_deg))
        ? Number(w.wind_dir_deg)
        : 225
    ),
  };
}

function computeArDirectives(w, foraging, simHour) {
  const score = foraging.score;

  // 1. Sky & Sun
  const isDay = simHour >= 6 && simHour <= 20;
  const sunElevation = isDay ? Math.sin(((simHour - 6) / 14) * Math.PI) : 0;
  const sunIntensity = clamp((w.uv_index / 6.0) * (1 - w.cloud_cover * 0.5), 0, 1);
  const lightMode =
    !isDay || w.uv_index <= 0.05
      ? "night"
      : w.uv_index < 1.3
        ? "low_light"
        : w.cloud_cover > 0.65
          ? "overcast"
          : "bright";

  // 2. Clouds & Rain
  const cloudCount = Math.round(lerp(w.cloud_cover, 0.05, 0.95, 1, 9));
  const cloudDarkness = clamp(
    w.cloud_cover * 0.55 + Math.min(0.45, w.rain_mm_h * 0.22),
    0,
    1
  );
  const rainIntensity = clamp(w.rain_mm_h / 3.0, 0, 1);
  const rainSlantDeg = Math.round(clamp(w.wind_ms * 3.2, 0, 32));

  // 3. Bee State Machine & Flight Physics
  let beeMode = "foraging";
  if (!isDay || score < 18) {
    beeMode = "resting_at_home";
  } else if (w.rain_mm_h >= 0.8) {
    beeMode = "sheltering_by_leaf";
  } else if (score < 32 || simHour >= 19.25) {
    beeMode = "returning_home";
  } else if (w.wind_ms >= 5.2 || w.wind_gust_ms >= 2.0) {
    beeMode = "adjusting_to_wind";
  }

  const activeBeeCount =
    beeMode === "resting_at_home" ? 0 : score >= 72 ? 3 : score >= 42 ? 2 : 1;

  const tempSpeed = lerp(w.temp_c, 8, 22, 0.45, 1.15);
  const lightSpeed = w.uv_index < 1.2 ? 0.65 : 1.0;
  const speedMult = clamp(
    tempSpeed * lightSpeed * (w.rain_mm_h > 0.3 ? 0.7 : 1.0),
    0.25,
    1.25
  );

  const turbulence = clamp((w.wind_ms - 1.5) / 8.0 + w.wind_gust_ms / 10.0, 0, 1);
  const flightRadius = clamp(lerp(score, 20, 95, 0.3, 1.0), 0.25, 1.0);
  const pollenGatherRate =
    foraging.pollen_efficiency === "reduced_damp_pollen"
      ? round(lerp(w.humidity_pct, 75, 100, 0.9, 0.35), 2)
      : 1.0;

  // 4. Species-Specific Flower Health, Openness & Bee Attraction Weights
  const daisyOpen = clamp(
    (w.uv_index >= 1.2 ? 1.0 : lerp(w.uv_index, 0.1, 1.2, 0.2, 0.85)) *
      (1 - clamp(w.rain_mm_h / 1.5, 0, 0.8)),
    0.15,
    1.0
  );
  const daisyHealth = clamp(
    0.45 + 0.35 * daisyOpen + 0.2 * (1 - clamp(Math.abs(w.temp_c - 19) / 15, 0, 1)),
    0.2,
    1.0
  );

  const buttercupOpen = clamp(
    (w.uv_index >= 0.8 ? 0.95 : 0.35) * (1 - clamp(w.rain_mm_h / 2.5, 0, 0.65)),
    0.2,
    1.0
  );
  const buttercupHealth = clamp(
    0.5 +
      0.3 * (1 - clamp(Math.abs(w.humidity_pct - 65) / 50, 0, 1)) +
      0.2 * buttercupOpen,
    0.25,
    1.0
  );

  const lavenderOpen = clamp(
    0.55 +
      0.45 * clamp(w.temp_c / 22, 0, 1) * (1 - clamp(w.rain_mm_h / 3.0, 0, 0.5)),
    0.3,
    1.0
  );
  const lavenderHealth = clamp(
    0.4 + 0.4 * clamp((w.temp_c - 8) / 16, 0, 1) + 0.2 * clamp(w.uv_index / 5, 0, 1),
    0.25,
    1.0
  );

  const rawWeights = {
    daisy: round(daisyOpen * daisyHealth * (1 - turbulence * 0.4), 2),
    buttercup: round(buttercupOpen * buttercupHealth, 2),
    lavender: round(lavenderOpen * lavenderHealth * (1 + turbulence * 0.2), 2),
  };

  // Respect planters removed/added interactively in AR
  const flowerWeights = {
    daisy: runtime.activePlanters.daisy ? rawWeights.daisy : 0,
    buttercup: runtime.activePlanters.buttercup ? rawWeights.buttercup : 0,
    lavender: runtime.activePlanters.lavender ? rawWeights.lavender : 0,
  };

  const preferredOrder = Object.entries(flowerWeights)
    .filter(([, weight]) => weight > 0)
    .sort((a, b) => b[1] - a[1])
    .map(([name]) => name);

  return {
    sky: {
      sun_elevation: round(sunElevation, 3),
      sun_intensity: round(sunIntensity, 2),
      light_mode: lightMode,
    },
    clouds: {
      count: cloudCount,
      darkness: round(cloudDarkness, 2),
      drift_speed: round(0.15 + w.wind_ms * 0.12, 2),
      heading_deg: w.wind_dir_deg,
    },
    rain: {
      active: w.rain_mm_h >= 0.1,
      intensity: round(rainIntensity, 2),
      slant_deg: rainSlantDeg,
      heading_deg: w.wind_dir_deg,
    },
    bees: {
      mode: beeMode,
      active_count: activeBeeCount,
      speed_mult: round(speedMult, 2),
      turbulence: round(turbulence, 2),
      flight_radius: round(flightRadius, 2),
      pollen_gather_rate: pollenGatherRate,
      preferred_flowers: preferredOrder,
    },
    flowers: {
      daisy: {
        active: runtime.activePlanters.daisy,
        health: round(daisyHealth, 2),
        openness: round(daisyOpen, 2),
        nectar_regen_per_sec: round(0.8 + daisyHealth * daisyOpen * 2.2, 2),
        glow_intensity: round(daisyOpen * daisyHealth, 2),
        target_weight: flowerWeights.daisy,
      },
      buttercup: {
        active: runtime.activePlanters.buttercup,
        health: round(buttercupHealth, 2),
        openness: round(buttercupOpen, 2),
        nectar_regen_per_sec: round(1.0 + buttercupHealth * buttercupOpen * 2.0, 2),
        glow_intensity: round(buttercupOpen * buttercupHealth, 2),
        target_weight: flowerWeights.buttercup,
      },
      lavender: {
        active: runtime.activePlanters.lavender,
        health: round(lavenderHealth, 2),
        openness: round(lavenderOpen, 2),
        nectar_regen_per_sec: round(0.9 + lavenderHealth * lavenderOpen * 2.4, 2),
        glow_intensity: round(lavenderOpen * lavenderHealth, 2),
        target_weight: flowerWeights.lavender,
      },
    },
  };
}

function buildStatePacket(weather, simHour) {
  const extWeather = normalizeExtendedWeather(weather, simHour);

  const sT = scoreTemp(extWeather.temp_c);
  const sW = scoreWind(extWeather.wind_ms);
  const sR = scoreRain(extWeather.rain_mm_h);
  const sU = scoreUv(extWeather.uv_index);
  const { factor: mH, efficiency: pollenEfficiency } = humidityModifier(
    extWeather.humidity_pct
  );

  // Weighted comfort mean + Liebig's Law limiting-factor gate + humidity modifier
  const base = 0.35 * sT + 0.25 * sW + 0.25 * sR + 0.15 * sU;
  const subscores = { temp: sT, uv: sU, wind: sW, rain: sR };

  let minKey = "temp";
  let minVal = sT;
  for (const [k, v] of Object.entries(subscores)) {
    if (v < minVal) {
      minKey = k;
      minVal = v;
    }
  }

  const gate = Math.min(1.0, minVal / 35.0);
  const finalScore = Math.round(clamp(base * gate * mH, 0, 100));
  const limitingFactor = minVal < 70 ? minKey : "none";
  const status =
    finalScore >= 70
      ? "OPTIMAL"
      : finalScore >= 30
        ? "CONSTRAINED"
        : "UNFAVOURABLE";

  const notes = {
    none: "Favourable micro-climate across QEOP meadows.",
    rain: "Rainfall suppresses bumblebee wing lift and floral foraging.",
    wind: "Strong wind gusts destabilise meadow flight corridors.",
    temp: "Temperature outside optimal Bombus thoracic flight range.",
    uv: "Low solar light reduces diurnal foraging activity.",
  };

  let note = notes[limitingFactor];
  if (pollenEfficiency === "reduced_damp_pollen" && extWeather.rain_mm_h < 0.2) {
    note += " High humidity (>75% RH) may cause damp pollen clumping.";
  }

  const foragingObj = {
    score: finalScore,
    status,
    limiting_factor: limitingFactor,
    pollen_efficiency: pollenEfficiency,
    factors: {
      temp: { subscore: Math.round(sT), led: ledState(sT) },
      uv: { subscore: Math.round(sU), led: ledState(sU) },
      wind: { subscore: Math.round(sW), led: ledState(sW) },
      rain: { subscore: Math.round(sR), led: ledState(sR) },
    },
  };

  return {
    schema_version: "1.0",
    timestamp_utc: new Date().toISOString(),
    site: {
      name: "Queen Elizabeth Olympic Park",
      lat: QEOP_LAT,
      lon: QEOP_LON,
    },
    provenance: {
      mode: runtime.mode,
      scenario: runtime.scenario,
      weather_status:
        runtime.mode === "live_qeop" ? "live_open_meteo" : "synthetic",
      ecology_status: "modelled_index",
      species_baseline: "QEOP 2025 Biodiversity Action Plan (67 bee species)",
    },
    control: {
      mode: runtime.mode,
      scenario: runtime.scenario,
      paused: runtime.paused,
    },
    weather: {
      temp_c: round(extWeather.temp_c, 1),
      rain_mm_h: round(extWeather.rain_mm_h, 2),
      uv_index: round(extWeather.uv_index, 2),
      wind_ms: round(extWeather.wind_ms, 2),
      wind_gust_ms: extWeather.wind_gust_ms,
      wind_dir_deg: extWeather.wind_dir_deg,
      cloud_cover: extWeather.cloud_cover,
      humidity_pct: round(extWeather.humidity_pct, 1),
    },
    foraging: foragingObj,
    ar_context: {
      active_species: selectQeopSpecies(extWeather.temp_c, finalScore),
      note,
      sim_hour: round(simHour, 2),
    },
    ar_directives: computeArDirectives(extWeather, foragingObj, simHour),
  };
}

// ---------------- RUNTIME STATE & TELEMETRY ----------------
const runtime = {
  startedAtMs: Date.now(),
  mode: "synthetic", // synthetic | live_qeop | scenario | what_if
  scenario: "spring_meadow_cycle",
  paused: false,
  simHour: 7.0,
  manualWeather: { ...SCENARIOS.spring_optimal },
  cachedLiveWeather: { ...SCENARIOS.december_winter },
  lastLiveFetchMs: 0,
  activePlanters: {
    daisy: true,
    buttercup: true,
    lavender: true,
  },

  // Monitoring metrics
  lastGeneratorTickMs: 0,
  mqttConnected: false,
  physicalDeviceOnline: false,
  lastDeviceStatusMs: 0,
  packetsProcessed: 0,

  latestPacket: null,
  history: [],
};

function recordAndBroadcast(weather, simHour, appendHistory = true) {
  const packet = buildStatePacket(weather, simHour);
  runtime.latestPacket = packet;
  runtime.simHour = simHour;
  runtime.packetsProcessed += 1;

  if (appendHistory) {
    runtime.history.push({
      t: packet.timestamp_utc,
      sim_hour: packet.ar_context.sim_hour,
      score: packet.foraging.score,
      temp_c: packet.weather.temp_c,
      wind_ms: packet.weather.wind_ms,
      rain_mm_h: packet.weather.rain_mm_h,
      uv_index: packet.weather.uv_index,
      humidity_pct: packet.weather.humidity_pct,
      cloud_cover: packet.weather.cloud_cover,
    });
    if (runtime.history.length > HISTORY_LIMIT) {
      runtime.history.shift();
    }
  }

  if (mqttClient.connected) {
    mqttClient.publish(TOPIC_STATE, JSON.stringify(packet), {
      qos: 1,
      retain: true,
    });
  }

  return packet;
}

// ---------------- LIVE QEOP OPEN-METEO FETCHER ----------------
async function fetchLiveQeopWeather(force = false) {
  const now = Date.now();
  if (!force && now - runtime.lastLiveFetchMs < LIVE_POLL_MS) {
    return runtime.cachedLiveWeather;
  }

  const url =
    `https://api.open-meteo.com/v1/forecast?latitude=${QEOP_LAT}&longitude=${QEOP_LON}` +
    `&current=temperature_2m,relative_humidity_2m,precipitation,wind_speed_10m,wind_gusts_10m,wind_direction_10m,cloud_cover,uv_index&wind_speed_unit=ms`;

  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    const cur = data.current || {};

    runtime.cachedLiveWeather = {
      temp_c: Number(cur.temperature_2m ?? 8.0),
      rain_mm_h: Number(cur.precipitation ?? 0.0),
      uv_index: Number(cur.uv_index ?? 0.5),
      wind_ms: Number(cur.wind_speed_10m ?? 4.0),
      wind_gust_ms: Number(cur.wind_gusts_10m ?? 0.0),
      wind_dir_deg: Number(cur.wind_direction_10m ?? 225),
      cloud_cover: Number(cur.cloud_cover ?? 50) / 100, // Open-Meteo returns 0-100%
      humidity_pct: Number(cur.relative_humidity_2m ?? 80.0),
    };
    runtime.lastLiveFetchMs = now;
    console.log("[Open-Meteo] Updated live QEOP weather:", runtime.cachedLiveWeather);
  } catch (err) {
    console.warn(`[Open-Meteo] Fetch failed, using cached values: ${err.message}`);
  }

  return runtime.cachedLiveWeather;
}

function currentClockHour() {
  const d = new Date();
  return d.getHours() + d.getMinutes() / 60;
}

setInterval(async () => {
  if (runtime.mode === "live_qeop" && !runtime.paused) {
    const w = await fetchLiveQeopWeather(true);
    recordAndBroadcast(w, currentClockHour(), true);
  }
}, LIVE_POLL_MS);

// ---------------- TWO-WAY CONTROL HANDLER ----------------
async function applyControl(cmd) {
  if (!cmd || typeof cmd !== "object") return runtime.latestPacket;

  // Handle interactive AR planter add/remove events
  if (
    cmd.event === "planter_updated" &&
    typeof cmd.species === "string" &&
    cmd.species in runtime.activePlanters
  ) {
    runtime.activePlanters[cmd.species] = Boolean(cmd.active);
    if (runtime.latestPacket) {
      return recordAndBroadcast(runtime.latestPacket.weather, runtime.simHour, false);
    }
    return runtime.latestPacket;
  }

  if (typeof cmd.paused === "boolean") {
    runtime.paused = cmd.paused;
  }

  if (typeof cmd.scenario === "string" && SCENARIOS[cmd.scenario]) {
    runtime.mode = "scenario";
    runtime.scenario = cmd.scenario;
    runtime.paused = false;
    const preset = SCENARIOS[cmd.scenario];
    runtime.manualWeather = { ...preset };
    return recordAndBroadcast(preset, preset.sim_hour, true);
  }

  if (cmd.weather && typeof cmd.weather === "object") {
    runtime.mode = "what_if";
    runtime.scenario = "ar_what_if";
    for (const key of [
      "temp_c",
      "rain_mm_h",
      "uv_index",
      "wind_ms",
      "wind_gust_ms",
      "wind_dir_deg",
      "cloud_cover",
      "humidity_pct",
    ]) {
      if (cmd.weather[key] !== undefined && !Number.isNaN(Number(cmd.weather[key]))) {
        runtime.manualWeather[key] = Number(cmd.weather[key]);
      }
    }
    const hour =
      cmd.sim_hour !== undefined ? Number(cmd.sim_hour) : runtime.simHour;
    return recordAndBroadcast(runtime.manualWeather, hour, true);
  }

  if (cmd.sim_hour !== undefined && !Number.isNaN(Number(cmd.sim_hour))) {
    const targetHour = clamp(Number(cmd.sim_hour), 0, 23.95);
    runtime.mode = "synthetic";
    runtime.scenario = "time_scrub";
    runtime.paused = true; // Pause auto-ticks while user inspects scrubbed time
    const scrubbedWeather = diurnalWeatherForHour(targetHour);
    return recordAndBroadcast(scrubbedWeather, targetHour, true);
  }

  if (typeof cmd.mode === "string") {
    if (cmd.mode === "live_qeop") {
      runtime.mode = "live_qeop";
      runtime.scenario = "live_open_meteo";
      runtime.paused = false;
      const liveW = await fetchLiveQeopWeather(true);
      return recordAndBroadcast(liveW, currentClockHour(), true);
    }
    if (cmd.mode === "synthetic") {
      runtime.mode = "synthetic";
      runtime.scenario = "spring_meadow_cycle";
      runtime.paused = false;
    }
    if (cmd.mode === "what_if") {
      runtime.mode = "what_if";
      runtime.scenario = "ar_what_if";
      return recordAndBroadcast(runtime.manualWeather, runtime.simHour, false);
    }
  }

  // Re-broadcast current packet if only play/pause toggled
  if (runtime.latestPacket) {
    return recordAndBroadcast(runtime.latestPacket.weather, runtime.simHour, false);
  }
  return runtime.latestPacket;
}

// ---------------- MQTT CLIENT ----------------
const mqttClient = mqtt.connect(MQTT_URL, {
  clientId: `qeop-ingestion-${Math.random().toString(16).slice(2, 8)}`,
  reconnectPeriod: 2000,
});

mqttClient.on("connect", () => {
  runtime.mqttConnected = true;
  console.log(`[MQTT] Connected to ${MQTT_URL_SAFE}`);
  mqttClient.subscribe([TOPIC_CONTROL, TOPIC_DEVICE_STATUS], { qos: 1 });
  if (runtime.latestPacket) {
    mqttClient.publish(TOPIC_STATE, JSON.stringify(runtime.latestPacket), {
      qos: 1,
      retain: true,
    });
  }
});

mqttClient.on("close", () => {
  runtime.mqttConnected = false;
});

mqttClient.on("error", (err) => {
  console.warn(`[MQTT] Error: ${err.message}`);
});

mqttClient.on("message", async (topic, payload) => {
  try {
    const data = JSON.parse(payload.toString("utf8"));
    if (topic === TOPIC_CONTROL) {
      console.log("[MQTT Control]", data);
      await applyControl(data);
    } else if (topic === TOPIC_DEVICE_STATUS) {
      runtime.physicalDeviceOnline = Boolean(data.online);
      runtime.lastDeviceStatusMs = Date.now();
      console.log("[MQTT Device Status]", runtime.physicalDeviceOnline);
    }
  } catch (err) {
    console.warn(`[MQTT] Invalid JSON on ${topic}: ${err.message}`);
  }
});

// ---------------- EXPRESS REST API ----------------
const app = express();
app.use(cors());
app.use(express.json());

// 1. Generator ingestion endpoint
app.post("/ingest", (req, res) => {
  runtime.lastGeneratorTickMs = Date.now();
  const body = req.body || {};
  const w = body.weather;

  if (!w || typeof w.temp_c !== "number") {
    return res.status(400).json({ error: "Missing weather payload" });
  }

  // Keep monitoring heartbeat green, but only overwrite state in active synthetic mode
  if (runtime.mode !== "synthetic" || runtime.paused) {
    return res.json({
      accepted: true,
      applied: false,
      reason: runtime.paused ? "paused" : `mode=${runtime.mode}`,
    });
  }

  const simHour =
    typeof body.sim_hour === "number" ? body.sim_hour : runtime.simHour;
  const packet = recordAndBroadcast(w, simHour, true);
  res.json({ accepted: true, applied: true, score: packet.foraging.score });
});

// 2. Latest enriched state
app.get("/api/latest", (req, res) => {
  res.json(runtime.latestPacket);
});

// 3. Rolling 120-point history for frontend charts
app.get("/api/history", (req, res) => {
  res.json({
    count: runtime.history.length,
    limit: HISTORY_LIMIT,
    points: runtime.history,
  });
});

// 4. Available showcase scenarios
app.get("/api/scenarios", (req, res) => {
  res.json({ scenarios: Object.keys(SCENARIOS), presets: SCENARIOS });
});

// 5. Two-way REST control endpoint (mirrors MQTT <prefix>/control)
app.post("/api/control", async (req, res) => {
  const updated = await applyControl(req.body);
  res.json(updated);
});

// 6. System tracking & health monitoring endpoint
app.get("/api/monitor", (req, res) => {
  const now = Date.now();
  const lastIngestAgeMs =
    runtime.lastGeneratorTickMs > 0 ? now - runtime.lastGeneratorTickMs : null;
  const generatorOnline =
    lastIngestAgeMs !== null && lastIngestAgeMs < GENERATOR_TIMEOUT_MS;

  res.json({
    status:
      runtime.mqttConnected && (generatorOnline || runtime.mode !== "synthetic")
        ? "healthy"
        : "degraded",
    generator_online: generatorOnline,
    last_ingest_age_ms: lastIngestAgeMs,
    mqtt_connected: runtime.mqttConnected,
    mqtt_broker: MQTT_URL_SAFE,
    topic_prefix: TOPIC_PREFIX,
    physical_device_online: runtime.physicalDeviceOnline,
    active_mode: runtime.mode,
    active_scenario: runtime.scenario,
    paused: runtime.paused,
    active_planters: runtime.activePlanters,
    packets_processed: runtime.packetsProcessed,
    history_points: runtime.history.length,
    uptime_sec: Math.floor((now - runtime.startedAtMs) / 1000),
  });
});

// Seed an immediate initial state so /api/latest is populated before tick #1
recordAndBroadcast(SCENARIOS.spring_optimal, 7.0, false);

app.listen(PORT, "0.0.0.0", () => {
  console.log(`Ingestion API listening on http://0.0.0.0:${PORT}`);
  console.log(`MQTT State Topic: ${TOPIC_STATE}`);
});