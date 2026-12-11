import { createParkScene } from "/ar/scene.js";
import { createSimulation } from "/ar/engine.js";
import { createImageARController } from "/ar/image-ar.js";
import { applyViewportToThreeCamera } from "./viewport.js";

// Loads MindAR directly in the browser without needing a Vite/esbuild bundle
async function loadMindAR() {
  if (globalThis.__BUMBLEBEE_MINDAR) return globalThis.__BUMBLEBEE_MINDAR;
  if (globalThis.MINDAR?.IMAGE) return globalThis.MINDAR.IMAGE;
  const mod = await import("https://cdn.jsdelivr.net/npm/mind-ar@1.2.5/dist/mindar-image.prod.js");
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
    this.ar = createImageARController({
      park: this.park,
      loadLibrary: loadMindAR,
      onStatus: (info) => this._updateArUI(info),
    });

    // 4. Add a floating Start/Stop Camera AR button (camera requires a user click)
    this._mountArControls();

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
    const bar = document.createElement("div");
    bar.style.cssText =
      "position:fixed;right:16px;bottom:16px;z-index:30;display:flex;align-items:center;gap:10px;pointer-events:auto;";

    this.statusEl = document.createElement("span");
    this.statusEl.style.cssText =
      "font:500 12px/1.3 system-ui,sans-serif;color:#eef3ec;background:rgba(20,32,26,.82);padding:7px 12px;border-radius:999px;display:none;max-width:300px;";

    this.btn = document.createElement("button");
    this.btn.type = "button";
    this.btn.textContent = "Start Camera AR";
    this.btn.style.cssText =
      "font:600 13px/1 system-ui,sans-serif;color:#14201a;background:#f5bc1a;border:none;padding:10px 16px;border-radius:999px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.28);";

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

    bar.append(this.statusEl, this.btn);
    document.body.appendChild(bar);
  }

  _updateArUI({ state, message, active, starting }) {
    if (active || starting) {
      this.btn.textContent = starting ? "Starting Camera..." : "Stop Camera AR";
      this.btn.style.background = "#e05a47";
      this.btn.style.color = "#fff";
    } else {
      this.btn.textContent = "Start Camera AR";
      this.btn.style.background = "#f5bc1a";
      this.btn.style.color = "#14201a";

      // Un-arm the AR reveal so the park model and bees come back when Camera AR stops
      if (state === "stopped" || state === "error") {
        this.park.root.visible = true;
        this.park.setTrackingVisibility?.(1);
        this.park.playIntro?.();
        this.park.resize?.();
      }
    }
    if (message && state !== "stopped") {
      this.statusEl.textContent = message;
      this.statusEl.style.display = "inline-block";
    } else {
      this.statusEl.style.display = "none";
    }
  }

  resetView() {
    this.park?.setView?.("overview");
  }

  handOffToTeammate() {
    return this.hostEl;
  }
}