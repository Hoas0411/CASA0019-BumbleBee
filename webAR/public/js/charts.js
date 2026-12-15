// Renders the Now cards, fixed 24h synthetic cycle chart, 7d bar chart, 30d heatmap and timeline strip

const DAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const BASE_WEEKLY_HOURS = [9, 11, 6, 0, 10, 12, 8];
const BASE_30D_HOURS = [
  1, 4, 8, 10, 11, 7, 2, 0, 6, 9,
  10, 11, 6, 3, 5, 9, 12, 10, 4, 1,
  7, 9, 11, 9, 6, 0, 10, 12, 8, 9,
];

const OVERLAY_META = {
  temp_c: { label: "Temp (°C)", color: "#a7f3d0", max: 32 },
  wind_ms: { label: "Wind (m/s)", color: "#93c5fd", max: 12 },
  rain_mm_h: { label: "Rain (mm/h)", color: "#60a5fa", max: 5 },
  uv_index: { label: "UV Index", color: "#fde68a", max: 9 },
};

function formatHour(h) {
  const hrs = Math.floor(((h % 24) + 24) % 24);
  const mins = Math.round((h - Math.floor(h)) * 60) % 60;
  return `${String(hrs).padStart(2, "0")}:${String(mins).padStart(2, "0")}`;
}

// Fixed midnight-to-midnight (00:00..24:00) synthetic diurnal dataset in 1-hour increments
function buildSynthetic24hSeries() {
  const clamp = (v, min, max) => Math.min(max, Math.max(min, v));
  const lerp = (x, x0, x1, y0, y1) => y0 + clamp((x - x0) / (x1 - x0), 0, 1) * (y1 - y0);

  const scoreTemp = (t) =>
    t <= 5 ? 0 : t <= 10 ? lerp(t, 5, 10, 0, 50) : t <= 18 ? lerp(t, 10, 18, 50, 100) : t <= 25 ? 100 : t <= 34 ? lerp(t, 25, 34, 100, 0) : 0;
  const scoreWind = (w) =>
    w <= 3 ? 100 : w <= 6 ? lerp(w, 3, 6, 100, 40) : w <= 9 ? lerp(w, 6, 9, 40, 0) : 0;
  const scoreRain = (r) =>
    r <= 0 ? 100 : r <= 0.8 ? lerp(r, 0, 0.8, 100, 35) : r <= 2.0 ? lerp(r, 0.8, 2.0, 35, 0) : 0;
  const scoreUv = (uv) =>
    uv <= 0.05 ? 0 : uv <= 1.5 ? lerp(uv, 0.05, 1.5, 25, 75) : uv <= 3.0 ? lerp(uv, 1.5, 3.0, 75, 100) : uv <= 7.0 ? 100 : lerp(uv, 7.0, 11.0, 100, 75);

  return Array.from({ length: 25 }, (_, h) => {
    const hourMod = h % 24;
    const isDay = hourMod >= 6 && hourMod <= 20;
    const sunArc = isDay ? Math.sin(((hourMod - 6) / 14) * Math.PI) : 0;
    const diurnalWave = Math.sin(((hourMod - 9) / 24) * 2 * Math.PI);

    // Light passing afternoon shower at 15:00-16:00 so the Rain overlay & score dip are visible
    const rain_mm_h = h === 15 ? 1.4 : h === 16 ? 0.4 : 0.0;
    const uv_index = Number(clamp(5.8 * sunArc * (rain_mm_h > 0 ? 0.35 : 1), 0, 9).toFixed(2));
    const temp_c = Number(clamp(15.5 + 5.5 * diurnalWave - (rain_mm_h > 0 ? 1.6 : 0), 4, 30).toFixed(1));
    const wind_ms = Number(clamp(2.2 + 1.4 * Math.sin(hourMod * 0.55) + (rain_mm_h > 0 ? 1.8 : 0), 0.5, 8).toFixed(2));
    const rh = clamp(68 - (temp_c - 15) * 2.2 + (rain_mm_h > 0 ? 20 : 0), 35, 95);
    const mH = rh > 75 ? lerp(rh, 75, 100, 1.0, 0.85) : 1.0;

    const sT = scoreTemp(temp_c);
    const sW = scoreWind(wind_ms);
    const sR = scoreRain(rain_mm_h);
    const sU = scoreUv(uv_index);
    const base = 0.35 * sT + 0.25 * sW + 0.25 * sR + 0.15 * sU;
    const gate = Math.min(1.0, Math.min(sT, sW, sR, sU) / 35.0);
    const score = Math.round(clamp(base * gate * mH, 0, 100));

    return {
      label: `${String(h).padStart(2, "0")}:00`,
      score,
      temp_c,
      wind_ms,
      rain_mm_h,
      uv_index,
    };
  });
}

