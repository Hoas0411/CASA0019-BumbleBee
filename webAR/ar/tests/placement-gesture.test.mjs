import test from 'node:test';
import assert from 'node:assert/strict';
import { Matrix4, Vector3, Quaternion, Euler } from 'three';
import { createGestureTracker, spinForDrag, spinForTwist } from '../src/placement-gesture.js';
import { glProjection, placementMatrix, DEFAULT_PLACEMENT } from '../src/image-target.js';
import { MODEL_SPEC } from '../src/model-spec.js';

test('a tap or a tiny wobble is not a drag; a real drag reports deltas, then ends once', () => {
  const g = createGestureTracker({ slop: 6 });
  g.down(1, 100, 100);
  assert.equal(g.move(1, 103, 102), null);
  assert.equal(g.up(1), false, 'a tap ends nothing');
  g.down(1, 100, 100);
  const first = g.move(1, 120, 100);
  assert.equal(first.type, 'drag'); assert.equal(first.dx, 20);
  const next = g.move(1, 130, 105);
  assert.equal(next.dx, 10); assert.equal(next.dy, 5);
  assert.equal(g.up(1), true);
  assert.equal(g.up(1), false);
});

test('two fingers: pinch ratio and twist angle (counter-clockwise on screen positive), no jump when fingers land or leave', () => {
  const g = createGestureTracker();
  g.down(1, 100, 200); g.down(2, 200, 200);
  const spread = g.move(2, 250, 200);
  assert.equal(spread.type, 'pinch'); assert.ok(Math.abs(spread.ratio - 1.5) < 1e-9); assert.ok(Math.abs(spread.twist) < 1e-9);
  const twist = g.move(2, 250, 150);                                 // right finger goes up the screen: counter-clockwise as seen
  assert.ok(twist.twist > 0.3 && twist.twist < 0.6, `twist ${twist.twist}`);
  g.up(2);
  assert.equal(g.move(1, 103, 202), null, 'the remaining finger must first move past the slop again, so lifting one finger never turns the model');
  assert.equal(g.move(1, 112, 202).type, 'drag');
  assert.equal(g.up(1), true);
});

test('a third finger is ignored and cancel ends a gesture', () => {
  const g = createGestureTracker();
  g.down(1, 0, 0); g.down(2, 100, 0); g.down(3, 50, 50);
  assert.equal(g.move(3, 60, 60), null);
  assert.equal(g.cancel(), true);
  assert.equal(g.fingers, 0);
});

// Camera 35 cm from the model, looking from above (flat) or from the front (upright): drag a model point along its real turn and check that
// finger and point stay together.
const focalRel = 0.75, W = 390, H = 520, f = focalRel * Math.max(W, H);
const projection = glProjection(f, W, H);
const focal = { x: projection[0], y: projection[5] };
const toPixels = v => ({ x: W / 2 + f * v.x / -v.z, y: H / 2 - f * v.y / -v.z });
function worldFor(angleDeg, layout, scale) {
  // Model pose in camera space, 35 cm away, then the model placement. Flat model: the camera looks down at it from `angleDeg` above the table
  // (90 = straight down), so the model's normal is (0, cos, sin). Standing model: the camera is pitched down by `angleDeg` and the normal is
  // horizontal.
  const a = angleDeg * Math.PI / 180, tilt = new Matrix4().makeRotationX(layout === 'flat' ? a : Math.PI / 2 + a);
  const pose = new Matrix4().makeTranslation(0, 0, -(layout === 'flat' ? 35 : 35 * Math.max(1, scale / 1.5))).multiply(tilt);     // a big standing-model model needs the camera further back
  return new Matrix4().multiplyMatrices(pose, placementMatrix({ ...DEFAULT_PLACEMENT, layout, scale }));
}
function turnedPoint(modelMatrix, local, theta) {
  const turn = new Matrix4().makeRotationY(theta);
  return local.clone().applyMatrix4(turn).applyMatrix4(modelMatrix);
}

