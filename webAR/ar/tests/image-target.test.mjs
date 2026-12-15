import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3 } from 'three';
import { TARGET, PARK_BOX, PARK_CENTRE, SCALE_RANGE, TARGET_CM_PER_PX, glProjection, parkMatrixFromWorld, placementMatrix, normalizePlacement, DEFAULT_PLACEMENT } from '../src/image-target.js';
import { plausiblePose } from '../src/image-ar.js';
import { MODEL_SPEC } from '../src/model-spec.js';

const s = TARGET_CM_PER_PX;
/** MindAR's GL modelview for a pose given as camera-from-anchor (anchor = bottom-left origin, y up, z out of the image). */
const world = (rotY = 0, rotX = 0, t = [-PARK_CENTRE.x, -PARK_CENTRE.y, -2000]) => new Matrix4().makeTranslation(...t).multiply(new Matrix4().makeRotationY(rotY)).multiply(new Matrix4().makeRotationX(rotX)).elements.slice();

test('target geometry: the photos cover the printed footprint, scale agrees in both directions', () => {
  assert.ok(Math.abs(PARK_BOX.w * s / MODEL_SPEC.footprint.w - 1) < 0.01, 'width within 1 %');
  assert.ok(Math.abs(PARK_BOX.h * s / MODEL_SPEC.footprint.d - 1) < 0.01, 'depth within 1 %');
  // the registered frame is 1000 x 1037 px; the photos are cropped to the board (965 x 1005 px) so no table shows at the edges
  assert.ok(PARK_BOX.x >= 0 && PARK_BOX.y >= 0 && PARK_BOX.x + PARK_BOX.w >= TARGET.width && PARK_BOX.y + PARK_BOX.h >= TARGET.height, 'the footprint covers the whole photo');
  assert.ok(PARK_BOX.x + PARK_BOX.w - TARGET.width < 0.05 * PARK_BOX.w && PARK_BOX.y + PARK_BOX.h - TARGET.height < 0.05 * PARK_BOX.h, 'and overhangs it by less than 5 % (the cropped table strips)');
  assert.ok(Math.abs(PARK_CENTRE.x - (PARK_BOX.x + PARK_BOX.w / 2)) < 1e-9 && Math.abs(PARK_CENTRE.y - (TARGET.height - PARK_BOX.y - PARK_BOX.h / 2)) < 1e-9);
  assert.ok(Math.abs(MODEL_SPEC.footprint.w / PARK_BOX.w / (MODEL_SPEC.footprint.d / PARK_BOX.h) - 1) < 0.001, 'cm per pixel is the same along both axes');
});

test('park points land on the right target pixels (mirrored photo, height out of the image)', () => {
  for (const [rotY, rotX] of [[0, 0], [0.4, -0.7], [-1.1, 0.3]]) {
    const W = new Matrix4().fromArray(world(rotY, rotX)), M = parkMatrixFromWorld(world(rotY, rotX));
    for (const [u, v, h] of [[PARK_CENTRE.x, TARGET.height - PARK_CENTRE.y, 0], [100, 600, 0], [550, 120, 0], [300, 400, 25], [400, 500, 60]]) {
      // the anchor point: bottom-left origin, y up
      const viaAnchor = new Vector3(u, TARGET.height - v, h).applyMatrix4(W).multiplyScalar(s);
      const park = new Vector3(-(u - PARK_CENTRE.x) * s, MODEL_SPEC.ground + h * s, (TARGET.height - PARK_CENTRE.y - v) * s);
      const viaPark = park.applyMatrix4(M);
      assert.ok(viaAnchor.distanceTo(viaPark) < 1e-6, `(${u},${v},${h}) off by ${viaAnchor.distanceTo(viaPark)}`);
    }
  }
});

