import { createParkScene } from "../ar/scene.js";
import { createSimulation } from "../ar/engine.js";
import { createImageARController } from "../ar/image-ar.js";
import { applyViewportToThreeCamera } from "./viewport.js";
import { STEEP_ORIGINALS } from "../ar/steep-data.js";

const BUILD = "2026-12-15c";   // shown by ?debug, so a phone can tell which version of the page it really loaded

// Loads MindAR directly in the browser without needing a Vite/esbuild bundle
async function loadMindAR() {
  if (globalThis.__BUMBLEBEE_MINDAR) return globalThis.__BUMBLEBEE_MINDAR;
  if (globalThis.MINDAR?.IMAGE) return globalThis.MINDAR.IMAGE;
  const mod = await import("../vendor/mind-ar/mindar-image.prod.js");
  const lib = mod.Controller ? mod : (mod.default || globalThis.MINDAR?.IMAGE);
  if (!lib?.Controller) throw new Error("MindAR Controller could not be loaded.");
  globalThis.__BUMBLEBEE_MINDAR = lib;
  return lib;
}

export class StageAdapter {
  constructor(hostEl) {
    this.hostEl = hostEl || document.getElementById("ar-canvas-host");
    this.hostEl.innerHTML = "";
    this.latestViewport = null;
    this.latestPacket = null;
    this.disposed = false;

    // 1. Mount teammate's 3D park maquette + bees + flowers + weather
    this.park = createParkScene({ container: this.hostEl });

    // Remove scene.js's 200x200 ground plane (0xd5e0d1) and 22x22 shadow plane so the background is transparent
    this.park.scene.children
      .filter((obj) => obj.isMesh && (obj.geometry?.parameters?.width === 200 || obj.geometry?.parameters?.width === 22))
      .forEach((obj) => obj.removeFromParent());

    // 2. Start bee & weather simulation (1 primary + 7 companions sharing one flower nectar pool)
    const resourcePool = new Map();
    this.sim = createSimulation({ resourcePool, manageResources: true });
    this.companionSims = Array.from({ length: 7 }, (_, i) =>
      createSimulation({
        seed: i + 1,
        name: `Bumble ${i + 2}`,
        startDelay: 0.4 + i * 0.45,
        restOffset: (i % 3) * 0.35,
        cruiseY: 3.2 + (i % 3) * 0.35,
        resourcePool,
        manageResources: false,
      })
    );
    this.activeBeeCount = 0;

    // 3. Wire MindAR image-target camera controller
    // The phone's motion sensor is combined with the picture so the model stays fixed in place (?gyro=0 turns it off, for comparing).
    // ?gyroDelay=<ms> shifts how long the model is drawn behind the sensor, for a phone whose camera is slower or faster than expected.
    const query = new URLSearchParams(location.search);
    const gyroDelay = Number(query.get("gyroDelay"));
    this.ar = createImageARController({
      park: this.park,
      loadLibrary: loadMindAR,
      onStatus: (info) => this._updateArUI(info),
      gyro: query.get("gyro") !== "0",
      anchorOptions: query.get("gyroDelay") !== null && Number.isFinite(gyroDelay) ? { displayDelay: Math.min(250, Math.max(0, gyroDelay)) } : {},
    });

    // 4. Add a floating Start/Stop Camera AR button (camera requires a user click)
    this._mountArControls();

    // 4b. Activity label above the main bee ("Gathering pollen", "Resting at home", ...)
    this._mountBeeLabel();

    // 4c. Open the page with ?debug to see what the recogniser is doing (for finding out why a model is not found)
    if (new URLSearchParams(location.search).has("debug")) this._mountDebug();

    // 5. Pipe live MQTT weather packets into the AR simulation
    window.addEventListener("pollinator:update", (e) => this._applyPacket(e.detail));

    // 6. Keep the 3D park centered beside the collapsible charts panel
    window.addEventListener("pollinator:viewport", (e) => {
      this.latestViewport = e.detail;
      if (!this.ar.isActive && !this.park.beeEye) {
        applyViewportToThreeCamera(this.park.camera, e.detail);
      }
    });

    // 7. Main render + AR tracking + simulation loop
    let last = performance.now();
    const loop = (now) => {
      if (this.disposed) return;
      this.rafId = requestAnimationFrame(loop);
      const dt = Math.min(0.1, Math.max(0.001, (now - last) / 1000));
      last = now;

      const snapshot = this.sim.tick(dt);
      snapshot.activeBeeCount = this.activeBeeCount;
      snapshot.companions =
        this.activeBeeCount > 1
          ? this.companionSims.slice(0, this.activeBeeCount - 1).map((s) => s.tick(dt))
          : [];

      if (this.latestPacket) {
        const w = this.latestPacket.weather || {};
        snapshot.liveWeather = {
          rain_mm_h: Number(w.rain_mm_h ?? 0),
          uv_index: Number(w.uv_index ?? 4),
          wind_ms: Number(w.wind_ms ?? 2),
          cloud_cover: Number(w.cloud_cover ?? (w.rain_mm_h > 0.2 ? 0.85 : 0.2)),
          temp_c: Number(w.temp_c ?? 18),
          sim_hour: Number(this.latestPacket.ar_context?.sim_hour ?? 13),
        };
      }

      this.ar.update();
      this.park.update(snapshot, dt);
      this._updateBeeLabel(snapshot, dt);

      if (!this.ar.isActive && !this.park.beeEye && this.latestViewport) {
        applyViewportToThreeCamera(this.park.camera, this.latestViewport);
      }
    };
    this.rafId = requestAnimationFrame(loop);
  }

