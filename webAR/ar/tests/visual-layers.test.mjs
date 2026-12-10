import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { STL_BASE64 } from '../src/model-data.js';
import { createEcologyOverlay } from '../src/ecology-overlay.js';
import { createWorldEffects } from '../src/world-effects.js';
import { NEST } from '../src/engine.js';

function printGeometry() {
  const bytes = Buffer.from(STL_BASE64, 'base64');
  const geometry = new STLLoader().parse(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength));
  const positions = geometry.getAttribute('position');
  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i), y = positions.getY(i), z = positions.getZ(i);
    positions.setXYZ(i, (x - 73.369568) / 10, z / 10, -(y - 76.08696) / 10);
  }
  geometry.computeVertexNormals(); geometry.computeBoundingBox();
  return geometry;
}

function surfaceSampler(geometry) {
  const mesh = new THREE.Mesh(geometry, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
  const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
  mesh.updateMatrixWorld(true);
  return (x, z) => {
    ray.set(new THREE.Vector3(x, 12, z), down);
    const hit = ray.intersectObject(mesh, false).find(h => h.face.normal.y > .1);
    assert.ok(hit, `the printed surface exists at ${x}, ${z}`);
    return { x, z, y: hit.point.y, normal: hit.face.normal.clone() };
  };
}

function fixture(t) {
  const geometry = printGeometry(), root = new THREE.Group();
  t.after(() => {
    const geometries = new Set([geometry]), materials = new Set(), textures = new Set();
    root.traverse(object => {
      if (object.geometry) geometries.add(object.geometry);
      for (const material of Array.isArray(object.material) ? object.material : object.material ? [object.material] : []) {
        materials.add(material);
        if (material.map) textures.add(material.map);
        for (const uniform of Object.values(material.uniforms || {})) if (uniform.value?.isTexture) textures.add(uniform.value);
      }
    });
    for (const item of [...geometries, ...materials, ...textures]) item.dispose();
  });
  return { geometry, root, surface: surfaceSampler(geometry) };
}

function weather(time, rain, wind = .08, paused = false) {
  return { time, weather: rain > .5 ? 'rainy' : 'sunny', weatherMix: { rain, wind, sun: 1 - rain * .78 },
    windDirection: 35, paused, speed: 1, atmosphere: { afterRain: 0 } };
}

function visualState(root) {
  const state = [];
  root.traverse(object => {
    const uniforms = {};
    for (const [key, entry] of Object.entries(object.material?.uniforms || {})) {
      const value = entry.value;
      if (typeof value === 'number') uniforms[key] = value;
      else if (value?.toArray) uniforms[key] = value.toArray();
    }
    state.push({ visible: object.visible, position: object.position.toArray(), rotation: object.quaternion.toArray(),
      scale: object.scale.toArray(), vertices: Array.from(object.geometry?.attributes.position?.array || []),
      instances: Array.from(object.instanceMatrix?.array || []), uniforms });
  });
  return state;
}

function finiteGeometry(root) {
  root.traverse(object => {
    for (const attribute of Object.values(object.geometry?.attributes || {})) {
      assert.ok(attribute.array.every(Number.isFinite), `${object.name || object.type} has finite vertex data`);
    }
    if (object.instanceMatrix) assert.ok(object.instanceMatrix.array.every(Number.isFinite));
    assert.ok([...object.position.toArray(), ...object.scale.toArray(), ...object.quaternion.toArray()].every(Number.isFinite));
  });
}

function canvasStub(t) {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'document');
  // Canvas textures are built, not rasterised: these tests check CPU geometry and lifecycle, not pixels or a WebGL driver.
  const gradient = () => ({ addColorStop() {} });
  const context = new Proxy({ createRadialGradient: gradient, createLinearGradient: gradient }, {
    get: (target, key) => key in target ? target[key] : () => {},
  });
  Object.defineProperty(globalThis, 'document', { configurable: true, value: {
    createElement(tag) { assert.equal(tag, 'canvas'); return { width: 0, height: 0, getContext: () => context }; }
  } });
  t.after(() => original ? Object.defineProperty(globalThis, 'document', original) : delete globalThis.document);
}

