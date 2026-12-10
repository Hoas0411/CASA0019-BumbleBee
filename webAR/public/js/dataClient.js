import { CONFIG } from "./config.js";

const TOPIC_STATE = `${CONFIG.TOPIC_PREFIX}/state`;
const TOPIC_CONTROL = `${CONFIG.TOPIC_PREFIX}/control`;

class DataClient {
  constructor() {
    this.mqttClient = null;
    this.connected = false;
    this.latest = null;
    this.history = [];
    this.monitor = null;
  }

  start() {
    this._fetchInitialHistory();
    this._connectMqtt();
    this._pollMonitor();
    setInterval(() => this._pollMonitor(), CONFIG.MONITOR_POLL_MS);
  }

  async _fetchInitialHistory() {
    try {
      const [histRes, latestRes] = await Promise.all([
        fetch(`${CONFIG.API_BASE}/history`),
        fetch(`${CONFIG.API_BASE}/latest`),
      ]);
      if (histRes.ok) {
        const hist = await histRes.json();
        this.history = Array.isArray(hist.points) ? hist.points : [];
        window.dispatchEvent(new CustomEvent("pollinator:history", { detail: this.history }));
      }
      if (latestRes.ok) {
        const pkt = await latestRes.json();
        if (pkt) this._handlePacket(pkt, false);
      }
    } catch {
      // Backend offline (standalone preview): seed a clean sample packet
      this._handlePacket(this._fallbackPacket(), true);
    }
  }

  _connectMqtt() {
    if (typeof window.mqtt === "undefined") return;
    this.mqttClient = window.mqtt.connect(CONFIG.MQTT_WS_URL, {
      clientId: `qeop-webar-${Math.random().toString(16).slice(2, 8)}`,
      reconnectPeriod: 2500,
    });

    this.mqttClient.on("connect", () => {
      this.connected = true;
      this.mqttClient.subscribe(TOPIC_STATE, { qos: 1 });
      window.dispatchEvent(new CustomEvent("pollinator:connection", { detail: { connected: true } }));
    });

    this.mqttClient.on("close", () => {
      this.connected = false;
      window.dispatchEvent(new CustomEvent("pollinator:connection", { detail: { connected: false } }));
    });

    this.mqttClient.on("message", (topic, payload) => {
      if (topic !== TOPIC_STATE) return;
      try {
        const pkt = JSON.parse(payload.toString("utf8"));
        this._handlePacket(pkt, true);
      } catch (err) {
        console.warn("[DataClient] Bad MQTT JSON:", err);
      }
    });
  }

  async _pollMonitor() {
    try {
      const res = await fetch(`${CONFIG.API_BASE}/monitor`);
      if (!res.ok) return;
      this.monitor = await res.json();
      window.dispatchEvent(new CustomEvent("pollinator:monitor", { detail: this.monitor }));
    } catch {
      // Ignore while backend is stopped
    }
  }

  _handlePacket(packet, appendHistory) {
    this.latest = packet;
    if (appendHistory) {
      this.history.push({
        t: packet.timestamp_utc,
        sim_hour: packet.ar_context?.sim_hour ?? 12,
        score: packet.foraging?.score ?? 0,
        temp_c: packet.weather?.temp_c ?? 0,
        wind_ms: packet.weather?.wind_ms ?? 0,
        rain_mm_h: packet.weather?.rain_mm_h ?? 0,
        uv_index: packet.weather?.uv_index ?? 0,
        humidity_pct: packet.weather?.humidity_pct ?? 60,
      });
      if (this.history.length > CONFIG.HISTORY_LIMIT) this.history.shift();
    }
    window.dispatchEvent(new CustomEvent("pollinator:update", { detail: packet }));
  }

  async sendControl(cmd) {
    if (this.mqttClient && this.connected) {
      this.mqttClient.publish(TOPIC_CONTROL, JSON.stringify(cmd), { qos: 1 });
    }
    try {
      const res = await fetch(`${CONFIG.API_BASE}/control`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(cmd),
      });
      if (res.ok) {
        const updated = await res.json();
        if (updated) this._handlePacket(updated, false);
      }
    } catch {
      // Ignore if running standalone without backend
    }
  }

  setMode(mode) { return this.sendControl({ mode }); }
  setScenario(scenario) { return this.sendControl({ scenario }); }
  setTimeHour(sim_hour) { return this.sendControl({ sim_hour }); }
  setPaused(paused) { return this.sendControl({ paused }); }

  _fallbackPacket() {
    return {
      timestamp_utc: new Date().toISOString(),
      provenance: { mode: "synthetic", scenario: "spring_optimal", weather_status: "synthetic" },
      control: { mode: "synthetic", scenario: "spring_optimal", paused: false },
      weather: { temp_c: 21.0, rain_mm_h: 0.0, uv_index: 5.2, wind_ms: 1.8, humidity_pct: 54.0, cloud_cover: 0.2 },
      foraging: {
        score: 94,
        status: "OPTIMAL",
        limiting_factor: "none",
        pollen_efficiency: "optimal",
        factors: {
          temp: { subscore: 100, led: "ok" },
          uv: { subscore: 100, led: "ok" },
          wind: { subscore: 100, led: "ok" },
          rain: { subscore: 100, led: "ok" },
        },
      },
      ar_context: {
        active_species: [
          "Bombus terrestris (Buff-tailed Bumblebee)",
          "Bombus pascuorum (Common Carder Bee)",
          "Bombus lapidarius (Red-tailed Bumblebee)",
        ],
        note: "Favourable micro-climate across QEOP meadows.",
        sim_hour: 13.0,
      },
    };
  }
}

export const dataClient = new DataClient();