  _applyPacket(packet) {
    if (!packet?.weather) return;
    this.latestPacket = packet;
    const w = packet.weather;
    const score = Number(packet.foraging?.score ?? 0);

    // 0% -> 0 bees; 1–100% -> scales 1..8 bees proportionally
    this.activeBeeCount =
      score <= 0 ? 0 : Math.max(1, Math.min(8, Math.ceil((score / 100) * 8)));

    // Map live backend weather -> teammate engine's 'sunny' | 'windy' | 'rainy'
    const mode =
      w.rain_mm_h >= 0.3 ? "rainy" :
      w.wind_ms >= 5.0   ? "windy" : "sunny";

    const allSims = [this.sim, ...this.companionSims];
    for (const s of allSims) {
      s.setWeather(mode);
      if (Number.isFinite(w.wind_dir_deg)) {
        s.setWindDirection(w.wind_dir_deg);
      }
      if (typeof packet.control?.paused === "boolean") {
        s.setPaused(packet.control.paused);
      }
    }
  }

  _mountArControls() {
    // The button lives in the top bar next to Live / Replay (styled in style.css): on desktop it no longer sits on top of the timeline,
    // on a phone it stays clear of the bottom sheet.
    const bar = document.querySelector(".top-right-controls") || document.body;

    this.statusEl = document.createElement("div");
    this.statusEl.className = "ar-status";
    this.statusEl.setAttribute("role", "status");

    this.btn = document.createElement("button");
    this.btn.type = "button";
    this.btn.className = "ar-btn";
    this.btn.textContent = "Start Camera AR";

    this.btn.addEventListener("click", async () => {
      if (this.ar.isActive || this.ar.isStarting) {
        this.ar.stop();
        return;
      }
      try {
        await this.ar.start();
      } catch (err) {
        console.error("[AR] Failed to start:", err);
      }
    });

    bar.prepend(this.btn);
    bar.append(this.statusEl);
  }

  // ── Diagnostics (?debug) ───────────────────────────────────────────
  _mountDebug() {
    const el = document.createElement("pre");
    el.className = "ar-debug";
    document.body.appendChild(el);
    this._lastState = "-";
    window.addEventListener("pollinator:ar", (e) => { this._lastState = e.detail.state || "-"; });
    setInterval(() => {
      const d = this.ar.diagnostics;
      const secure = window.isSecureContext && !!navigator.mediaDevices?.getUserMedia;
      el.textContent =
        `build ${BUILD} · photos ${STEEP_ORIGINALS}\n` +
        `state ${this._lastState} · camera ${secure ? "ok" : "BLOCKED (needs https)"}\n` +
        `analysis ${d.analysis?.join("x")} · ${d.fps} fps · steep ${d.steep ? "on" : "off"}\n` +
        `found ok ${d.tracked} / rejected ${d.rejected} / steep ${d.steepMatches}\n` +
        `dist ${Math.round(d.dist)} cm · elev ${Math.round(d.elevation)}° · target ${d.target}\n` +
        `size ${this.ar.placement.scale.toFixed(2)}x · ${this.ar.placement.layout} · ${this.ar.steadiness}\n` +
        (this.ar.gyroEnabled
          ? `motion sensor ${d.gyro.sensor} · ${d.gyro.used ? "model fixed by sensor" : "picture only"} · ${d.gyro.state}\n` +
            `  turn ${Math.round(d.gyro.rate)}°/s · off by ${d.gyro.residual.toFixed(2)}° · re-anchored ${d.gyro.reanchors}× · strikes ${d.gyro.strikes}`
          : "motion sensor off (?gyro=0)");
    }, 500);
  }

