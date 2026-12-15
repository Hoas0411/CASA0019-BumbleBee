import { Matrix4, MathUtils } from 'three';
import { MODEL_SPEC } from './model-spec.js';


export const TARGET = Object.freeze({ width: 965, height: 1005 });          // what the recogniser was compiled from (photos cropped to the board)
// The STL footprint (14.674 x 15.218 cm) in target pixels. The photos were registered to it as a 1000 x 1037 px frame, then cropped to
// 965 x 1005 px so no table shows at the right and bottom edges; the footprint reaches a little beyond the image there.
export const PARK_BOX = Object.freeze({ x: 0, y: 0, w: 1000, h: 1037 });
/** Centre of the park box: x from the left, y UP from the bottom (anchor pixels). */
export const PARK_CENTRE = Object.freeze({ x: PARK_BOX.x + PARK_BOX.w / 2, y: TARGET.height - (PARK_BOX.y + PARK_BOX.h / 2) });
// mean of both directions (they agree to 0.01 %)
export const TARGET_CM_PER_PX = (MODEL_SPEC.footprint.w / PARK_BOX.w + MODEL_SPEC.footprint.d / PARK_BOX.h) / 2;

const s = TARGET_CM_PER_PX, ground = MODEL_SPEC.ground;
// park (cm) -> centred anchor pixels, then -> bottom-left-origin anchor pixels
const parkToAnchor = new Matrix4().set(
  -1 / s, 0, 0, 0,
  0, 0, 1 / s, 0,
  0, 1 / s, 0, -ground / s,
  0, 0, 0, 1,
);
const centreToCorner = new Matrix4().makeTranslation(PARK_CENTRE.x, PARK_CENTRE.y, 0);
const parkToCorner = new Matrix4().multiplyMatrices(centreToCorner, parkToAnchor);
const toCentimetres = new Matrix4().makeScale(s, s, s);
const scratch = new Matrix4();

/** Park-local -> camera matrix in centimetres, from MindAR's 16-element column-major world matrix. */
export function parkMatrixFromWorld(worldElements, target = new Matrix4()) {
  scratch.fromArray(worldElements);
  return target.multiplyMatrices(toCentimetres, scratch).multiply(parkToCorner);
}

/** OpenGL projection for a pinhole camera with the principal point at the image centre (near/far in cm). */
export function glProjection(focalPx, width, height, near = 0.3, far = 300) {
  const e = new Array(16).fill(0);
  e[0] = 2 * focalPx / width; e[5] = 2 * focalPx / height;
  e[10] = -(far + near) / (far - near); e[11] = -1; e[14] = -2 * far * near / (far - near);
  return e;
}


export const DEFAULT_PLACEMENT = Object.freeze({ layout: 'upright', scale: 3, raise: 0, out: 0, spin: 0 });   // scale: model width / printed width (3 = three times the drawing; pinch changes it on the phone)
export const SCALE_RANGE = Object.freeze({ min: 0.5, max: 8 });
export function normalizePlacement(input = {}) {
  const number = (value, fallback, min, max) => { const n = Number(value); return Number.isFinite(n) ? MathUtils.clamp(n, min, max) : fallback; };
  const d = DEFAULT_PLACEMENT;
  const spin = number(input.spin, d.spin, -1e3, 1e3);
  return {
    layout: input.layout === 'flat' ? 'flat' : 'upright',
    scale: number(input.scale, d.scale, SCALE_RANGE.min, SCALE_RANGE.max), raise: number(input.raise, d.raise, -15, 30), out: number(input.out, d.out, -20, 40),
    spin: ((spin % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI),
  };
}

/** Matrix that takes the park's own coordinates to the flat-print park frame that parkMatrixFromWorld() describes. */
export function placementMatrix(placement, target = new Matrix4()) {
  const p = normalizePlacement(placement);
  if (p.layout === 'flat') {                         // grows about the print's centre, the ground (y = ground) stays on the print's plane; raise and out do not apply
    const grow = new Matrix4().makeTranslation(0, ground, 0).multiply(new Matrix4().makeScale(p.scale, p.scale, p.scale)).multiply(new Matrix4().makeRotationY(p.spin)).multiply(new Matrix4().makeTranslation(0, -ground, 0));
    return target.copy(grow);
  }
  const k = p.scale, depth = MODEL_SPEC.footprint.d;
  const turn = new Matrix4().makeRotationY(p.spin);
  const resize = new Matrix4().makeScale(k, k, k);
  const lieDown = new Matrix4().set(                 // (x, y, z) -> (x, -z, y): the model's up becomes the print's up, the photo's top edge the print's inward normal
    1, 0, 0, 0,
    0, 0, -1, 0,
    0, 1, 0, 0,
    0, 0, 0, 1,
  );
  const lift = -depth / 2 + p.raise;                 // ground height relative to the print's centre: its bottom edge by default
  const away = k * depth / 2 + p.out;                // distance of the model's centre from the print: its north edge touches the print by default
  const place = new Matrix4().makeTranslation(0, ground + away, lift - k * ground);
  return target.copy(place).multiply(lieDown).multiply(resize).multiply(turn);
}