const SYNTHETIC_24H = buildSynthetic24hSeries();

// predict whether each hour (0..23) is flyable based on curve + active rain/wind
function estimate24hFlyability(packet) {
  const rainNow = packet?.weather?.rain_mm_h ?? 0;
  const windNow = packet?.weather?.wind_ms ?? 2;
  const currentH = Math.floor(packet?.ar_context?.sim_hour ?? 13);

  return Array.from({ length: 24 }, (_, h) => {
    if (h < 7 || h > 19) return "off";
    if (h === currentH) {
      const s = packet?.foraging?.score ?? 0;
      return s >= 60 ? "flyable" : s >= 30 ? "marginal" : "off";
    }
    const sunArc = Math.sin(((h - 6) / 14) * Math.PI);
    const localRain = Math.abs(h - currentH) <= 1 ? rainNow : 0;
    if (localRain >= 1.0 || windNow >= 7.5) return "off";
    return sunArc > 0.38 ? "flyable" : "marginal";
  });
}

const barValueLabelPlugin = {
  id: "barValueLabels",
  afterDatasetsDraw(chart) {
    const { ctx } = chart;
    const meta = chart.getDatasetMeta(0);
    ctx.save();
    ctx.fillStyle = "#f1f5ef";
    ctx.font = "600 11px Inter, sans-serif";
    ctx.textAlign = "center";
    meta.data.forEach((bar, i) => {
      const val = chart.data.datasets[0].data[i];
      ctx.fillText(String(val), bar.x, bar.y - 6);
    });
    ctx.restore();
  },
};

export class ChartsController {
  constructor(dataClient) {
    this.dataClient = dataClient;
    this.activeOverlay = "temp_c";
    this.isScrubbing = false;

    this._initLiveChart();
    this._initWeeklyChart();
    this._initHeatmap();
    this._initHourBlocks();
    this._bindInteractions();
    this._refreshLiveChart();
  }

