import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { STL_BASE64 } from '../src/model-data.js';
import { MODEL_SPEC } from '../src/model-spec.js';
import { createParkModel, SWEEP_SECONDS, SWEEP_FROM, SWEEP_TO, REVEAL_PACE } from '../src/park-model.js';

const printed = (() => {
  const geometry = new STLLoader().parse(Uint8Array.from(Buffer.from(STL_BASE64, 'base64')).buffer);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) position.setXYZ(i, (position.getX(i) - 73.369568) / 10, position.getZ(i) / 10, -(position.getY(i) - 76.08696) / 10);
  return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
})();
const finished = options => { const model = createParkModel(options); model.skipReveal(); model.root.updateMatrixWorld(true); return model; };

test('the redesigned model follows the printed STL: same footprint, same levels', () => {
  const model = finished();
  const solid = model.meshes.filter(m => !m.userData.decor && !m.parent?.userData.decor);
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  let compared = 0, agree = 0;
  for (let z = -7.5; z <= 7.5; z += 0.2) for (let x = -7.2; x <= 7.2; x += 0.2) {
    ray.set(new THREE.Vector3(x, 12, z), down);
    const a = ray.intersectObjects(solid, false)[0], b = ray.intersectObject(printed, false)[0];
    if (!a || !b) continue;
    compared++; if (Math.abs(a.point.y - b.point.y) <= 0.08) agree++;
  }
  assert.ok(compared > 5000, `compared ${compared}`);
  // edges of plateaus, channel banks and the stadium's slope differ by a cell or two; flat ground and plateaus must agree
  assert.ok(agree / compared > 0.9, `agreement ${(agree / compared).toFixed(3)}`);
  const box = new THREE.Box3().setFromObject(model.root);
  assert.ok(box.max.x - box.min.x < 14.674 + 0.5 && box.max.z - box.min.z < 15.217 + 0.5, 'stays within the printed footprint (+ margin)');
});

test('every printed building has a virtual counterpart and trees keep clear of reserved places', () => {
  const reserved = [[-3.8, -4.5, 1.3], [4.5, 2.2, 1.3], [-6, -5, 1.2]];
  const model = createParkModel({ avoid: reserved });
  assert.equal(model.stats.buildings, MODEL_SPEC.blocks.length);
  assert.equal(model.stats.bridges, MODEL_SPEC.bridges.length);
  assert.ok(model.items.some(i => i.kind === 'stadium') && model.items.some(i => i.kind === 'mound') && model.items.some(i => i.kind === 'tower'));
  assert.ok(model.trees.length >= 18);
  for (const t of model.trees) for (const [x, z, r] of reserved) assert.ok(Math.hypot(t.x - x, t.z - z) >= r, 'tree inside a reserved circle');
  const inRing = (x, z, ring) => { let inside = false; for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) { const [xi, zi] = ring[i], [xj, zj] = ring[j]; if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside; } return inside; };
  for (const t of model.trees) for (const set of MODEL_SPEC.water) for (const p of set.polys) assert.ok(!inRing(t.x, t.z, p.ring), 'tree standing in a channel');
});