test('a camera straight above the print sees the park upright: north at the top, STL east on the left', () => {
  // head-on pose: anchor x right, y up; target centre 30 cm in front of the camera
  const W = new Matrix4().makeTranslation(-PARK_CENTRE.x, -PARK_CENTRE.y, -30 / s).toArray();
  const M = parkMatrixFromWorld(W);
  const centre = new Vector3(0, MODEL_SPEC.ground, 0).applyMatrix4(M);
  assert.ok(Math.abs(centre.x) < 1e-6 && Math.abs(centre.y) < 1e-6 && Math.abs(centre.z + 30) < 1e-6);
  const north = new Vector3(0, MODEL_SPEC.ground, 5).applyMatrix4(M), east = new Vector3(5, MODEL_SPEC.ground, 0).applyMatrix4(M), up = new Vector3(0, MODEL_SPEC.ground + 2, 0).applyMatrix4(M);
  assert.ok(north.y > 4.9 && Math.abs(north.x) < 1e-6, 'park +z (north) is towards the top of the screen');
  assert.ok(east.x < -4.9 && Math.abs(east.y) < 1e-6, 'the photo is the STL mirrored left-right: park +x points left');
  assert.ok(up.z > -28.1 && up.z < -27.9, 'height comes towards the camera');
  const e = M.elements;
  assert.ok(Math.abs(Math.hypot(e[0], e[1], e[2]) - 1) < 1e-9 && Math.abs(Math.hypot(e[4], e[5], e[6]) - 1) < 1e-9, 'unit scale, centimetres');
});

test('projection puts the optical axis at the image centre and honours the focal length', () => {
  const p = glProjection(720, 960, 720, 0.3, 300);
  const project = (x, y, z) => { const w = -z; return [(p[0] * x) / w, (p[5] * y) / w]; };
  assert.deepEqual(project(0, 0, -30).map(Math.abs), [0, 0]);
  const [nx, ny] = project(10, 7.5, -30);       // 10 cm right at 30 cm: u = f*x/z = 240 px of 480 half-width
  assert.ok(Math.abs(nx - 0.5) < 1e-9 && Math.abs(ny - 0.5) < 1e-9);
  assert.ok(p[10] < 0 && p[11] === -1);
});

test('implausible poses are rejected: behind the camera, wrong scale, camera under the park', () => {
  const pose = (t, scale = 1) => new Matrix4().makeTranslation(...t).multiply(new Matrix4().makeScale(scale, scale, scale));
  const looking = new Matrix4().makeRotationX(Math.PI / 3);      // park tilted back so the camera is above it
  const good = new Matrix4().makeTranslation(0, 0, -30).multiply(looking);
  assert.equal(plausiblePose(good), true);
  assert.equal(plausiblePose(pose([0, 0, 30])), false, 'behind the camera');
  assert.equal(plausiblePose(new Matrix4().makeTranslation(0, 0, -400).multiply(looking)), false, 'too far');
  assert.equal(plausiblePose(new Matrix4().makeTranslation(0, 0, -2).multiply(looking)), false, 'too close');
  assert.equal(plausiblePose(new Matrix4().makeTranslation(0, 0, -30).multiply(looking).multiply(new Matrix4().makeScale(3, 3, 3))), false, 'wrong scale');
  assert.equal(plausiblePose(new Matrix4().makeTranslation(0, 0, -30).multiply(new Matrix4().makeRotationX(-Math.PI / 3))), false, 'seen from below the ground');
  const bad = good.clone(); bad.elements[12] = NaN; assert.equal(plausiblePose(bad), false);
});

test('placement: flat at size 1 is the identity, bad values are clamped, spin wraps', () => {
  assert.ok(placementMatrix({ layout: 'flat', scale: 1 }).equals(new Matrix4()));
  assert.equal(DEFAULT_PLACEMENT.layout, 'upright');
  assert.equal(DEFAULT_PLACEMENT.scale, 3, 'the virtual model is shown three times as wide as the physical one by default');
  const p = normalizePlacement({ layout: 'sideways', scale: 99, raise: -99, out: NaN, spin: -Math.PI / 2 });
  assert.deepEqual([p.layout, p.scale, p.raise, p.out], ['upright', SCALE_RANGE.max, -15, 0]);
  assert.equal(SCALE_RANGE.max, 8);
  assert.ok(Math.abs(p.spin - 1.5 * Math.PI) < 1e-9);
});

