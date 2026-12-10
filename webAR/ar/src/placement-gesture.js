import { Vector3 } from 'three';

// Touch gestures for the AR model: one finger drags to turn it, two fingers pinch to resize and twist to turn. Plain geometry on pointer
// positions, so it can be tested without a browser.


export function createGestureTracker({ slop = 6 } = {}) {
  const fingers = new Map();       // id -> { x, y, startX, startY }
  let engaged = false, dragging = false, last = null;   // engaged: something happened that has to be saved at the end; dragging: the single finger is past the slop
  const pair = () => { const [a, b] = [...fingers.values()]; return { a, b, distance: Math.hypot(b.x - a.x, b.y - a.y), angle: Math.atan2(-(b.y - a.y), b.x - a.x), x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }; };
  return {
    get fingers() { return fingers.size; },
    get engaged() { return engaged; },
    down(id, x, y) {
      fingers.set(id, { x, y, startX: x, startY: y });
      if (fingers.size === 2) { engaged = true; dragging = false; last = pair(); }
      else if (fingers.size > 2) { /* a third finger is ignored */ }
    },
    move(id, x, y) {
      const finger = fingers.get(id);
      if (!finger) return null;
      const dx = x - finger.x, dy = y - finger.y;
      finger.x = x; finger.y = y;
      if (fingers.size === 1) {
        if (!dragging) {
          if (Math.hypot(x - finger.startX, y - finger.startY) <= slop) return null;
          engaged = dragging = true;
          return { type: 'drag', dx: x - finger.startX, dy: y - finger.startY, x, y, fromX: finger.startX, fromY: finger.startY };
        }
        return { type: 'drag', dx, dy, x, y, fromX: x - dx, fromY: y - dy };
      }
      if (fingers.size === 2) {
        const now = pair();
        if (!last || last.distance < 1) { last = now; return null; }
        let twist = now.angle - last.angle;
        if (twist > Math.PI) twist -= 2 * Math.PI; else if (twist < -Math.PI) twist += 2 * Math.PI;
        const event = { type: 'pinch', ratio: now.distance / last.distance, twist, x: now.x, y: now.y };
        last = now;
        return event;
      }
      return null;
    },
    up(id) {
      if (!fingers.delete(id)) return false;
      if (fingers.size === 1) { const rest = [...fingers.values()][0]; rest.startX = rest.x; rest.startY = rest.y; last = null; return false; }   // the remaining finger has to leave the slop again before it drags
      if (fingers.size > 1) { last = pair(); return false; }
      const finished = engaged; engaged = dragging = false; last = null;
      return finished;
    },
    cancel() { const finished = engaged; fingers.clear(); engaged = dragging = false; last = null; return finished; },
  };
}

const MAX_TURN = 0.6;            // radians per event: a lost frame or a very fast flick never throws the model around
const clamp = v => Math.max(-MAX_TURN, Math.min(MAX_TURN, v));
const smooth = (value, from, to) => { const k = Math.min(1, Math.max(0, (value - from) / (to - from))); return k * k * (3 - 2 * k); };


export function spinForDrag({ modelMatrix, focal, size, from, to, ground = 0, minGrip = 0.06 }) {
  const e = modelMatrix.elements;
  const axis = new Vector3(e[4], e[5], e[6]).normalize();
  const dx = to.x - from.x, dy = to.y - from.y;
  // turntable: the side facing the viewer follows a horizontal swipe; with the axis pointing up the screen that is a positive turn
  const turntable = clamp(dx / size.width * 2 * Math.PI * Math.sign(axis.y) * smooth(Math.abs(axis.y), 0.05, 0.3));
  const dialWeight = smooth(Math.abs(axis.z), 0.78, 0.86);          // from about 55° above the table upwards the model is turned like a dial
  if (dialWeight <= 0) return turntable;
  // dial: where the finger's ray meets the table plane (through the axis point, perpendicular to the axis)
  const centre = new Vector3(e[12] + e[4] * ground, e[13] + e[5] * ground, e[14] + e[6] * ground);      // the matrix carries the model's size, so this is the table point on the axis
  const pxX = size.width / 2, pxY = size.height / 2;
  const ray = p => new Vector3(((p.x / size.width) * 2 - 1) / focal.x, (1 - (p.y / size.height) * 2) / focal.y, -1);
  const screen = v => ({ x: pxX + pxX * focal.x * v.x / -v.z, y: pxY - pxY * focal.y * v.y / -v.z });
  const d = ray(from), denom = d.dot(axis);
  if (Math.abs(denom) < 0.04) return turntable;
  const t = centre.dot(axis) / denom;
  if (!(t > 0)) return turntable;
  const grip = d.multiplyScalar(t).sub(centre);                    // vector from the axis point to the grabbed point
  const velocity = new Vector3().crossVectors(axis, grip);          // its velocity per radian of turn
  const here = screen(centre.clone().add(grip)), moved = screen(centre.clone().add(grip).addScaledVector(velocity, 1e-3));
  const sx = (moved.x - here.x) / 1e-3, sy = (moved.y - here.y) / 1e-3;     // pixels per radian
  const floor = minGrip * Math.min(size.width, size.height);        // a finger on the axis itself must not spin the model wildly
  const dial = clamp((dx * sx + dy * sy) / Math.max(sx * sx + sy * sy, floor * floor));
  return dialWeight * dial + (1 - dialWeight) * turntable;
}


export function spinForTwist({ modelMatrix, twist }) {
  const e = modelMatrix.elements, length = Math.hypot(e[4], e[5], e[6]) || 1;
  const towardViewer = e[6] / length;                               // the model's up axis, z component: positive points at the camera
  const weight = Math.min(1, Math.abs(towardViewer) / 0.5);
  return clamp(twist * Math.sign(towardViewer || 1) * weight);
}