  // ── Bee activity label ─────────────────────────────────────────────
  // An HTML pill that follows the main bee. The engine already names what the bee is doing (character.label, <= 28 characters);
  // scene.getScreenAnchor('bee') gives the screen position above it (and says when the bee is hidden behind the model or off screen).
  _mountBeeLabel() {
    const layer = document.createElement("div");
    layer.className = "bee-label-layer";
    layer.setAttribute("aria-hidden", "true");
    const el = document.createElement("div");
    el.className = "bee-label";
    el.innerHTML = '<span class="bee-label-star">✦</span><span class="bee-label-text"></span>';
    layer.appendChild(el);
    document.body.appendChild(layer);
    this.beeLabel = { el, text: el.querySelector(".bee-label-text"), label: "", shown: false, x: 0, y: 0, halfW: 60, frame: 0 };
  }

  _updateBeeLabel(snapshot, dt) {
    const L = this.beeLabel;
    if (!L) return;
    const label = snapshot.character?.label || "";
    const wanted = this.activeBeeCount > 0 && label && !this.park.beeEye && !document.hidden;
    // the anchor involves an occlusion ray: ask for it every other frame and glide the label in between
    let anchor = L.anchor;
    if (wanted && (L.frame++ & 1) === 0) {
      anchor = this.park.getScreenAnchor?.("bee") || null;
      L.anchor = anchor;
    }
    if (!wanted || !anchor?.visible) {
      if (L.shown) { L.shown = false; L.el.classList.remove("show"); }
      L.anchor = null; L.frame = 0;
      return;
    }
    if (label !== L.label) {
      L.label = label;
      L.text.textContent = label;
      L.halfW = L.el.offsetWidth / 2 || 60;
      L.el.classList.remove("swap"); void L.el.offsetWidth; L.el.classList.add("swap");   // small pop when the activity changes
    }
    const w = window.innerWidth, h = window.innerHeight;
    const tx = Math.min(w - L.halfW - 8, Math.max(L.halfW + 8, anchor.x));
    const ty = Math.min(h - 8, Math.max(44, anchor.y - 6));
    if (!L.shown) { L.x = tx; L.y = ty; L.shown = true; L.el.classList.add("show"); }
    else {
      const k = 1 - Math.exp(-dt * 12);          // ~80 ms glide: keeps the text from trembling with the tracked pose
      L.x += (tx - L.x) * k; L.y += (ty - L.y) * k;
    }
    L.el.style.transform = `translate3d(${Math.round(L.x * 2) / 2}px, ${Math.round(L.y * 2) / 2}px, 0) translate(-50%, -100%)`;
  }

  _updateArUI({ state, message, active, starting }) {
    const busy = Boolean(active || starting);
    document.body.classList.toggle("ar-active", busy);
    window.dispatchEvent(new CustomEvent("pollinator:ar", { detail: { active: busy, starting: Boolean(starting), state } }));

    if (busy) {
      this.btn.textContent = starting ? "Starting Camera..." : "Stop Camera AR";
      this.btn.classList.add("is-on");
    } else {
      this.btn.textContent = "Start Camera AR";
      this.btn.classList.remove("is-on");

      // Un-arm the AR reveal so the park model and bees come back when Camera AR stops
      if (state === "stopped" || state === "error") {
        this.park.root.visible = true;
        this.park.setTrackingVisibility?.(1);
        this.park.playIntro?.();
        this.park.resize?.();
      }
    }
    // Once the model is recognised there is nothing to tell the person: the banner would only cover the view (it comes back when the model
    // is lost or an error needs reading). The ?debug overlay below is separate and only exists when the page is opened with ?debug.
    if (message && state !== "stopped" && state !== "tracking") {
      this.statusEl.textContent = message;
      this.statusEl.classList.add("show");
    } else {
      this.statusEl.classList.remove("show");
    }
  }

  resetView() {
    this.park?.setView?.("overview");
  }

  handOffToTeammate() {
    return this.hostEl;
  }
}