test('placement: flat grows the model about the print centre and the ground stays on the print plane; raise and out are ignored', () => {
  const g = MODEL_SPEC.ground, Q = placementMatrix({ layout: 'flat', scale: 4 });
  const at = (x, y, z) => new Vector3(x, y, z).applyMatrix4(Q);
  assert.ok(at(0, g, 0).distanceTo(new Vector3(0, g, 0)) < 1e-9, 'the centre of the print does not move');
  assert.ok(Math.abs(at(3, g, -2).y - g) < 1e-9 && Math.abs(at(3, g, -2).x - 12) < 1e-9 && Math.abs(at(3, g, -2).z + 8) < 1e-9, 'four times wider, still on the print');
  assert.ok(Math.abs(at(0, g + 2, 0).y - (g + 8)) < 1e-9, 'four times taller');
  assert.ok(Math.abs(Q.determinant() - 64) < 1e-6, 'a pure uniform enlargement');
  assert.ok(placementMatrix({ layout: 'flat', scale: 1, raise: 3, out: 5 }).equals(new Matrix4()), 'raise and out do not apply to a model lying flat');
  const turned = placementMatrix({ layout: 'flat', scale: 1, spin: Math.PI / 2 });
  assert.ok(new Vector3(4, g, 0).applyMatrix4(turned).distanceTo(new Vector3(0, g, -4)) < 1e-9, 'spin turns it about its vertical axis');
});

test('placement: an upright print shows the model horizontally, a proper rotation, photo orientation kept', () => {
  const Q = placementMatrix({ layout: 'upright', scale: 1 }), e = Q.elements;
  assert.ok(Math.abs(Q.determinant() - 1) < 1e-9, 'no mirroring');
  assert.ok(Math.abs(Math.hypot(e[0], e[1], e[2]) - 1) < 1e-9 && Math.abs(Math.hypot(e[4], e[5], e[6]) - 1) < 1e-9 && Math.abs(Math.hypot(e[8], e[9], e[10]) - 1) < 1e-9, 'unit scale');
  const g = MODEL_SPEC.ground, d = MODEL_SPEC.footprint.d;
  // look at the vertical print head-on from 30 cm: the camera's up is the print's up
  const M = parkMatrixFromWorld(new Matrix4().makeTranslation(-PARK_CENTRE.x, -PARK_CENTRE.y, -30 / s).toArray()).multiply(Q);
  const at = (x, y, z) => new Vector3(x, y, z).applyMatrix4(M);
  const ground = at(0, g, 0);
  assert.ok(Math.abs(ground.y + d / 2) < 1e-6 && Math.abs(ground.z + 30 - d / 2) < 1e-6, 'bottom edge of the print, half a depth in front');
  assert.ok(at(0, g + 3, 0).y - ground.y > 2.999 && Math.abs(at(0, g + 3, 0).z - ground.z) < 1e-9, 'height is vertical');
  assert.ok(at(0, g, d / 2).z + 30 < 1e-6 && Math.abs(at(0, g, d / 2).z + 30) < 1e-6, 'top of the photo touches the print');
  assert.ok(at(0, g, -d / 2).z - ground.z > d / 2 - 1e-6, 'bottom of the photo faces the visitor');
  assert.ok(at(5, g, 0).x < ground.x - 4.99, 'the photo\'s left-right order is unchanged (park +x on the left)');
});

test('placement: scale grows the model from its ground edge, spin turns it about its own vertical axis', () => {
  const g = MODEL_SPEC.ground, d = MODEL_SPEC.footprint.d;
  const big = placementMatrix({ layout: 'upright', scale: 2 }), one = placementMatrix({ layout: 'upright', scale: 1 });
  const p = (Q, x, y, z) => new Vector3(x, y, z).applyMatrix4(Q);
  assert.ok(Math.abs(p(big, 0, g, d / 2).y - p(one, 0, g, d / 2).y) < 1e-9 && Math.abs(p(big, 0, g, d / 2).z - p(one, 0, g, d / 2).z) < 1e-9, 'the edge at the print stays on the print and on the table');
  assert.ok(Math.abs(p(big, 0, g, -d / 2).y - p(one, 0, g, -d / 2).y - d) < 1e-9, 'twice the depth');
  const turned = placementMatrix({ layout: 'upright', scale: 1, spin: Math.PI / 2 });
  const a = p(one, 0, g + 2, 0), b = p(turned, 0, g + 2, 0);
  assert.ok(a.distanceTo(b) < 1e-9, 'the axis through the footprint centre does not move');
  const c0 = p(one, 0, g, 0), r1 = p(one, 4, g, 0), r2 = p(turned, 4, g, 0);
  assert.ok(Math.abs(r1.y - c0.y) < 1e-9 && Math.abs(r1.x - c0.x) > 3.9, 'unturned, east lies along the print');
  assert.ok(Math.abs(r2.x - c0.x) < 1e-9 && Math.abs(r2.y - c0.y) > 3.9, 'turned a quarter, the same point lies along the depth axis');
});