test('dense lawn remains attached to real ground and clear of the nest without modifying the print', t => {
  const f = fixture(t), original = f.geometry.attributes.position.array.slice();
  const ecology = createEcologyOverlay(f);
  const lawn = ecology.group.getObjectByName('continuous-fine-curved-lawn');
  assert.ok(lawn?.geometry.isInstancedBufferGeometry);
  const bases = lawn.geometry.getAttribute('aBase');
  assert.equal(bases.count, ecology.stats.grassBlades);
  assert.ok(bases.count > 20000, 'the board receives continuous turf rather than a few decorative clumps');
  for (let i = 0; i < bases.count; i++) {
    assert.ok(Math.abs(bases.getY(i) - .6) < .04);
    assert.ok(Math.abs(bases.getX(i)) <= 7.35 && Math.abs(bases.getZ(i)) <= 7.62);
    assert.ok(Math.hypot(bases.getX(i) - NEST.x, bases.getZ(i) - NEST.z) > .45);
  }
  // Evenly spaced deterministic samples check the upper STL surface, including roofs and water that share the board's horizontal footprint.
  for (let i = 0; i < bases.count; i += Math.max(1, Math.floor(bases.count / 256))) {
    assert.ok(Math.abs(f.surface(bases.getX(i), bases.getZ(i)).y - .6) < .025);
  }
  ecology.update(weather(5, 0), .016);
  finiteGeometry(ecology.group);
  assert.deepEqual(f.geometry.attributes.position.array, original);
  assert.equal(f.geometry.getAttribute('color'), undefined, 'the printed architecture acquires no vertex paint');
});

test('lawn quality preserves board coverage while pause and repeated tracking fades stay stable', t => {
  const ecology = createEcologyOverlay(fixture(t));
  const lawn = ecology.group.getObjectByName('continuous-fine-curved-lawn');
  const highCount = lawn.geometry.instanceCount, bases = lawn.geometry.getAttribute('aBase');
  const objects = []; ecology.group.traverse(object => objects.push(object.uuid));
  const quadrants = count => {
    const totals = [0, 0, 0, 0];
    for (let i = 0; i < count; i++) totals[(bases.getX(i) > 0 ? 1 : 0) + (bases.getZ(i) > 0 ? 2 : 0)]++;
    return totals.map(value => value / count);
  };
  ecology.setQuality(0);
  const lowCount = lawn.geometry.instanceCount;
  assert.ok(lowCount > 0 && lowCount < highCount);
  quadrants(highCount).forEach((share, i) => assert.ok(Math.abs(share - quadrants(lowCount)[i]) < .03));
  ecology.setQuality(1);
  assert.equal(lawn.geometry.instanceCount, highCount);
  assert.equal(lawn.geometry.getAttribute('aBase'), bases, 'quality switches reuse the same planted roots');
  const snapshot = weather(12, .4, .7);
  ecology.update(snapshot, .016); ecology.setVisibility(.35);
  const before = visualState(ecology.group);
  ecology.update({ ...snapshot, paused: true }, 1); ecology.setVisibility(.35);
  assert.deepEqual(visualState(ecology.group), before);
  ecology.group.traverse(object => {
    if (object.material?.userData.trackingUniform) assert.equal(object.material.userData.trackingUniform.value, .35);
  });
  ecology.setVisibility(1); ecology.setQuality(0); ecology.setQuality(1);
  assert.equal(lawn.material.userData.trackingUniform.value, 1);
  const afterObjects = []; ecology.group.traverse(object => afterObjects.push(object.uuid));
  assert.deepEqual(afterObjects, objects, 'quality and visibility changes do not accumulate scene resources');
});

