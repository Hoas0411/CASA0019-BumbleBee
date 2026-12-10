# The recognition target: the painted 3D print itself (V16)

The phone looks for **the painted print** (`model_*.png`): photos of the physical model, each rectified to a top view and registered to
the STL, so the AR park stands exactly on the object. There is no card. Everything the app needs is embedded by
`node tools/make-target-data.mjs` into `src/target-data.js` (3 photos) and `src/steep-data.js` (3 photos + 2 pre-warped copies). Building the page around them is not part of this repository folder yet.

| File | What it is |
| --- | --- |
| `model_front.png`, `model_angled.png`, `model_topdown.png` | the three recognition photos (965 × 1005 px each, from IMG_2900 front, IMG_2901 oblique, IMG_2898 top-down with hard sun shadows), rectified into the same frame |
| `target.mind` | those three photos compiled (what the app searches first) |
| `target_steep.mind`, `steep-warps.json` | the same three plus two copies of `model_front.png` seen by a virtual camera tilted +60° and −60° (found from steep angles, handed back to the real tracker; see `src/oblique.js`) |
| `registration/` | how the photos were registered to the STL (`seg.py`, `rect.py`, `rect.json`, the STL height map); the original camera photos are not in the repository |
| `compile.py`, `compile.html`, `grey.py`, `warp_target.py` | the tools below |

## Geometry

The STL footprint is 146.74 × 152.18 mm. A photo is registered to it as a 1000 × 1037 px frame (0.014674 cm per pixel) that shows the STL
top view mirrored left-right (the same orientation the old print target had): stadium lower-left, buildings along the top. The photos are then
cropped to the board, 965 × 1005 px, so no table shows at the right and bottom edges; `src/image-target.js` therefore uses
`TARGET = 965 × 1005` and `PARK_BOX = 1000 × 1037` (the footprint reaches 3.5 % / 3.1 % beyond the cropped image). Park cm to target pixels:
`u = 500 − x / s`, `v = 518.5 − z / s`, `s = 0.014674`.

Registration (`registration/rect.py`): the four board corners of a photo (colour segmentation, `seg.py`) give a first homography to the frame; ECC
then refines it against the STL height map. The overlays matched rivers, stadium and buildings well for four photos (correlation 0.81–0.85);
the strongly oblique IMG_2902 is weaker (0.64). The mapping target pixel → photo pixel is `inv(H0) @ W` (`rect.json`).

## What was measured (the five photos, 2026-12-10)

* **Grey conversion.** The red channel, contrast-stretched (`grey.py` = `src/input-prep.js`), gives the most MindAR match points on the painted model
  (3306 vs 3123 green, 3247 luminance) and found the model in all five leave-one-out photo tests (green too; luminance missed one, IMG_2898).
* **Painted vs card vs unpainted print** (synthetic planar views, 18 trials per cell, the method of the earlier card evaluation;
  hit counts at apparent width 420 / 320 / 260 / 200 px × tilt 0 / 20 / 35 / 50°): painted 18 18 17 15 · 18 18 18 14 · 18 18 17 12 · 17 11 12 5; card
  18 17 13 10 · 15 17 12 7 · 16 16 11 7 · 15 9 9 2; copper unpainted print 18 18 18 14 · 18 18 18 16 · 18 14 15 12 · 12 17 14 7. No false alarms
  for the painted model (0 / 18). With blur and dim light all three are weak and alike. These are planar warps: no relief parallax, no glare.
* **Leave-one-out on the real photos** (targets from the other photos, the held-out one is the query, 720 px analysis frame): found 5 / 5,
  corner error 1.0–5.3 % of the board width.
* **The whole app on the photos** (built page, real MindAR, a photo as the camera picture; the page and the test script are not part of this folder): see `../../README.md`.

Choosing three photos: the front photo (soft light), the oblique one and the top-down one with hard shadows cover different light and angle; the
fourth front photo and the strongly oblique one were kept out as independent test photos.

## Rebuilding the target (new photos of the model, or after repainting)

1. Photograph the print on a plain table, board fully in view, matte light, no flash. Several angles and light conditions help.
2. Register each photo (`registration/rect.py`: put the four board corners in `quads`, orientation = stadium lower-left, buildings on top) and
   save the rectified 1000 × 1037 images; crop to the board (e.g. `[:1005, :965]`) as `model_*.png`. Keep the same frame for all of them.
3. Compile and embed (compiling runs in headless Chromium; 10–25 s per image with software rendering):

```sh
python3 tools/target/compile.py tools/target/model_front.png,tools/target/model_angled.png,tools/target/model_topdown.png tools/target/target.mind
LONGEST=720 python3 tools/target/warp_target.py /tmp/steep "60:0,-60:0"          # copies of model_front.png: w_60_0.png, w_m60_0.png, warps.json
python3 tools/target/compile.py tools/target/model_front.png,tools/target/model_angled.png,tools/target/model_topdown.png,/tmp/steep/w_60_0.png,/tmp/steep/w_m60_0.png tools/target/target_steep.mind
```

   then write `tools/target/steep-warps.json` as `{"originals": 3, "copies": [{"tilt": 60, "T": …, "size": [W, H], "source": 0}, …]}` from
   `/tmp/steep/warps.json` (`source` = the index of the photo the copy was made from; the copies must be compiled after the photos, in this order), and run

```sh
node tools/make-target-data.mjs      # writes src/target-data.js and src/steep-data.js
npm test
```

If the number of photos changes, `STEEP_ORIGINALS` follows from `steep-warps.json`. If the crop size changes, update `TARGET` in `src/image-target.js`.

## Notes

* Every target image and every camera frame goes through the same grey conversion (`grey.py` / `src/input-prep.js`); never compile with `--raw` for the app.
* Keep the model as photographed: repainting, adding labels or changing parts changes what the recogniser sees. Matte paint is better than glossy
  (specular highlights move with the viewpoint; this is a hypothesis, not measured).
