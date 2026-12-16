import { dataClient } from "./dataClient.js";
import { ChartsController } from "./charts.js";
import { ViewportController, applyViewportToThreeCamera, applyViewportToStageGroup } from "./viewport.js";
import { StageAdapter } from "./stageAdapter.js";
import { BottomSheet } from "./sheet.js";

const hudRoot = document.getElementById("hud-root");
const sidePanel = document.getElementById("side-panel");
const canvasHost = document.getElementById("ar-canvas-host");

const viewport = new ViewportController(hudRoot, sidePanel);
// Phones: the panel is a bottom sheet (peek / half / full). Wider screens keep the side drawer.
const sheet = new BottomSheet({
  hudRoot,
  grip: document.getElementById("sheet-grip"),
  viewport,
  dock: document.getElementById("bottom-stage-ui"),
});
const charts = new ChartsController(dataClient);
const stage = new StageAdapter(canvasHost);

// Trigger initial camera offset once DOM has measured sidebar width
requestAnimationFrame(() => viewport._emit(viewport.progress));

// Expose clean global integration contract for your teammate's Three.js WebAR code
window.PollinatorApp = {
  get latestPacket() { return dataClient.latest; },
  get viewport() { return viewport.current; },
  mountExternalThreeScene: () => stage.handOffToTeammate(),
  applyViewportToThreeCamera,
  applyViewportToStageGroup,
  sendControl: (cmd) => dataClient.sendControl(cmd),
};

// 1. Panel Collapse / Expand Buttons
document.getElementById("btn-collapse-inside").addEventListener("click", () => viewport.toggle(false));
document.getElementById("btn-expand-panel").addEventListener("click", () => viewport.toggle(true));

// 1b. Camera AR on a phone: tuck the sheet down to its summary strip so the camera picture stays clear
window.addEventListener("pollinator:ar", (e) => {
  if (e.detail.active && sheet.active) sheet.setState("peek");
});

// 2. Left Panel Tabs (Now | 24h | 7d / 30d)
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => {
    const target = btn.dataset.tab;
    document.querySelectorAll(".tab-btn").forEach((b) => {
      const active = b.dataset.tab === target;
      b.classList.toggle("active", active);
      b.setAttribute("aria-selected", String(active));
    });
    document.querySelectorAll(".tab-pane").forEach((p) => {
      p.classList.toggle("active", p.id === `tab-${target}`);
    });
  });
});

// 3. Top-Right Live / Replay Mode Toggle
document.getElementById("btn-mode-live").addEventListener("click", () => dataClient.setMode("live_qeop"));
document.getElementById("btn-mode-replay").addEventListener("click", () => dataClient.setMode("synthetic"));

// 4. Showcase Scenario Pills
document.querySelectorAll(".chip-btn[data-scenario]").forEach((btn) => {
  btn.addEventListener("click", () => {
    document.querySelectorAll(".chip-btn[data-scenario]").forEach((b) => b.classList.remove("active"));
    btn.classList.add("active");
    dataClient.setScenario(btn.dataset.scenario);
  });
});

// 5. Play / Pause Button
document.getElementById("btn-play-pause").addEventListener("click", () => {
  const currentlyPaused = Boolean(dataClient.latest?.control?.paused);
  dataClient.setPaused(!currentlyPaused);
});

// 6. About & System Monitor Modal
const modal = document.getElementById("about-modal");
document.getElementById("btn-about-index").addEventListener("click", () => modal.classList.remove("hidden"));
document.getElementById("btn-close-modal").addEventListener("click", () => modal.classList.add("hidden"));
modal.addEventListener("click", (e) => { if (e.target === modal) modal.classList.add("hidden"); });

// 7. Data Event Bindings
window.addEventListener("pollinator:history", (e) => charts.setHistory(e.detail));
window.addEventListener("pollinator:update", (e) => charts.update(e.detail));

window.addEventListener("pollinator:connection", (e) => {
  document.getElementById("conn-dot")?.classList.toggle("online", e.detail.connected);
});

window.addEventListener("pollinator:monitor", (e) => {
  const m = e.detail;
  const setBadge = (id, online, okText, offText) => {
    const el = document.getElementById(id);
    el.textContent = online ? okText : offText;
    el.className = `m-val ${online ? "ok" : "off"}`;
  };
  setBadge("mon-generator", m.generator_online, "Online", "Waiting");
  setBadge("mon-mqtt", m.mqtt_connected, "Connected", "Offline");
  setBadge("mon-device", m.physical_device_online, "Connected (LWT)", "Disconnected");
  document.getElementById("mon-stats").textContent = `${m.packets_processed} pkts · ${m.uptime_sec}s${m.demo ? " · demo data in this page" : ""}`;
});

dataClient.start();