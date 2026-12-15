# Third-party libraries served with the site

The page used to load these from unpkg.com and cdn.jsdelivr.net. A phone (or school network) that cannot reach those hosts got only the page shell:
no 3D park, no data, no Camera AR button. They are now served from this folder, so the site works from any static host without outside requests
(except live weather from Open-Meteo).

| Folder | Library | Version | Licence |
| --- | --- | --- | --- |
| `three/` | three.js (`build/three.module.js` and the three add-ons the app imports: OrbitControls, STLLoader, BufferGeometryUtils) | 0.170.0 | MIT |
| `chartjs/` | Chart.js (`chart.umd.js`) | 4.4.4 | MIT |
| `mqtt/` | MQTT.js (`mqtt.min.js`) | 5.18.0 | MIT |
| `mind-ar/` | MindAR image tracking (`mindar-image.prod.js` and the two chunks it imports) | 1.2.5 | MIT |

`index.html` maps `three` and `three/addons/` to `./vendor/three/...` (import map) and loads Chart.js and MQTT.js from here; `js/stageAdapter.js` imports MindAR from here.
