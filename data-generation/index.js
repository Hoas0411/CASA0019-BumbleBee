// procedural weather generator

const INGEST_URL = process.env.INGEST_URL || "http://localhost:3000/ingest";
const INTERVAL_MS = Number(process.env.INTERVAL_MS) || 2000;
const SIM_MINUTES_PER_TICK = Number(process.env.SIM_MINUTES_PER_TICK) || 15;
const DRY_RUN = process.env.DRY_RUN === "true";

// some maths helpers
const clamp = (val, min, max) => Math.min(max, Math.max(min, val));
const round = (val, dp = 2) => Number(val.toFixed(dp));

// random walk algo
function driftToward(current, target, pull, noise) {
  const randomStep = (Math.random() * 2 - 1) * noise;
  return current + (target - current) * pull + randomStep;
}

// initial simulation state 
const state = {
  simHour: 7.0,        // starts at 07:00 so demos immediately show morning warmup
  dayTempOffset: 0.0,  // slow multi-hour warm/cool weather front (-3 to +3 °C)
  cloudCover: 0.25,    // 0.0 (clear) -> 1.0 (heavy overcast)
  rainMmH: 0.0,        // mm/hour
  tempC: 12.0,         // °C
  windBaseMs: 2.2,     // m/s steady breeze
  windGustMs: 0.0,     // m/s temporary gust that decays over ticks
  humidityPct: 68.0,   // % relative humidity
  windDirDeg: 225.0,   // ° the wind blows from (drifts slowly)
};

function generateNextReading() {
  // 1. advance simulated clock (loops 0.0 -> 24.0)
  state.simHour = (state.simHour + SIM_MINUTES_PER_TICK / 60) % 24;
  const h = state.simHour;

  // 2. evolve weather front & cloud cover smoothly
  state.dayTempOffset = clamp(driftToward(state.dayTempOffset, 0, 0.03, 0.25), -3.5, 3.5);
  state.cloudCover = clamp(driftToward(state.cloudCover, 0.35, 0.05, 0.09), 0, 1);

  // 3. rainfall: builds naturally when clouds are thick, tapers off when clouds clear
  if (state.cloudCover > 0.72) {
    const rainTarget = (state.cloudCover - 0.7) * 12; // up to ~3.6 mm/h
    state.rainMmH = clamp(driftToward(state.rainMmH, rainTarget, 0.35, 0.4), 0, 6.0);
  } else {
    state.rainMmH = state.rainMmH > 0.05 ? state.rainMmH * 0.55 : 0.0;
  }

  // 4. UV Index: daylight arc (06:00-20:00, peak at 13:00), can be blocked by clouds
  const isDaylight = h >= 6 && h <= 20;
  const sunArc = isDaylight ? Math.sin(((h - 6) / 14) * Math.PI) : 0;
  const cloudAttenuation = 1 - 0.75 * state.cloudCover;
  const uvIndex = clamp(6.5 * sunArc * cloudAttenuation + (isDaylight ? (Math.random() - 0.5) * 0.15 : 0), 0, 9);

  // 5. temperature: peaks around 15:00, cools slightly under clouds and rain
  const diurnalWave = Math.sin(((h - 9) / 24) * 2 * Math.PI); // min at 03:00, max at 15:00
  const tempTarget =
    15.5 +
    5.5 * diurnalWave +
    state.dayTempOffset -
    state.cloudCover * 1.6 * sunArc -
    Math.min(2.5, state.rainMmH * 0.7);
  state.tempC = clamp(driftToward(state.tempC, tempTarget, 0.25, 0.2), 2, 32);

  // 6. wind: smooth baseline + occasional decaying gusts (gustier during rain)
  state.windBaseMs = clamp(driftToward(state.windBaseMs, 2.4 + state.cloudCover * 1.8, 0.12, 0.45), 0.3, 8.5);
  state.windGustMs *= 0.6; // gusts fade smoothly over ~3-4 ticks
  const gustChance = state.rainMmH > 0 ? 0.28 : 0.1;
  if (Math.random() < gustChance) {
    state.windGustMs += 1.5 + Math.random() * 3.5;
  }
  const windMs = clamp(state.windBaseMs + state.windGustMs, 0.2, 13.0);

  // 7. humidity is inversely proportional to temperature BUT spikes during clouds/rain
  const humidityTarget =
    66 -
    (state.tempC - 15) * 2.3 +
    state.cloudCover * 14 +
    (state.rainMmH > 0 ? 18 : 0);
  state.humidityPct = clamp(driftToward(state.humidityPct, humidityTarget, 0.3, 1.5), 28, 99);

  state.windDirDeg = (state.windDirDeg + (Math.random() * 2 - 1) * 8 + 360) % 360;

  return {
    timestamp_utc: new Date().toISOString(),
    sim_hour: round(state.simHour, 2),
    source: "synthetic",
    weather: {
      temp_c: round(state.tempC, 1),
      rain_mm_h: round(state.rainMmH, 2),
      uv_index: round(uvIndex, 2),
      wind_ms: round(windMs, 2),
      wind_gust_ms: round(state.windGustMs, 2),
      wind_dir_deg: Math.round(state.windDirDeg),
      cloud_cover: round(state.cloudCover, 2),   // 0.0 (clear) -> 1.0 (overcast)
      humidity_pct: round(state.humidityPct, 1),
    },
  };
}

async function tick() {
  const payload = generateNextReading();

  if (DRY_RUN) {
    console.log("[DRY RUN]", JSON.stringify(payload));
    return;
  }

  try {
    const res = await fetch(INGEST_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(3000),
    });

    if (!res.ok) {
      console.warn(`[WARN] API responded with HTTP ${res.status}`);
    } else {
      const w = payload.weather;
      console.log(
        `[SENT] ${String(Math.floor(payload.sim_hour)).padStart(2, "0")}:00 | ` +
          `${w.temp_c}°C | UV ${w.uv_index} | Wind ${w.wind_ms} m/s | ` +
          `Rain ${w.rain_mm_h} mm/h | RH ${w.humidity_pct}%`
      );
    }
  } catch (err) {
    // keeps running if the ingestion API is still booting up in Docker Compose
    console.warn(`[RETRY NEXT TICK] Could not reach ${INGEST_URL}: ${err.message}`);
  }
}

console.log(`Generator started -> POST ${INGEST_URL} every ${INTERVAL_MS}ms`);
tick();
const timer = setInterval(tick, INTERVAL_MS);

// clean shutdown for "docker compose down"
for (const sig of ["SIGINT", "SIGTERM"]) {
  process.on(sig, () => {
    clearInterval(timer);
    console.log("Generator stopped.");
    process.exit(0);
  });
}