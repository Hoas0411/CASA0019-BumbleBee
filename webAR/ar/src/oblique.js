/**
 * Oblique recognition targets.
 *
 * Matching the model's natural features works from the front and degrades from about 40-45° off its normal. So the recognition file also
 * holds a few pre-warped copies of the front photo, as a virtual camera tilted 60° up or down over the model would see it
 * (tools/target/warp_target.py; the app uses tools/target/target_steep.mind). A match against a copy is a match of the same model at a steeper angle.
 *
 * MindAR reports the pose of the copy, not of the model, so the model's pose is recovered by composing homographies:
 *   warped px --Gw (MindAR's pose of the copy)--> image px
 *   target px --T (the warp that made the copy)--> warped px      =>   target px --Gw * T--> image px
 * The rigid pose that best explains the composed homography is the model's pose.
 */

/** MindAR's 16-element column-major "world matrix" (OpenGL convention, origin at the target's bottom-left) from its 3 x 4 model-view transform (pixels, y down). */
export function modelViewToWorld(m, height) {
  return [
    m[0][0], -m[1][0], -m[2][0], 0,
    -m[0][1], m[1][1], m[2][1], 0,
    -m[0][2], m[1][2], m[2][2], 0,
    m[0][1] * height + m[0][3], -(m[1][1] * height + m[1][3]), -(m[2][1] * height + m[2][3]), 1,
  ];
}

/** The inverse of modelViewToWorld. */
export function worldToModelView(e, height) {
  const m01 = -e[4], m11 = e[5], m21 = e[6];
  return [
    [e[0], m01, -e[8], e[12] - m01 * height],
    [-e[1], m11, e[9], -e[13] - m11 * height],
    [-e[2], m21, e[10], -e[14] - m21 * height],
  ];
}

const mul = (a, b) => a.map(row => b[0].map((_, j) => row.reduce((sum, v, k) => sum + v * b[k][j], 0)));
const transpose = a => a[0].map((_, j) => a.map(row => row[j]));
function inverse3(a) {
  const [[p, q, r], [s, t, u], [v, w, x]] = a;
  const A = t * x - u * w, B = u * v - s * x, C = s * w - t * v;
  const det = p * A + q * B + r * C;
  return [
    [A / det, (r * w - q * x) / det, (q * u - r * t) / det],
    [B / det, (p * x - r * v) / det, (r * s - p * u) / det],
    [C / det, (q * v - p * w) / det, (p * t - q * s) / det],
  ];
}
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Nearest rotation matrix (polar decomposition by Newton iteration). */
function nearestRotation(r) {
  let q = r;
  for (let i = 0; i < 12; i++) {
    const inverseTranspose = transpose(inverse3(q));
    q = q.map((row, a) => row.map((v, b) => 0.5 * (v + inverseTranspose[a][b])));
  }
  return q;
}

/** Homography target px -> image px from a 3 x 4 model-view transform of a target (target px -> camera -> image) and the warp T (target px -> copy px). */
export function imageHomography(m, K, T = null) {
  const G = mul(K, [[m[0][0], m[0][1], m[0][3]], [m[1][0], m[1][1], m[1][3]], [m[2][0], m[2][1], m[2][3]]]);
  return T ? mul(G, T) : G;
}

/** The rigid model-view transform (3 x 4, pixels) that best explains the plane-to-image homography G, or null if it is degenerate. */
export function rigidFromHomography(G, K) {
  const M = mul(inverse3(K), G);
  const norm = c => Math.hypot(M[0][c], M[1][c], M[2][c]);
  const scale = 2 / (norm(0) + norm(1));
  if (!Number.isFinite(scale)) return null;
  let sign = scale; if (M[2][2] * scale < 0) sign = -scale;       // the plane is in front of the camera: positive depth
  const c0 = [M[0][0], M[1][0], M[2][0]].map(v => v * sign), c1 = [M[0][1], M[1][1], M[2][1]].map(v => v * sign), t = [M[0][2], M[1][2], M[2][2]].map(v => v * sign);
  const c2 = cross(c0, c1);
  const R = nearestRotation(transpose([c0, c1, c2]));
  if (!R.flat().every(Number.isFinite)) return null;
  return [[R[0][0], R[0][1], R[0][2], t[0]], [R[1][0], R[1][1], R[1][2], t[1]], [R[2][0], R[2][1], R[2][2], t[2]]];
}

/**
 * MindAR's world matrix for a match against an oblique copy -> world matrix of the target itself (as if the photo had matched).
 *   world  16 numbers from MindAR (the copy's frame)    copy  { T: 3x3 target px -> copy px (y down), height: copy height in px }
 *   K      3x3 camera matrix of the analysis frame      target  { height } of the photo in px
 */
export function targetWorldFromCopy(world, copy, K, target) {
  const rigid = rigidFromHomography(imageHomography(worldToModelView(world, copy.height), K, copy.T), K);
  return rigid ? modelViewToWorld(rigid, target.height) : null;
}

/** Angle (degrees) between the model's normal and the camera's viewing direction for a world matrix: 0 = looking straight at it. */
export function offNormalDegrees(world) {
  return Math.acos(Math.min(1, Math.abs(world[10]))) * 180 / Math.PI;
}

/** Signed tilt (degrees) about the model's horizontal axis: positive when its lower edge is farther from the camera. NaN if degenerate. */
export function pitchDegrees(world) {
  // model normal in camera space, in OpenGL axes (+y up): world column 2 = the target z axis (out of the model)
  const ny = world[9], nz = world[10];
  return Math.atan2(ny, Math.abs(nz)) * 180 / Math.PI;
}