test('overhead weather stays inside its framing envelope and rain stops at the actual printed surfaces', t => {
  canvasStub(t);
  const f = fixture(t), effects = createWorldEffects(f);
  const clouds = effects.group.children.filter(object => object.name.startsWith('weather-cloud-bank-'));
  const rain = effects.group.getObjectByName('cloud-linked-rain');
  const ripples = effects.group.getObjectByName('surface-rain-ripples');
  assert.ok(clouds.length >= 4, 'the atmosphere has a distributed overhead cloud bank');
  assert.ok(rain?.isLineSegments && ripples?.isInstancedMesh);
  assert.equal(rain.userData.impacts.length, effects.stats.rainDrops);
  assert.ok(effects.framingPoints.length >= 4);
  const envelope = new THREE.Box3().setFromPoints(effects.framingPoints.map(p => new THREE.Vector3(p.x, p.y, p.z)));
  envelope.expandByScalar(.001);
  assert.ok(envelope.max.y > f.geometry.boundingBox.max.y + 1);
  for (const time of [0, 12, 55]) {
    effects.update(weather(time, 1, 1), .05);
    effects.group.updateMatrixWorld(true);
    finiteGeometry(effects.group);
    for (const cloud of clouds) {
      const bounds = new THREE.Box3().setFromObject(cloud);
      assert.ok(envelope.containsBox(bounds), `the framing points include ${cloud.name} at time ${time}`);
      assert.ok(bounds.min.y > f.geometry.boundingBox.max.y, 'clouds stay above printed buildings');
    }
    const vertices = rain.geometry.attributes.position.array;
    rain.userData.impacts.forEach((impact, i) => {
      assert.ok(vertices[i * 6 + 1] >= impact.y + .011);
      assert.ok(vertices[i * 6 + 4] >= impact.y + .011);
      if (i % 12 === 0) assert.ok(Math.abs(f.surface(impact.x, impact.z).y - impact.y) < .001);
    });
    const matrix = new THREE.Matrix4(), point = new THREE.Vector3();
    for (let i = 0; i < ripples.count; i += 8) {
      ripples.getMatrixAt(i, matrix); point.setFromMatrixPosition(matrix);
      assert.ok(Math.abs(point.y - f.surface(point.x, point.z).y) < .04);
    }
  }
});

test('weather responds to rain, pauses and resets without recreating resources or compounding tracking fade', t => {
  canvasStub(t);
  const effects = createWorldEffects(fixture(t));
  const rain = effects.group.getObjectByName('cloud-linked-rain');
  const puddles = effects.group.getObjectByName('surface-rain-puddles');
  const objects = []; effects.group.traverse(object => objects.push(object.uuid));
  effects.update(weather(0, 0), .016);
  assert.equal(rain.visible, false);
  for (let i = 1; i <= 30; i++) effects.update(weather(i / 10, 1, .7), .1);
  assert.equal(rain.visible, true);
  assert.ok(puddles.visible && puddles.material.opacity > 0);
  const highCount = rain.geometry.drawRange.count;
  effects.setQuality('low');
  const lowCount = rain.geometry.drawRange.count;
  assert.ok(lowCount > 0 && lowCount < highCount);
  effects.setQuality('high');
  assert.equal(rain.geometry.drawRange.count, highCount);
  effects.setVisibility(.4);
  const before = visualState(effects.group), opacity = rain.material.opacity;
  effects.update(weather(3, 1, .7, true), 1); effects.setVisibility(.4);
  assert.deepEqual(visualState(effects.group), before);
  assert.equal(rain.material.opacity, opacity, 'standard-material fade remains the renderer’s responsibility');
  effects.group.traverse(object => {
    if (object.material?.userData.trackingUniform) assert.equal(object.material.userData.trackingUniform.value, .4);
  });
  effects.setVisibility(1);
  effects.update(weather(0, 0), 0);
  assert.equal(rain.visible, false);
  assert.equal(puddles.visible, false, 'reset clears retained surface wetness');
  const after = []; effects.group.traverse(object => after.push(object.uuid));
  assert.deepEqual(after, objects);
});