  _initLiveChart() {
    const ctx = document.getElementById("live-trend-chart");
    if (!ctx || typeof Chart === "undefined") return;

    this.liveChart = new Chart(ctx, {
      type: "line",
      data: {
        labels: SYNTHETIC_24H.map((p) => p.label),
        datasets: [
          {
            label: "Foraging Score",
            data: SYNTHETIC_24H.map((p) => p.score),
            borderColor: "#f5bc1a",
            backgroundColor: "rgba(245, 188, 26, 0.16)",
            borderWidth: 2.2,
            fill: true,
            tension: 0.35,
            pointRadius: 0,
            yAxisID: "y",
          },
          {
            label: OVERLAY_META[this.activeOverlay].label,
            data: SYNTHETIC_24H.map((p) => p[this.activeOverlay]),
            borderColor: OVERLAY_META[this.activeOverlay].color,
            borderWidth: 1.6,
            borderDash: [4, 3],
            fill: false,
            tension: 0.35,
            pointRadius: 0,
            yAxisID: "y1",
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        plugins: {
          legend: {
            labels: { color: "#93a79c", boxWidth: 10, font: { size: 11 } },
          },
        },
        scales: {
          x: {
            ticks: {
              color: "#6e8378",
              autoSkip: false,
              maxRotation: 0,
              font: { size: 10 },
              callback: (_, idx) => (idx % 4 === 0 ? SYNTHETIC_24H[idx].label : ""),
            },
            grid: { display: false },
          },
          y: {
            min: 0,
            max: 100,
            ticks: { color: "#f5bc1a", stepSize: 25, font: { size: 10 } },
            grid: { color: "rgba(147, 167, 156, 0.12)" },
          },
          y1: {
            position: "right",
            min: 0,
            suggestedMax: OVERLAY_META[this.activeOverlay].max,
            ticks: { color: "#93a79c", maxTicksLimit: 4, font: { size: 10 } },
            grid: { display: false },
          },
        },
      },
    });
  }

  _initWeeklyChart() {
    const ctx = document.getElementById("weekly-bar-chart");
    if (!ctx || typeof Chart === "undefined") return;

    this.weeklyChart = new Chart(ctx, {
      type: "bar",
      data: {
        labels: DAYS,
        datasets: [
          {
            data: [...BASE_WEEKLY_HOURS],
            backgroundColor: "#f5bc1a",
            borderRadius: { topLeft: 5, topRight: 5 },
            borderSkipped: false,
            barPercentage: 0.52,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        layout: { padding: { top: 20 } },
        plugins: { legend: { display: false } },
        scales: {
          x: {
            ticks: { color: "#93a79c", font: { size: 11 } },
            grid: { display: false },
            border: { color: "#283d33" },
          },
          y: {
            display: false,
            min: 0,
            max: 14,
          },
        },
      },
      plugins: [barValueLabelPlugin],
    });
  }

  _initHeatmap() {
    const grid = document.getElementById("heatmap-grid");
    if (!grid) return;
    grid.innerHTML = "";

    BASE_30D_HOURS.forEach((hrs, idx) => {
      const cell = document.createElement("div");
      const level = hrs <= 1 ? "l0" : hrs <= 4 ? "l1" : hrs <= 8 ? "l2" : "l3";
      cell.className = `hm-cell ${level}`;
      cell.title = `Day ${idx + 1}: ${hrs} flyable hours`;
      grid.appendChild(cell);
    });
  }

  _initHourBlocks() {
    const container = document.getElementById("hour-blocks");
    if (!container) return;
    container.innerHTML = "";

    for (let h = 0; h < 24; h++) {
      const block = document.createElement("div");
      block.className = "hour-block";
      block.dataset.hour = String(h);
      block.title = `${String(h).padStart(2, "0")}:00`;
      block.addEventListener("click", () => this.dataClient.setTimeHour(h));
      container.appendChild(block);
    }
  }

  _bindInteractions() {
    // overlay toggles in 24h tab
    document.querySelectorAll(".mini-chip[data-overlay]").forEach((btn) => {
      btn.addEventListener("click", () => {
        document.querySelectorAll(".mini-chip[data-overlay]").forEach((b) => b.classList.remove("active"));
        btn.classList.add("active");
        this.activeOverlay = btn.dataset.overlay;
        this._refreshLiveChart();
      });
    });

    // time scrubber
    const scrubber = document.getElementById("time-scrubber");
    if (scrubber) {
      let scrubTimer = null;
      scrubber.addEventListener("pointerdown", () => { this.isScrubbing = true; });
      scrubber.addEventListener("pointerup", () => { this.isScrubbing = false; });
      scrubber.addEventListener("input", () => {
        const hour = Number(scrubber.value);
        document.getElementById("timeline-clock").textContent = formatHour(hour);
        clearTimeout(scrubTimer);
        scrubTimer = setTimeout(() => this.dataClient.setTimeHour(hour), 140);
      });
    }
  }

  // Kept as a no-op so app.js doesn't error; 24h chart stays fixed to the synthetic 00:00-24:00 cycle
  setHistory() {}

  update(packet) {
    if (!packet) return;
    const w = packet.weather || {};
    const f = packet.foraging || {};
    const factors = f.factors || {};
    const ctx = packet.ar_context || {};

    // Primary headline: Foraging score; Subtitle: X of 4 factors acceptable + reason
    const score = f.score ?? 0;
    const acceptableCount = ["temp", "rain", "uv", "wind"].filter(
      (k) => (factors[k]?.led || "block") !== "block"
    ).length;

    document.getElementById("headline-layers").textContent = `Foraging score: ${score}%`;
    document.getElementById("headline-sub").textContent =
      score >= 70
        ? `${acceptableCount} of 4 factors acceptable · Good weather for bees`
        : score >= 30
          ? `${acceptableCount} of 4 factors acceptable · Constrained by ${f.limiting_factor}`
          : `${acceptableCount} of 4 factors acceptable · Unfavourable (${f.limiting_factor})`;
    document.getElementById("collapsed-score-pill").textContent = `${score}%`;

    // Phone bottom-sheet summary line (always visible, even when the sheet is closed)
    const peekScore = document.getElementById("peek-score");
    if (peekScore) {
      peekScore.textContent = String(score);
      const why = f.limiting_factor && f.limiting_factor !== "none" ? f.limiting_factor : "";
      document.getElementById("peek-sub").textContent =
        score >= 70 ? "Good weather for bees" : score >= 30 ? `Limited by ${why || "weather"}` : `Unfavourable · ${why || "weather"}`;
    }

    // 4 Cards
    this._updateFactorCard("temp", `${Number(w.temp_c ?? 0).toFixed(1)} °C`, factors.temp?.led, {
      ok: "Pass", warn: "Cool", block: "Too cold",
    });
    this._updateFactorCard(
      "rain",
      (w.rain_mm_h ?? 0) <= 0.05 ? "None" : `${Number(w.rain_mm_h).toFixed(1)} mm/h`,
      factors.rain?.led,
      { ok: "Pass", warn: "Drizzle", block: "Rain" }
    );
    this._updateFactorCard("uv", `UV ${Number(w.uv_index ?? 0).toFixed(1)}`, factors.uv?.led, {
      ok: "Bright", warn: "Overcast", block: "Dark",
    });
    this._updateFactorCard("wind", `${Number(w.wind_ms ?? 0).toFixed(1)} m/s`, factors.wind?.led, {
      ok: "Calm", warn: "Breezy", block: "Gusty",
    });

    // Humidity
    const rhBanner = document.getElementById("humidity-banner");
    const rhVal = document.getElementById("val-humidity");
    const isDamp = f.pollen_efficiency === "reduced_damp_pollen";
    rhBanner.classList.toggle("damp", isDamp);
    rhVal.textContent = isDamp
      ? `${Math.round(w.humidity_pct)}% RH · Damp pollen (−eff.)`
      : `${Math.round(w.humidity_pct ?? 55)}% RH · Optimal pollen`;

    // Active species
    const speciesList = document.getElementById("species-list");
    const species = ctx.active_species || [];
    speciesList.innerHTML = species.length
      ? species.map((s) => `<li>${s}</li>`).join("")
      : "<li>Bumblebees sheltering in nest / foliage</li>";
    document.getElementById("ecological-note").textContent = ctx.note || "";

    const isLive = packet.provenance?.weather_status === "live_open_meteo";
    const simHour = ctx.sim_hour ?? 12;
    document.getElementById("provenance-title").textContent = isLive
      ? `Live QEOP · ${formatHour(simHour)}`
      : `Replay · ${packet.provenance?.scenario || "synthetic"} · ${formatHour(simHour)}`;
    document.getElementById("provenance-sub").textContent = isLive
      ? "Open-Meteo live weather · Modelled index"
      : "Synthetic diurnal weather · Modelled index";

    document.getElementById("btn-mode-live").classList.toggle("active", isLive);
    document.getElementById("btn-mode-replay").classList.toggle("active", !isLive);

    const playBtn = document.getElementById("btn-play-pause");
    playBtn.textContent = packet.control?.paused ? "▶" : "❚❚";

    if (!this.isScrubbing) {
      document.getElementById("timeline-clock").textContent = formatHour(simHour);
      document.getElementById("time-scrubber").value = String(simHour);
    }

    // Update 24 hour strip + today's bar in 7 day chart
    const states24 = estimate24hFlyability(packet);
    const activeH = Math.floor(simHour);
    document.querySelectorAll("#hour-blocks .hour-block").forEach((el, idx) => {
      el.className = `hour-block ${states24[idx]}${idx === activeH ? " current" : ""}`;
    });

    if (this.weeklyChart) {
      const todayFlyable = states24.filter((s) => s === "flyable").length;
      const dayIdx = (new Date().getDay() + 6) % 7; // Mon=0 .. Sun=6
      const updated = [...BASE_WEEKLY_HOURS];
      updated[dayIdx] = todayFlyable;
      this.weeklyChart.data.datasets[0].data = updated;
      this.weeklyChart.update("none");
    }
  }

  _updateFactorCard(key, valueText, led = "ok", labels) {
    const card = document.querySelector(`.factor-card[data-factor="${key}"]`);
    const valEl = document.getElementById(`val-${key}`);
    const statusEl = document.getElementById(`status-${key}`);
    if (!card || !valEl || !statusEl) return;

    valEl.textContent = valueText;
    statusEl.textContent = labels[led] || "Pass";
    statusEl.className = `factor-status ${led}`;
    card.classList.toggle("state-block", led === "block");

    const chip = document.getElementById(`peek-${key}`);          // compact copy of the card for the phone summary
    if (chip) {
      chip.textContent = `${card.querySelector(".factor-icon")?.textContent ?? ""} ${valueText.replace(/^UV /, "")}`;
      chip.className = `peek-chip ${led}`;
    }
  }

  _refreshLiveChart() {
    if (!this.liveChart) return;
    const meta = OVERLAY_META[this.activeOverlay];

    this.liveChart.data.labels = SYNTHETIC_24H.map((p) => p.label);
    this.liveChart.data.datasets[0].data = SYNTHETIC_24H.map((p) => p.score);
    this.liveChart.data.datasets[1].label = meta.label;
    this.liveChart.data.datasets[1].borderColor = meta.color;
    this.liveChart.data.datasets[1].data = SYNTHETIC_24H.map((p) => p[this.activeOverlay] ?? 0);
    this.liveChart.options.scales.y1.suggestedMax = meta.max;
    this.liveChart.update("none");
  }
}