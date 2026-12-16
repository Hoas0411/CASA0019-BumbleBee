# CASA0019 · BumbleBee

**Physical Device**

<p align="center">
  <img src="docs/images/physical_device_front.jpg" width="48%">
  <img src="docs/images/physical_device_back.jpg" width="48%">
</p>

**How does today's weather change what a bumblebee can do in Queen Elizabeth Olympic Park?**

BumbleBee turns weather data into a *foraging score* for bumblebees (*Bombus*) in Queen Elizabeth Olympic Park (QEOP), London, and shows it three ways: a live dashboard, an animated 3D model of the park, and a camera AR experience in which the painted 3D-printed park model comes to life on a phone.

Coursework for CASA0019 Sensor Data Visualisation (UCL CASA), 2026/27.

<!-- Add the live website link here once it is deployed. -->

<p align="center">
  <img src="docs/images/dashboard-desktop.png" alt="Desktop dashboard: foraging score, weather factors and the animated 3D park" width="820">
</p>

<p align="center">
  <img src="docs/images/dashboard-mobile.png" alt="Mobile dashboard with a swipe-up bottom sheet" width="260">
</p>

<!-- Add photographs or a short recording of the camera AR here. -->

*Screenshots of the web app with simulated weather (Spring scenario, 13:00).*

---

## Overview

The project is an interactive exhibit with four parts: a physical sandbox model of the park, a bee-movement device, a digital interface and AR. This repository holds the software.

| Part | What it does |
|---|---|
| **Dashboard** | Foraging score (0–100), four weather factors, scenarios (Spring, Windy, Shower, Winter), Live / Replay modes, a 24-hour foraging timeline with a time slider, and charts. On phones the charts sit in a swipe-up bottom sheet. |
| **3D park** | A low-poly Three.js model of QEOP. Sun, clouds and rain follow the weather; bees move between nests and flowers and show what they are doing ("Leaving the nest", "Gathering pollen"). Daisy, buttercup and lavender planters can be switched on and off. |
| **Camera AR** | Recognises the painted 3D print through the phone camera and overlays the virtual park. One finger turns it, two fingers resize it. |
| **Backend** | Weather generator, foraging model and MQTT broker that keep the dashboard, AR and physical device on one shared state. |

## Foraging score

Each factor gets a 0–100 sub-score, combined as:

```text
comfort = 0.35 × temperature + 0.25 × wind + 0.25 × rain + 0.15 × UV
```

The result is limited by the weakest factor (Liebig's law of the minimum: if any factor is below 35 the score is scaled down) and by a humidity modifier for damp, clumping pollen. **70–100 Optimal · 30–69 Constrained · 0–29 Unfavourable.** The model is in `ingestion/server.js`; thresholds are informed by *Bombus* foraging studies and the local context by the QEOP 2025 Biodiversity Action Plan (67 bee species). It is an interpretive visualisation, not a validated prediction of individual bee behaviour.

## Camera AR

- **Recognition.** [MindAR](https://github.com/hiukim/mind-ar-js) matches the camera image against photographs of the painted print, including perspective-warped copies for steeper viewing angles.
- **A steady model.** The print never moves, so the phone's motion sensor supplies the rotation and the picture supplies the position. The model stays fixed when the phone is still, does not fly about when it shakes, is held in place for a few seconds if the print leaves the picture, and still follows you as you walk around it. Without a usable sensor it falls back to the picture alone (`webAR/ar/src/pose-anchor.js`).
- **Placement.** The model lies flat in front of the print, however the print is displayed.

**To use it:** open the site in Safari (iPhone) or Chrome (Android), tap **Start Camera AR**, allow camera and, on iPhone, *Motion & Orientation*, then point at the print in good light. Address options: `?debug` shows recogniser and sensor status, `&gyro=0` turns the steadying off, `&gyroDelay=<ms>` shifts its timing (default 50).

## Architecture



MQTT topics sit under `student/CASA0019/bumblebee/qeop/pollinator`: `/state` (backend → clients), `/control` (clients → backend: scenario, hour, pause, mode, what-if weather, planters) and `/device/status` (device → backend). The same control is available over HTTP: `GET /api/latest`, `/api/history`, `/api/scenarios`, `/api/monitor` and `POST /api/control`.

**Standalone mode.** With no backend reachable, the web app runs its own copy of the generator and scoring model in the browser, so everything except the physical-device link still works. The scoring code is cut out of `ingestion/server.js` by `tools/build-static.mjs`, so the two stay in step.

## Run it

```bash
docker compose up -d --build         # whole system: open http://localhost:8080
node tools/build-static.mjs          # website only: writes dist/ (Node.js 18+)
cd webAR/ar && npm install && npm test
```

All tests pass except one known failure in `visual-layers.test.mjs` (overhead weather framing).

## Put it online

Phones only allow the camera on https, so host the site somewhere with a permanent link. No server is needed:

- **Cloudflare Pages / Netlify / Vercel:** run the build above and drag `dist/` onto the host's upload page.
- **GitHub Pages:** the repository must be public on a free account. Once, set **Settings → Pages → Source → GitHub Actions**; after that every push to `main` runs `.github/workflows/pages.yml` and publishes the site.

The Docker stack is only needed for MQTT and the physical device.

## Repository layout

```text
broker/            Mosquitto configuration
data-generation/   Simulated weather generator
ingestion/         Foraging model, REST API, MQTT control
webAR/public/      Dashboard: pages, charts, controls
webAR/ar/src/      3D park, bee animation, camera AR
webAR/ar/tests/    Unit tests
webAR/ar/tools/    Builds the recognition targets from the photographs
tools/             build-static.mjs
.github/workflows/ GitHub Pages deployment
docs/images/       Screenshots for this README
```

## Physical installation

The sandbox model, bee-movement device and software share one state over MQTT, and the painted 3D print is the image target for camera AR.

<!-- To be completed by the hardware team: model design and fabrication, microcontroller and sensors, bee-movement mechanism, wiring, MQTT integration, photographs. -->

## Limitations

- Camera AR needs the painted model (or a photo of it) in view, good light and a viewing angle that is not too shallow.
- The motion-sensor steadying was checked in simulation and with automated tests; it needs more testing on real phones, and fast orbits around the model follow more loosely.
- Live weather comes from the Open-Meteo model, not a sensor in the park.
- Without a running backend there is no MQTT link to the physical device.

## Credits

Developed as a group project for CASA0019 Sensor Data Visualisation, Centre for Advanced Spatial Analysis (CASA), UCL, 2026/27. Built with [Three.js](https://threejs.org/), [MindAR](https://github.com/hiukim/mind-ar-js), [Chart.js](https://www.chartjs.org/), [MQTT.js](https://github.com/mqttjs/MQTT.js), [Eclipse Mosquitto](https://mosquitto.org/), Express, nginx and Docker. Weather data: [Open-Meteo](https://open-meteo.com/).

<!-- Add team members and individual contributions here. -->