// Seen from above the model turns like a dial: a grabbed point stays under the finger.
for (const [layout, elevation] of [['flat', 90], ['flat', 75]]) {
  for (const scale of [1, 2, 4]) {
    test(`seen from above, the point of the model under the finger follows the finger (${layout}, camera angle ${elevation}°, ${scale}×)`, () => {
      const m = worldFor(elevation, layout, scale);
      const ground = MODEL_SPEC.ground;
      for (const local of [new Vector3(4, ground, -3), new Vector3(-5, ground, 5), new Vector3(6, ground, 4)]) {
        for (const theta of [0.05, -0.08]) {
          const from = toPixels(local.clone().applyMatrix4(m)), to = toPixels(turnedPoint(m, local, theta));
          const got = spinForDrag({ modelMatrix: m, focal, size: { width: W, height: H }, from, to, ground });
          assert.ok(Math.abs(got - theta) < 0.35 * Math.abs(theta) + 0.003, `turn ${theta} read as ${got} (grab ${local.toArray().map(v => v.toFixed(0))})`);
          assert.ok(got * theta > 0, 'the direction must match');
        }
      }
    });
  }
}

// Seen from the side the model turns like a turntable: a swipe to the right carries the side facing you to the right, wherever the finger is.
for (const [layout, angle, scales] of [['flat', 35, [1, 2]], ['upright', 25, [1, 2, 4]], ['upright', 45, [1, 2, 4]]]) {
  for (const scale of scales) {
    test(`seen from the side, a swipe to the right moves the near side right and the far side left (${layout}, camera angle ${angle}°, ${scale}×)`, () => {
      const m = worldFor(angle, layout, scale), ground = MODEL_SPEC.ground;
      const corners = [[-7, -7], [7, -7], [-7, 7], [7, 7]].map(([x, z]) => new Vector3(x, ground, z));
      const depth = c => c.clone().applyMatrix4(m).z;
      const near = corners.reduce((a, c) => depth(c) > depth(a) ? c : a), far = corners.reduce((a, c) => depth(c) < depth(a) ? c : a);
      for (const start of [{ x: 120, y: 200 }, { x: 200, y: 330 }, { x: 300, y: 450 }]) {
        const turn = spinForDrag({ modelMatrix: m, focal, size: { width: W, height: H }, from: start, to: { x: start.x + 40, y: start.y }, ground });
        const moveOf = local => toPixels(turnedPoint(m, local, turn)).x - toPixels(local.clone().applyMatrix4(m)).x;
        assert.ok(Math.abs(turn) > 0.05, `a 40 px swipe must turn the model visibly (${turn})`);
        assert.ok(moveOf(near) > 0 && moveOf(far) < 0, `near side ${moveOf(near).toFixed(2)} px, far side ${moveOf(far).toFixed(2)} px`);
        const back = spinForDrag({ modelMatrix: m, focal, size: { width: W, height: H }, from: start, to: { x: start.x - 40, y: start.y }, ground });
        assert.ok(back * turn < 0, 'swiping the other way turns it back');
      }
    });
  }
}

test('a drag exactly on the axis, or a ray parallel to the table, never throws the model around', () => {
  const m = worldFor(60, 'flat', 2);
  const centre = toPixels(new Vector3(0, MODEL_SPEC.ground, 0).applyMatrix4(m));
  const small = spinForDrag({ modelMatrix: m, focal, size: { width: W, height: H }, from: centre, to: { x: centre.x + 30, y: centre.y }, ground: MODEL_SPEC.ground });
  assert.ok(Math.abs(small) < 0.6);
  const edgeOn = worldFor(2, 'flat', 2);                            // camera almost level with the table: the finger ray never meets the table plane sensibly
  const r = spinForDrag({ modelMatrix: edgeOn, focal, size: { width: W, height: H }, from: { x: 200, y: 300 }, to: { x: 260, y: 300 }, ground: MODEL_SPEC.ground });
  assert.ok(Number.isFinite(r) && Math.abs(r) <= 0.6);
});

test('twist turns the model the way the fingers turn, and fades away when the model is seen edge-on', () => {
  const top = worldFor(90, 'flat', 1), low = worldFor(8, 'flat', 1);
  assert.ok(Math.abs(spinForTwist({ modelMatrix: top, twist: 0.2 }) - 0.2) < 1e-6);
  assert.ok(Math.abs(spinForTwist({ modelMatrix: low, twist: 0.2 })) < 0.1);
  assert.ok(spinForTwist({ modelMatrix: top, twist: -0.2 }) < 0);
});