test('reveal: lawn behind the scan line, buildings one by one, then the living layer', () => {
  const model = createParkModel(); model.playReveal();
  const root = new THREE.Group(); root.updateMatrixWorld(true);
  model.update(0.01, root.matrixWorld);
  assert.ok(model.items.every(i => !i.group.visible), 'nothing stands at the start');
  assert.equal(model.gate, 0);
  const order = model.items.slice().sort((a, b) => a.at - b.at);
  for (let i = 1; i < order.length; i++) assert.ok(order[i].at - order[i - 1].at >= 0.139 * REVEAL_PACE - 1e-9, 'buildings rise one after another');
  assert.ok(order[0].at < 1 && order.at(-1).at < SWEEP_SECONDS + 0.5, 'the sequence stays inside the scan sweep');
  assert.ok(model.duration < 2.6, `the whole reveal takes ${model.duration.toFixed(2)} s`);
  // the scan line leads: an item never rises before the line reaches its position, except for the stagger delay
  for (const item of model.items) assert.ok(item.at >= ((item.z - SWEEP_FROM) / (SWEEP_TO - SWEEP_FROM)) * SWEEP_SECONDS - 1e-9);
  let seen = 0;
  for (let t = 0; t < model.duration + 0.5; t += 0.05) {
    model.update(0.05, root.matrixWorld);
    const standing = model.items.filter(i => i.group.visible).length;
    assert.ok(standing >= seen, 'buildings never disappear again'); seen = standing;
    if (t < SWEEP_SECONDS - 0.1) assert.equal(model.gate, 0, 'flowers, bees and weather wait for the model');
  }
  assert.equal(model.items.filter(i => i.group.visible).length, model.items.length);
  assert.ok(model.done && model.gate > 0.99);
  for (const item of model.items) assert.ok(Math.abs(item.group.scale.y - 1) < 1e-6 || item.grow, 'buildings finish at full height');
  const overshoot = Math.max(...model.items.map(i => i.group.scale.y));
  assert.ok(overshoot <= 1.0001, 'no permanent stretch');
});

test('arm() hides the model until the reveal is played', () => {
  const model = finished(); const root = new THREE.Group(); root.updateMatrixWorld(true);
  model.arm(); model.update(1, root.matrixWorld);
  assert.ok(model.armed && model.items.every(i => !i.group.visible) && model.trees.every(t => !t.group.visible) && model.gate === 0);
  model.update(1, root.matrixWorld);
  assert.ok(model.items.every(i => !i.group.visible), 'time does not advance while armed');
  model.playReveal(); model.update(0.5, root.matrixWorld);
  assert.ok(!model.armed && model.revealTime > 0);
});

test('the scan plane clips unrevealed lawn and is parked away once finished', () => {
  const model = createParkModel(); model.playReveal();
  const root = new THREE.Group(); root.updateMatrixWorld(true);
  model.update(SWEEP_SECONDS / 2, root.matrixWorld);
  const material = [...model.materials][0];
  assert.equal(material.clippingPlanes.length, 1);
  assert.equal(material.clipShadows, true);
  const plane = material.clippingPlanes[0];
  const mid = SWEEP_FROM + (SWEEP_TO - SWEEP_FROM) / 2;
  assert.ok(plane.distanceToPoint(new THREE.Vector3(0, 0, mid - 1)) > 0 && plane.distanceToPoint(new THREE.Vector3(0, 0, mid + 1)) < 0, 'south of the line is clipped');
  model.update(model.duration + 2, root.matrixWorld);
  assert.ok(plane.distanceToPoint(new THREE.Vector3(0, 0, 7.6)) > 0, 'nothing clipped when finished');
});

test('the plane follows the anchor when the park is placed by AR', () => {
  const model = createParkModel(); model.playReveal();
  const anchor = new THREE.Matrix4().makeTranslation(5, 0, 0).multiply(new THREE.Matrix4().makeScale(2, 2, 2));
  model.update(SWEEP_SECONDS / 2, anchor);
  const plane = [...model.materials][0].clippingPlanes[0];
  const mid = SWEEP_FROM + (SWEEP_TO - SWEEP_FROM) / 2;
  const front = new THREE.Vector3(1, 0, mid - 1).applyMatrix4(anchor), behind = new THREE.Vector3(1, 0, mid + 1).applyMatrix4(anchor);
  assert.ok(plane.distanceToPoint(front) > 0 && plane.distanceToPoint(behind) < 0);
});

import { BLOCK_ROOF, BLOCK_STYLE, CITY, STYLES } from '../src/park-textures.js';

test('every printed block is dressed as a real park building and the signature details exist', () => {
  assert.equal(BLOCK_STYLE.length, MODEL_SPEC.blocks.length);
  for (const name of BLOCK_STYLE) assert.ok(STYLES[name], `unknown style ${name}`);
  assert.deepEqual([...new Set(BLOCK_STYLE)].sort(), ['aquatics', 'copper', 'hall', 'hereEast', 'mint', 'relief', 'sand', 'village']);
  const model = finished();
  const byName = name => { let found = null; model.root.traverse(o => { if (o.name === name) found = o; }); return found; };

  const aquatics = MODEL_SPEC.blocks[BLOCK_STYLE.indexOf('aquatics')];
  const wave = byName('wave-roof'); assert.ok(wave, 'Aquatics Centre has its wave roof');
  const position = wave.geometry.getAttribute('position'); let lo = Infinity, hi = -Infinity;
  for (let i = 0; i < position.count; i++) { lo = Math.min(lo, position.getY(i)); hi = Math.max(hi, position.getY(i)); }
  assert.ok(hi - lo > 0.2, `the roof actually undulates (${(hi - lo).toFixed(2)} cm)`);
  const xs = aquatics.layers[0].polys[0].ring.map(p => p[0]), zs = aquatics.layers[0].polys[0].ring.map(p => p[1]);
  for (let i = 0; i < position.count; i++) {
    assert.ok(position.getX(i) > Math.min(...xs) - 0.12 && position.getX(i) < Math.max(...xs) + 0.12 && position.getZ(i) > Math.min(...zs) - 0.12 && position.getZ(i) < Math.max(...zs) + 0.12, 'roof stays over its building');
  }

  const orbit = byName('orbit-tower'); const strands = orbit.children.filter(o => o.geometry?.type === 'TubeGeometry');
  assert.equal(strands.length, 3, 'three looping red steel strands around the stair core');
  const stadium = byName('stadium'); const paddles = stadium.children.filter(o => o.geometry?.type === 'ConeGeometry');
  assert.equal(paddles.length, 14, 'the stadium has its 14 floodlight paddles');
  assert.ok(byName('stadium-roof'), 'cantilever roof');

  let pipes = 0; model.root.traverse(o => { if (o.isInstancedMesh) pipes += o.count; });
  assert.ok(pipes >= 20, `Copper Box roof light pipes (${pipes})`);
  assert.ok(byName('velodrome'), 'velodrome with cedar walls and net roof');
});

test('toy-city details from the reference illustration: parapets, setbacks, masts, air-conditioning, dome, mint tanks', () => {
  assert.equal(BLOCK_ROOF.length, MODEL_SPEC.blocks.length);
  const model = finished();
  const count = name => { let n = 0; model.root.traverse(o => { if (o.name === name) n++; }); return n; };
  const parapetBlocks = BLOCK_STYLE.filter(name => STYLES[name].parapet).length;
  assert.ok(count('parapet') >= parapetBlocks - 1 && count('parapet') <= parapetBlocks + 4, `cream parapets round the flat roofs (${count('parapet')})`);
  const tierCount = BLOCK_STYLE.reduce((n, name, i) => n + (STYLES[name].tiers?.length || 0) * MODEL_SPEC.blocks[i].layers.at(-1).polys.length, 0);
  assert.equal(count('tier'), tierCount, 'stepped setbacks on the towers');
  for (const [name, minimum] of [['mast', 3], ['flag', 1], ['dome', 1], ['drum', 1], ['tank', 1], ['ac-box', 8]]) assert.ok(count(name) >= minimum, `${name}: ${count(name)}`);
  // the same palette everywhere: no style falls back to the old silver / copper-brown scheme
  const warm = new Set([CITY.cream, CITY.mint, 0xe6a98a, 0xe8b98b, 0xf4e8d2, 0xf1e2c4, 0xf7f2e6]);
  for (const name of BLOCK_STYLE) assert.ok(warm.has(STYLES[name].wall), `${name} wall colour belongs to the illustration palette`);
  // every added detail is flagged as decoration, so the printed heights stay the reference
  model.root.traverse(o => { if (['parapet', 'tier', 'mast', 'flag', 'dome', 'drum', 'tank', 'ac-box'].includes(o.name)) assert.ok(o.userData.decor || o.parent?.userData?.decor || o.children.every(c => c.userData.decor), `${o.name} is decor`); });
});
