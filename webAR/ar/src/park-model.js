import * as THREE from 'three';
import { MODEL_SPEC as SPEC } from './model-spec.js';
import { BLOCK_ROOF, BLOCK_STYLE, CITY, FACADES, STYLES, canvasTexture, hex, seeded } from './park-textures.js';

/**
 * The virtual maquette that replaces the printed one. Footprints, levels, channels, bowl and mound all come from the STL
 * (tools/derive-model-spec.py), so flowers, bees, rain and nest sit on the same heights. Palette: sage lawn, cream stone,
 * honey trim, lavender and coral accents, flat shading, soft shadows.
 *
 * Reveal: a scan line sweeps north to south (the line world-effects draws). Terrain and water appear behind it, each
 * building rises as the line passes, trees last, then `gate` opens the living layer.
 */
/** The reveal used to take 4.5 s. All durations are scaled by this pace (0.45, about 2 s) so the model appears soon after recognition. */
export const REVEAL_PACE = 0.45;
export const SWEEP_SECONDS = 3.3 * REVEAL_PACE;
export const SWEEP_FROM = -8, SWEEP_TO = 9;
const GROUND = SPEC.ground;                 // 0.6 cm: the printed ground plane
const SLAB_TOP = 0.30;                      // lawn layer sits on a cream plinth
const PAL = {
  lawn: 0xa9cc86, lawnDeep: 0x98bd75, bank: 0xe6dcc0, slab: 0xe9e1cc, trim: 0xe8b640, sand: 0xe5d8b1,
  waterDeep: 0x5f9fb4, waterLight: 0x9fd0d6, ink: 0x272b25,
  wall: [CITY.cream, 0xf1dcc4, CITY.creamDeep, 0xe9ecd8, 0xf6e7c2],
  accent: [CITY.coral, CITY.teal, CITY.ochre, 0x9fc27a],
  roof: 0xf6f1e4, glass: 0x9db6c4, leaf: [0x9fc66c, 0x86b45a, 0xb3d179, 0x78a954], bark: 0xa67c52,
};
const easeOutCubic = t => 1 - Math.pow(1 - t, 3);
const easeOutBack = (t, s = 1.45) => { const c = t - 1; return 1 + c * c * ((s + 1) * c + s); };
const clamp01 = t => Math.max(0, Math.min(1, t));

const bevel = 0.025;
function shapeOf(poly, scale = 1, about = null) {
  const c = about || centroid(poly.ring);
  const map = ([x, z]) => new THREE.Vector2(c[0] + (x - c[0]) * scale, -(c[1] + (z - c[1]) * scale));
  const shape = new THREE.Shape(poly.ring.map(map));
  for (const hole of poly.holes || []) shape.holes.push(new THREE.Path(hole.map(map)));
  return shape;
}
function centroid(ring) { let x = 0, z = 0; for (const p of ring) { x += p[0]; z += p[1]; } return [x / ring.length, z / ring.length]; }
function boundsOf(ring) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  return { x0, x1, z0, z1, w: x1 - x0, d: z1 - z0 };
}
/** Extrude a footprint upwards: result spans y = [0, depth] (the caller positions it). */
export function extrudeUp(shape, depth, b = bevel) {
  const useBevel = b > 0 && depth > 4 * b;
  const geo = new THREE.ExtrudeGeometry(shape, useBevel
    ? { depth: depth - 2 * b, bevelEnabled: true, bevelThickness: b, bevelSize: b, bevelOffset: -b, bevelSegments: 1, curveSegments: 1 }
    : { depth, bevelEnabled: false, curveSegments: 1 });
  if (useBevel) geo.translate(0, 0, b);
  geo.rotateX(-Math.PI / 2);
  return geo;
}
function pointInRing(x, z, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, zi] = ring[i], [xj, zj] = ring[j];
    if ((zi > z) !== (zj > z) && x < (xj - xi) * (z - zi) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

function lawnTexture() {
  return canvasTexture((g, s) => {
    g.fillStyle = hex(PAL.lawn); g.fillRect(0, 0, s, s);
    g.fillStyle = hex(PAL.lawnDeep);
    for (let i = -s; i < s * 2; i += s / 8) { g.save(); g.translate(i, 0); g.rotate(0.62); g.fillRect(0, -s, s / 16, s * 3); g.restore(); }
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(${90 + seeded(i) * 60},${130 + seeded(i + 9) * 60},${80 + seeded(i + 3) * 40},.16)`; g.fillRect(seeded(i + 5) * s, seeded(i + 7) * s, 2, 2); }
  }, 256);
}
const waterVertex = `varying vec3 vP; void main(){ vP=position; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const waterFragment = `uniform float uTime,uSweep,uVis; uniform vec3 uDeep,uLight; varying vec3 vP;
void main(){
  if(vP.z>uSweep) discard;
  vec2 p=vP.xz;
  float w=sin(p.x*3.1+p.y*2.3+uTime*1.3)+sin(p.x*5.3-p.y*3.7-uTime*1.7)*.6+sin((p.x+p.y)*7.9+uTime*2.3)*.35;
  float shade=.5+.5*w/1.95;
  vec3 col=mix(uDeep,uLight,shade*.75+.1);
  float glint=smoothstep(.93,1.,sin(p.x*9.0+uTime*2.1)*sin(p.y*8.0-uTime*1.6)*.5+.5);
  col+=glint*.16;
  float edge=exp(-pow((vP.z-uSweep)*2.4,2.))*.35;
  gl_FragColor=vec4(col+edge,.9*uVis);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export function createParkModel({ avoid: reserved = [] } = {}) {
  const root = new THREE.Group(); root.name = 'redesigned-park-model';
  const mats = [];                                   // every standard material, for clipping/fade
  const std = (color, extra = {}) => { const m = new THREE.MeshStandardMaterial({ color, roughness: .9, metalness: 0, flatShading: true, clippingPlanes: clipList, clipShadows: true, ...extra }); mats.push(m); return m; };
  const sweepPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);            // keeps z <= sweep (park frame)
  const worldPlane = new THREE.Plane();
  const clipList = [worldPlane];
  const lawnTex = lawnTexture();
  const w = SPEC.footprint.w, d = SPEC.footprint.d;
  const meshes = [];
  const add = (geo, material, { castShadow = true, receiveShadow = true, parent = root } = {}) => {
    const m = new THREE.Mesh(geo, material); m.castShadow = castShadow; m.receiveShadow = receiveShadow; parent.add(m); meshes.push(m); return m;
  };
  const decor = mesh => { mesh.userData.decor = true; return mesh; };   // trims that sit above the printed relief

  // ── terrain ──
  const terrain = new THREE.Group(); terrain.name = 'terrain'; root.add(terrain);
  const rect = hw => new THREE.Shape([new THREE.Vector2(-w / 2 - hw, -d / 2 - hw), new THREE.Vector2(w / 2 + hw, -d / 2 - hw), new THREE.Vector2(w / 2 + hw, d / 2 + hw), new THREE.Vector2(-w / 2 - hw, d / 2 + hw)]);
  const plinth = extrudeUp(rect(0.1), SLAB_TOP, 0.03); add(plinth, std(PAL.slab), { parent: terrain });
  const trimGeo = extrudeUp(rect(0.1), 0.035, 0); trimGeo.translate(0, SLAB_TOP - 0.06, 0); add(trimGeo, std(PAL.trim), { parent: terrain });
  const lawnShape = rect(0.04);
  const waterSets = SPEC.water;
  for (const set of waterSets) for (const poly of set.polys) lawnShape.holes.push(new THREE.Path(poly.ring.map(([x, z]) => new THREE.Vector2(x, -z))));
  const lawnGeo = extrudeUp(lawnShape, GROUND - SLAB_TOP, 0.02); lawnGeo.translate(0, SLAB_TOP, 0);
  const lawnCap = std(0xffffff, { map: lawnTex }); if (lawnTex) lawnTex.repeat.set(.25, .25);
  add(lawnGeo, [lawnCap, std(PAL.bank)], { parent: terrain });
  // water channels: sandy bed, then an animated surface
  const waterUniforms = { uTime: { value: 0 }, uSweep: { value: SWEEP_FROM }, uVis: { value: 1 }, uDeep: { value: new THREE.Color(PAL.waterDeep) }, uLight: { value: new THREE.Color(PAL.waterLight) } };
  const waterMat = new THREE.ShaderMaterial({ uniforms: waterUniforms, vertexShader: waterVertex, fragmentShader: waterFragment, transparent: true, depthWrite: false });
  const waterLevels = { deep: [0.33, 0.44], shallow: [0.53, 0.565] };
  for (const set of waterSets) {
    const [bed, surface] = waterLevels[set.kind] || waterLevels.deep;
    for (const poly of set.polys) {
      const shape = shapeOf(poly);
      const bedGeo = extrudeUp(shape, bed - SLAB_TOP + 0.01, 0); bedGeo.translate(0, SLAB_TOP - 0.01, 0); add(bedGeo, std(PAL.sand), { parent: terrain, castShadow: false });
      const sg = new THREE.ShapeGeometry(shape, 1); sg.rotateX(-Math.PI / 2); sg.translate(0, surface, 0);
      const wm = new THREE.Mesh(sg, waterMat); wm.name = 'water'; wm.renderOrder = 2; terrain.add(wm);
    }
  }

  // ── buildings ──
  // Each printed block takes the skin of a real park building (see park-textures.js).
  const items = [];                                   // everything that rises during the reveal
  const facadeCache = new Map();
  const facadeFor = name => { if (!facadeCache.has(name)) facadeCache.set(name, FACADES[name]?.(256) || null); return facadeCache.get(name); };
  const skin = style => { const tex = facadeFor(style.tex); const m = std(tex ? 0xffffff : style.wall, { map: tex || null, emissive: 0xe8b640, emissiveIntensity: 0 }); m.userData.flash = true; return m; };
  const makeRise = (group, centre, kind, extra = {}) => { group.position.y = GROUND; group.scale.y = 0.001; group.visible = false; items.push({ group, z: centre[1], x: centre[0], kind, delay: 0, ...extra }); return group; };
  const marked = mesh => { mesh.userData.decor = true; return mesh; };
  const decorBox = (parent, bw, bh, bd, x, y, z, color) => { const g = new THREE.BoxGeometry(bw, bh, bd); g.translate(x, y + bh / 2, z); return marked(add(g, std(color), { parent })); };
  const lighter = (color, k = .35) => new THREE.Color(color).lerp(new THREE.Color(0xffffff), k);
  const GANTRY = [CITY.peach, CITY.mint, CITY.gold, CITY.coral, 0xc9d8a0];

  /** Oriented bounding box of a footprint ring (principal axes), in park coordinates. */
  function obbOf(ring) {
    const [cx, cz] = centroid(ring); let sxx = 0, sxz = 0, szz = 0;
    for (const [x, z] of ring) { const dx = x - cx, dz = z - cz; sxx += dx * dx; sxz += dx * dz; szz += dz * dz; }
    const ang = 0.5 * Math.atan2(2 * sxz, sxx - szz), ux = Math.cos(ang), uz = Math.sin(ang);
    let smin = Infinity, smax = -Infinity, tmin = Infinity, tmax = -Infinity;
    for (const [x, z] of ring) { const s = (x - cx) * ux + (z - cz) * uz, t = -(x - cx) * uz + (z - cz) * ux; smin = Math.min(smin, s); smax = Math.max(smax, s); tmin = Math.min(tmin, t); tmax = Math.max(tmax, t); }
    return { cx, cz, ux, uz, smin, smax, tmin, tmax };
  }
  function nearestOnRing(ring, x, z) {
    let best = [x, z], bestD = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const [ax, az] = ring[i], [bx, bz] = ring[(i + 1) % ring.length], dx = bx - ax, dz = bz - az;
      const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1))), qx = ax + dx * t, qz = az + dz * t, d = Math.hypot(x - qx, z - qz);
      if (d < bestD) { bestD = d; best = [qx, qz]; }
    }
    return best;
  }
  /** Aquatics-Centre-style roof: a thin aluminium wave over a timber soffit. */
  function waveSlab(ring, baseY, amp, thick = 0.04, nx = 30, nt = 10) {
    const o = obbOf(ring), m = 0.012, s0 = o.smin + m, s1 = o.smax - m, t0 = o.tmin + m, t1 = o.tmax - m;
    const at = (i, j) => {
      const s = s0 + (s1 - s0) * i / nx, t = t0 + (t1 - t0) * j / nt, u = i / nx, v = j / nt;
      const lift = amp * Math.pow(Math.sin(Math.PI * (0.06 + 0.88 * u)), 1.6) * (1 - 0.5 * Math.pow(2 * v - 1, 2));
      const x = o.cx + s * o.ux - t * o.uz, z = o.cz + s * o.uz + t * o.ux;
      const [px, pz] = pointInRing(x, z, ring) ? [x, z] : nearestOnRing(ring, x, z);        // the roof never overhangs a chamfered corner
      return [px, baseY + 0.025 + lift, pz];
    };
    const pos = []; for (let j = 0; j <= nt; j++) for (let i = 0; i <= nx; i++) pos.push(...at(i, j));
    const per = pos.length / 3; for (let j = 0; j <= nt; j++) for (let i = 0; i <= nx; i++) { const p = at(i, j); pos.push(p[0], p[1] - thick, p[2]); }
    const id = (layer, i, j) => layer * per + j * (nx + 1) + i, top = [], skirt = [], bottom = [];
    for (let j = 0; j < nt; j++) for (let i = 0; i < nx; i++) {
      top.push(id(0, i, j), id(0, i, j + 1), id(0, i + 1, j), id(0, i + 1, j), id(0, i, j + 1), id(0, i + 1, j + 1));
      bottom.push(id(1, i, j), id(1, i + 1, j), id(1, i, j + 1), id(1, i + 1, j), id(1, i + 1, j + 1), id(1, i, j + 1));
    }
    const quad = (a0, a1) => skirt.push(id(0, ...a0), id(1, ...a0), id(0, ...a1), id(0, ...a1), id(1, ...a0), id(1, ...a1));
    for (let i = 0; i < nx; i++) { quad([i, 0], [i + 1, 0]); quad([i, nt], [i + 1, nt]); }
    for (let j = 0; j < nt; j++) { quad([0, j], [0, j + 1]); quad([nx, j], [nx, j + 1]); }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex([...top, ...skirt, ...bottom]); geo.addGroup(0, top.length + skirt.length, 0); geo.addGroup(top.length + skirt.length, bottom.length, 1);
    const uv = []; for (let layer = 0; layer < 2; layer++) for (let j = 0; j <= nt; j++) for (let i = 0; i <= nx; i++) uv.push((i / nx) * (s1 - s0), (j / nt) * (t1 - t0));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.computeVertexNormals(); return geo;
  }
  function lightPipes(parent, b, c, y, color) {
    const nx = Math.max(4, Math.round(b.w * .8 / 0.16)), nz = Math.max(3, Math.round(b.d * .8 / 0.16)), count = nx * nz;
    const mesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(.032, .04, .05, 8), std(color), count), dummy = new THREE.Object3D();
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) { dummy.position.set(c[0] + ((i + .5) / nx - .5) * b.w * .8, y + .025, c[1] + ((j + .5) / nz - .5) * b.d * .8); dummy.updateMatrix(); mesh.setMatrixAt(i * nz + j, dummy.matrix); }
    mesh.castShadow = false; marked(mesh); parent.add(mesh); meshes.push(mesh);
  }

  /** A thin cream rim round a roof: the parapet that makes a flat top read as a roof. */
  function parapetRing(group, poly, c, b, y, color, h = 0.04, t = 0.05) {
    const outer = shapeOf(poly, 1, c), k = Math.max(0.6, Math.min(0.95, 1 - t / (Math.min(b.w, b.d) / 2)));
    outer.holes.push(new THREE.Path(shapeOf(poly, k, c).getPoints()));
    const g = extrudeUp(outer, h, 0); g.translate(0, y - 0.012, 0);
    marked(add(g, std(color), { parent: group, castShadow: false })).name = 'parapet';
  }
  /** Rooftop details: masts, air-conditioning boxes, a banded dome, a mint tank on copper legs. */
  function roofFurniture(group, poly, c, b, y, extras, bi) {
    if (!extras.length) return;
    const fit = (x, z) => pointInRing(x, z, poly.ring) ? [x, z] : nearestOnRing(poly.ring, c[0] + (x - c[0]) * .5, c[1] + (z - c[1]) * .5);
    const cream = std(0xfbf7ee), slate = std(CITY.slate), mint = std(CITY.mint), copper = std(CITY.copper), ctop = std(lighter(CITY.mint, .35)), wallRoof = std(0xf6efe0);
    const small = Math.min(b.w, b.d);
    const drum = (x, z, r, name) => {
      const grp = new THREE.Group(); grp.name = name; grp.position.set(x, y, z); group.add(grp);
      const foot = marked(add(new THREE.CylinderGeometry(r * 1.06, r * 1.06, 0.03, 14), copper, { parent: grp })); foot.position.y = 0.015;
      const body = marked(add(new THREE.CylinderGeometry(r, r, r * 1.05, 14), mint, { parent: grp })); body.position.y = 0.03 + r * 0.525;
      const cap = marked(add(new THREE.CylinderGeometry(r * 0.96, r * 0.96, 0.012, 14), ctop, { parent: grp })); cap.position.y = 0.03 + r * 1.05 + 0.006;
    };
    if (extras.includes('mast')) {
      const mast = marked(add(new THREE.CylinderGeometry(0.011, 0.016, 0.34, 5), cream, { parent: group })); mast.position.set(c[0], y + 0.17, c[1]); mast.name = 'mast';
      if (extras.includes('flag')) {
        const flag = new THREE.Shape([new THREE.Vector2(0, 0), new THREE.Vector2(0.12, 0.04), new THREE.Vector2(0, 0.08)]);
        const fg = new THREE.ShapeGeometry(flag); fg.translate(0.01, y + 0.26, 0);
        const f = marked(add(fg, std(CITY.flag, { side: THREE.DoubleSide }), { parent: group, castShadow: false })); f.position.set(c[0], 0, c[1]); f.name = 'flag';
      }
    }
    if (extras.includes('ac')) {
      const n = small > 0.8 ? 3 : 2;
      for (let k = 0; k < n; k++) {
        const [x, z] = fit(c[0] + (seeded(bi * 17 + k * 5 + 1) - .5) * b.w * .46, c[1] + (seeded(bi * 13 + k * 7 + 2) - .5) * b.d * .4);
        const w = .07 + seeded(bi + k * 3) * .06, box = marked(add(new THREE.BoxGeometry(w * 1.5, w * .8, w), cream, { parent: group })); box.position.set(x, y + w * .4, z); box.name = 'ac-box';
        const fan = marked(add(new THREE.CylinderGeometry(w * .28, w * .28, .012, 8), slate, { parent: group, castShadow: false })); fan.position.set(x, y + w * .8 + .006, z);
      }
    }
    if (extras.includes('dome')) {
      const r = Math.min(.13, small * .17), [x, z] = fit(c[0] - b.w * .2, c[1]);
      const grp = new THREE.Group(); grp.name = 'dome'; grp.position.set(x, y + r * .55, z); group.add(grp);
      marked(add(new THREE.SphereGeometry(r, 16, 10), wallRoof, { parent: grp }));
      for (const lat of [-.5, 0, .5]) { const ring = marked(add(new THREE.TorusGeometry(r * Math.cos(lat) * 1.01, .009, 4, 20), std(CITY.peach), { parent: grp, castShadow: false })); ring.rotation.x = Math.PI / 2; ring.position.y = r * Math.sin(lat); }
    }
    if (extras.includes('drum')) { const [x, z] = fit(c[0] + b.w * .22, c[1] + b.d * .05); drum(x, z, Math.min(.075, small * .1), 'drum'); }
    if (extras.includes('tank')) { const [x, z] = fit(c[0] + b.w * .1, c[1]); drum(x, z, Math.min(.08, small * .14), 'tank'); }
  }

  SPEC.blocks.forEach((block, bi) => {
    const group = new THREE.Group(); group.name = `building-${bi}`; root.add(group);
    const styleName = BLOCK_STYLE[bi] || 'hall', style = STYLES[styleName];
    const roofMap = style.roofTex ? facadeFor(style.roofTex) : null;
    const wall = skin(style), roof = std(roofMap ? 0xffffff : style.roof, { map: roofMap || null }), band = std(style.band);
    const roofTop = std(roofMap ? 0xf6f6f6 : lighter(style.roof), { map: roofMap || null, roughness: .85 });
    block.layers.forEach((layer, li) => {
      const top = layer.h - GROUND, last = li === block.layers.length - 1;
      for (const poly of layer.polys) {
        const b = boundsOf(poly.ring), c = centroid(poly.ring);
        add(extrudeUp(shapeOf(poly), top, 0.02), [roof, wall], { parent: group });
        const bandH = style.wave ? 0.03 : (style.bandH || 0.05), bandGeo = extrudeUp(shapeOf(poly, 1.03, c), bandH, 0); bandGeo.translate(0, top - bandH, 0); marked(add(bandGeo, band, { parent: group, castShadow: false }));
        if (style.wave && last) {                                                              // aluminium wave roof over a timber soffit
          const wave = marked(add(waveSlab(poly.ring, top, Math.min(0.3, b.d * .12), 0.04, 30, 10, roofMap), [std(roofMap ? 0xffffff : 0xe3e8ea, { map: roofMap || null, side: THREE.DoubleSide, roughness: .6 }), std(style.band, { side: THREE.DoubleSide })], { parent: group }));
          wave.name = 'wave-roof';
          continue;
        }
        const inset = 1 - Math.min(0.32, 0.2 / Math.max(0.2, Math.min(b.w, b.d)) * 2);
        const roofGeo = extrudeUp(shapeOf(poly, inset, c), 0.012, 0); roofGeo.translate(0, top, 0);
        marked(add(roofGeo, style.garden ? std(0xa5c58e) : roofTop, { parent: group, castShadow: false }));      // green roof garden for the East Village blocks
        if (last && style.parapet) parapetRing(group, poly, c, b, top + 0.012, style.parapet);   // the cream rim that frames every flat roof
        let crown = top + 0.012;
        if (last && style.tiers) {                                                             // stepped setbacks, as in the illustration
          for (const [k, h] of style.tiers) {
            const tier = extrudeUp(shapeOf(poly, k, c), h, 0.01); tier.translate(0, crown, 0); marked(add(tier, [roof, wall], { parent: group })).name = 'tier';
            const lip = extrudeUp(shapeOf(poly, k + 0.05, c), 0.022, 0); lip.translate(0, crown + h - 0.022, 0); marked(add(lip, std(style.parapet || CITY.cream), { parent: group, castShadow: false }));
            crown += h;
          }
        }
        if (last) roofFurniture(group, poly, c, b, crown, BLOCK_ROOF[bi] || [], bi);
        if (last && style.pipes) lightPipes(group, b, c, top + 0.012, style.plant);              // Copper Box: the roof light pipes
        else if (last && style.plant && b.w > 0.8 && b.d > 0.8) decorBox(group, Math.min(.3, b.w * .2), .09, Math.min(.3, b.d * .2), c[0] + b.w * .12, top + .012, c[1] - b.d * .1, style.plant);
        if (last && styleName === 'hereEast' && b.w > 2.5) {                                     // the broadcast centre's colourful gantry studios
          const n = Math.round(b.w / .27);
          for (let k = 0; k < n; k++) decorBox(group, b.w / n * .8, .08 + (k % 3) * .035, .1, b.x0 + (k + .5) * b.w / n, 0, b.z0 - .07, GANTRY[k % GANTRY.length]);
        }
      }
    });
    makeRise(group, block.centre, 'building', { top: block.zmax });
  });
  // bridges: pale stone decks with a coloured edge
  SPEC.bridges.forEach((bridge, i) => {
    const group = new THREE.Group(); group.name = `bridge-${i}`; root.add(group);
    for (const poly of bridge.polys) {
      add(extrudeUp(shapeOf(poly), bridge.h, 0.012), [std(PAL.bank), std(PAL.bank)], { parent: group });
      const rail = extrudeUp(shapeOf(poly, 0.78), 0.03, 0); rail.translate(0, bridge.h, 0); marked(add(rail, std(PAL.accent[(i + 1) % 4]), { parent: group, castShadow: false }));
    }
    makeRise(group, centroid(bridge.polys[0].ring), 'bridge');
  });

  // ── London Stadium: seating bowl, track, cantilever roof, floodlights ──
  const lathe = (pts, segments) => new THREE.LatheGeometry(pts.map(([r, h]) => new THREE.Vector2(r, h - GROUND)).reverse(), segments);
  const radial = (profile, segments, closeBottom = true) => {
    const pts = profile.map(([r, h]) => new THREE.Vector2(r, h - GROUND));
    pts.unshift(new THREE.Vector2(0, pts[0].y));
    if (closeBottom) { const last = pts[pts.length - 1]; pts.push(new THREE.Vector2(last.x, -0.02)); }
    // LatheGeometry faces outwards when the profile runs bottom-up, and inwards across the top.
    return new THREE.LatheGeometry(pts.reverse(), segments);
  };
  if (SPEC.stadium) {
    const st = SPEC.stadium, group = new THREE.Group(); group.name = 'stadium'; root.add(group);
    const peak = st.profile.reduce((best, p, i) => p[1] > st.profile[best][1] ? i : best, 0), peakH = st.profile[peak][1];
    const seatsProfile = [[0.46, st.profile[5][1]], ...st.profile.slice(6, peak + 1)];
    const outerProfile = [st.profile[peak], ...st.profile.slice(peak + 1), [1.02, st.profile.at(-1)[1]], [1.02, GROUND - 0.02]];
    const seatTex = canvasTexture((g, size) => {
      const sectors = 28, cw = size / sectors;
      for (let i = 0; i < sectors; i++) { g.fillStyle = i % 2 ? '#f3efe4' : '#9aa1a9'; g.fillRect(i * cw, 0, cw + 1, size); }     // black-and-white seating, softened to the maquette's palette
      g.fillStyle = 'rgba(255,255,255,.28)'; for (let k = 1; k < 8; k++) g.fillRect(0, k * size / 8, size, 3);
      g.fillStyle = 'rgba(40,40,45,.18)'; for (let i = 0; i < sectors; i++) g.fillRect(i * cw, 0, 2, size);
    }, 512);
    const seats = add(lathe(seatsProfile, 56).scale(st.a, 1, st.b), std(seatTex ? 0xffffff : 0xaaaaaa, { map: seatTex || null }), { parent: group });
    add(lathe(outerProfile, 56).scale(st.a, 1, st.b), std(0xe9e3d4), { parent: group });
    const trackTex = canvasTexture((g, s) => {
      g.fillStyle = '#b8a4d6'; g.fillRect(0, 0, s, s);                                                                             // running track
      g.strokeStyle = 'rgba(255,255,255,.7)'; g.lineWidth = 2; for (let k = 0; k < 4; k++) { g.beginPath(); g.ellipse(s / 2, s / 2, s * (.495 - k * .03), s * (.495 - k * .03), 0, 0, Math.PI * 2); g.stroke(); }
      g.fillStyle = '#9fc482'; g.beginPath(); g.ellipse(s / 2, s / 2, s * .36, s * .36, 0, 0, Math.PI * 2); g.fill();               // field
      g.fillStyle = '#92b976'; for (let i = 0; i < 8; i += 2) { g.save(); g.beginPath(); g.ellipse(s / 2, s / 2, s * .36, s * .36, 0, 0, Math.PI * 2); g.clip(); g.fillRect(i * s / 8, 0, s / 8, s); g.restore(); }
      g.strokeStyle = 'rgba(255,255,255,.85)'; g.lineWidth = 3; g.strokeRect(s * .3, s * .38, s * .4, s * .24); g.beginPath(); g.moveTo(s / 2, s * .38); g.lineTo(s / 2, s * .62); g.stroke();
    }, 256, { repeat: false });
    const pitch = new THREE.Mesh(new THREE.CircleGeometry(1, 40), std(0xffffff, { map: trackTex, flatShading: false, emissive: 0x6f8f55, emissiveIntensity: 0 }));
    pitch.rotation.x = -Math.PI / 2; pitch.scale.set(st.a * .5, st.b * .5, 1); pitch.position.set(0, st.profile[0][1] - GROUND + 0.01, 0); pitch.receiveShadow = true; group.add(pitch); meshes.push(pitch);
    // White cantilever roof (45,000 m² on the real stadium): translucent front edge, white steel lattice outside.
    const roofTex = canvasTexture((g, size) => {
      g.fillStyle = '#e7e3d7'; g.fillRect(0, 0, size, size);
      g.fillStyle = 'rgba(120,128,135,.42)'; for (let i = 0; i < 56; i++) g.fillRect(i * size / 56, 0, 3, size);
      g.fillStyle = 'rgba(150,185,200,.55)'; g.fillRect(0, 0, size, size * .28);         // translucent front edge
      g.fillStyle = 'rgba(90,100,108,.35)'; g.fillRect(0, size * .28, size, 3);
    }, 256);
    const roofIn = [.62, peakH + .17], roofOut = [.985, peakH + .31];
    const roofMesh = marked(add(lathe([roofIn, roofOut], 56).scale(st.a, 1, st.b), std(roofTex ? 0xffffff : 0xe7e3d7, { map: roofTex || null, side: THREE.DoubleSide }), { parent: group })); roofMesh.name = 'stadium-roof';
    const latticeTex = canvasTexture((g, size) => {
      g.clearRect(0, 0, size, size); g.strokeStyle = '#f7f6f0'; g.lineWidth = 7;
      for (let k = -1; k < 9; k++) { g.beginPath(); g.moveTo(k * size / 8, size); g.lineTo(k * size / 8 + size / 8, 0); g.moveTo(k * size / 8 + size / 8, size); g.lineTo(k * size / 8, 0); g.stroke(); }
    }, 256);
    const lattice = marked(add(lathe([[1.0, GROUND + 0.03], [1.0, peakH + .32]], 56).scale(st.a, 1, st.b), std(0xffffff, { map: latticeTex || null, transparent: true, alphaTest: .35, side: THREE.DoubleSide }), { parent: group, castShadow: false, receiveShadow: false }));
    if (latticeTex) latticeTex.repeat.set(14, 1);
    for (let i = 0; i < 14; i++) {                                                                // the 14 hanging floodlight paddles
      const a = (i + .5) / 14 * Math.PI * 2, paddle = marked(new THREE.Mesh(new THREE.ConeGeometry(.05, .2, 3), std(0xdfe3e5)));
      paddle.position.set(Math.cos(a) * st.a * .93, peakH - GROUND + .12, Math.sin(a) * st.b * .93); paddle.rotation.set(0, -a, Math.PI / 2 * .35); paddle.castShadow = true; group.add(paddle); meshes.push(paddle);
    }
    group.position.set(st.centre[0], GROUND, st.centre[1]);
    items.push({ group, z: st.centre[1], x: st.centre[0], kind: 'stadium', delay: 0.1, grow: true }); group.visible = false; group.scale.set(0.7, 0.001, 0.7);
  }

  // ── Lee Valley VeloPark: cedar-clad velodrome, cable-net roof ──
  if (SPEC.mound) {
    const mo = SPEC.mound, group = new THREE.Group(); group.name = 'velodrome'; root.add(group);
    const prof = mo.profile.map(([r, h]) => [r, h]), rimH = prof.at(-1)[1] - GROUND;
    const netTex = canvasTexture((g, size) => {
      g.fillStyle = '#ece5d5'; g.fillRect(0, 0, size, size);
      g.fillStyle = 'rgba(120,100,70,.30)'; for (let i = 0; i < 40; i++) g.fillRect(i * size / 40, 0, 2, size); for (let j = 0; j < 14; j++) g.fillRect(0, j * size / 14, size, 2);
      g.fillStyle = 'rgba(255,255,255,.35)'; g.fillRect(0, 0, size, size * .08);
    }, 256);
    add(radial([...prof, [1.0, prof.at(-1)[1]]], 40, false).scale(mo.a, 1, mo.b), std(netTex ? 0xffffff : 0xece5d5, { map: netTex || null }), { parent: group });
    const cedar = facadeFor('cedar'), wallMat = std(cedar ? 0xffffff : 0xd7a86d, { map: cedar || null });
    if (cedar) cedar.repeat.set(10, 1);
    add(new THREE.LatheGeometry([new THREE.Vector2(1.0, -0.02), new THREE.Vector2(1.0, rimH)], 40).scale(mo.a, 1, mo.b), wallMat, { parent: group });
    const rim = marked(new THREE.Mesh(new THREE.TorusGeometry(1, 0.03, 4, 40), std(0xb98550))); rim.rotation.x = Math.PI / 2; rim.scale.set(mo.a * 1.0, mo.b * 1.0, 1); rim.position.y = rimH; rim.castShadow = true; group.add(rim); meshes.push(rim);
    group.rotation.y = mo.angle; group.position.set(mo.centre[0], GROUND, mo.centre[1]);
    items.push({ group, z: mo.centre[1], x: mo.centre[0], kind: 'mound', delay: 0.05, grow: true }); group.visible = false; group.scale.set(0.7, 0.001, 0.7);
  }

  // ── ArcelorMittal Orbit: red steel loops round a silver stair core ──
  if (SPEC.tower) {
    const tw = SPEC.tower, group = new THREE.Group(); group.name = 'orbit-tower'; root.add(group);
    const H = tw.h - GROUND - .2, red = std(0xc7343a, { roughness: .5 }), silver = std(0xd7dadc, { roughness: .6 });
    const core = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.075, H, 8, 1), silver); core.position.y = H / 2; core.castShadow = true; group.add(core); meshes.push(core);
    for (let k = 0; k < 3; k++) {
      const pts = [];
      for (let i = 0; i <= 44; i++) {
        const t = i / 44, ang = k * 2.094 + t * Math.PI * 5.4, r = tw.r * (1.02 - .72 * t + .22 * Math.sin(t * 7 + k * 2));
        pts.push(new THREE.Vector3(Math.cos(ang) * r, t * H, Math.sin(ang) * r));
      }
      const strand = marked(new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), 90, .022 - k * .002, 5, false), red)); strand.castShadow = true; group.add(strand); meshes.push(strand);
    }
    const loop = marked(new THREE.Mesh(new THREE.TorusGeometry(.2, .02, 5, 18), red)); loop.position.y = H * .84; loop.rotation.set(Math.PI / 2 - .5, 0, .4); group.add(loop); meshes.push(loop);
    const deck = marked(new THREE.Mesh(new THREE.CylinderGeometry(.15, .13, .05, 10), silver)); deck.position.y = H * .8; deck.castShadow = true; group.add(deck); meshes.push(deck);
    const crown = marked(new THREE.Mesh(new THREE.IcosahedronGeometry(.1, 0), red)); crown.position.y = H + .06; group.add(crown); meshes.push(crown);
    group.position.set(tw.centre[0], GROUND, tw.centre[1]);
    items.push({ group, z: tw.centre[1], x: tw.centre[0], kind: 'tower', delay: 0.15 }); group.visible = false; group.scale.set(1, 0.001, 1);
  }

  // ── trees ──
  const avoid = [];                                     // circles (x, z, r)
  const avoidBox = [];
  for (const b of SPEC.blocks) for (const l of b.layers) for (const p of l.polys) { const bb = boundsOf(p.ring); avoidBox.push([bb.x0 - .32, bb.x1 + .32, bb.z0 - .32, bb.z1 + .32]); }
  for (const b of SPEC.bridges) for (const p of b.polys) { const bb = boundsOf(p.ring); avoidBox.push([bb.x0 - .3, bb.x1 + .3, bb.z0 - .3, bb.z1 + .3]); }
  if (SPEC.stadium) avoid.push([SPEC.stadium.centre[0], SPEC.stadium.centre[1], Math.max(SPEC.stadium.a, SPEC.stadium.b) + .5]);
  if (SPEC.mound) avoid.push([SPEC.mound.centre[0], SPEC.mound.centre[1], SPEC.mound.a + .45]);
  if (SPEC.tower) avoid.push([SPEC.tower.centre[0], SPEC.tower.centre[1], .85]);
  // Flower patches, the nest and the ecology layer's edge trees keep clear (passed in by the scene).
  for (const [x, z, r] of reserved) avoid.push([x, z, r]);
  const inWater = (x, z) => waterSets.some(set => set.polys.some(p => pointInRing(x, z, p.ring)));

  const treeSpots = [];
  for (let i = 0; i < 400 && treeSpots.length < 26; i++) {
    const x = (seeded(i * 2 + 1) - .5) * (w - 1.2), z = (seeded(i * 2 + 2) - .5) * (d - 1.2);
    if (inWater(x, z) || waterSets.some(set => set.polys.some(p => p.ring.some(([px, pz]) => Math.hypot(px - x, pz - z) < .38)))) continue;
    if (avoid.some(([ax, az, r]) => Math.hypot(ax - x, az - z) < r) || avoidBox.some(([x0, x1, z0, z1]) => x > x0 && x < x1 && z > z0 && z < z1)) continue;
    if (treeSpots.some(t => Math.hypot(t.x - x, t.z - z) < .8)) continue;
    treeSpots.push({ x, z, s: .72 + seeded(i + 40) * .5, kind: seeded(i + 60) > .62 ? 'cone' : 'round', c: Math.floor(seeded(i + 80) * 4) });
  }
  const trees = [];
  const trunkGeo = new THREE.CylinderGeometry(.03, .045, .24, 5); trunkGeo.translate(0, .12, 0);
  const roundGeo = new THREE.IcosahedronGeometry(.27, 1); roundGeo.translate(0, .42, 0);
  const coneGeo = new THREE.ConeGeometry(.24, .6, 6); coneGeo.translate(0, .52, 0);
  const trunkMat = std(PAL.bark);
  const treeMats = [];
  treeSpots.forEach((t, i) => {
    const g = new THREE.Group(); g.position.set(t.x, GROUND, t.z); g.scale.setScalar(0.001); g.visible = false;
    const trunk = new THREE.Mesh(trunkGeo, trunkMat); trunk.castShadow = true; g.add(trunk);
    const crownMat = std(PAL.leaf[t.c]);
    treeMats.push({ mat: crownMat, base: new THREE.Color(PAL.leaf[t.c]) });
    const crown = new THREE.Mesh(t.kind === 'cone' ? coneGeo : roundGeo, crownMat); crown.castShadow = true; g.add(crown);   // (the crown was never attached: only the bare trunks showed, like short brown sticks)
    g.rotation.y = seeded(i + 120) * 6.28; g.traverse(o => { o.userData.decor = true; }); root.add(g); meshes.push(trunk, crown);
    trees.push({ group: g, x: t.x, z: t.z, s: t.s, delay: .35 + seeded(i + 150) * .7 });
  });

  // ── reveal timeline ──
  // The scan line (drawn by world-effects) sweeps north to south in SWEEP_SECONDS. Lawn and water appear right behind it; buildings,
  // bridges, the bowl, mound and tower rise as it reaches them, at least STAGGER seconds apart so they come up one by one. Trees pop last.
  const STAGGER = 0.14 * REVEAL_PACE;
  const order = items.slice().sort((a, b) => a.z - b.z || a.x - b.x);
  let previous = -Infinity;
  for (const item of order) { item.at = Math.max(((item.z - SWEEP_FROM) / (SWEEP_TO - SWEEP_FROM)) * SWEEP_SECONDS, previous + STAGGER); previous = item.at; }
  const lastBuilding = previous;
  trees.forEach(tree => { tree.at = Math.max(((tree.z - SWEEP_FROM) / (SWEEP_TO - SWEEP_FROM)) * SWEEP_SECONDS, 1.0 * REVEAL_PACE) + (0.35 + tree.delay * .4) * REVEAL_PACE; });
  const revealEnd = Math.max(lastBuilding + 0.9 * REVEAL_PACE, ...trees.map(t => t.at + 0.7 * REVEAL_PACE), SWEEP_SECONDS + 0.6 * REVEAL_PACE);
  let tau = revealEnd + 1, visibility = 1, time = 0, armed = false;
  const wallFlash = new Map(items.map(item => {
    const list = [];
    item.group.traverse(o => { for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) if (m.userData.flash && !list.includes(m)) list.push(m); });
    return [item, list];
  }));
  const itemScaleY = (item, age) => item.kind === 'tower' ? easeOutCubic(clamp01(age / (1.0 * REVEAL_PACE))) : easeOutBack(clamp01(age / (.75 * REVEAL_PACE)));
  const gateStart = SWEEP_SECONDS;

  const lawnSunny = new THREE.Color(0xe6ff9e);     // warm sunlit lime-gold
  const lawnOvercast = new THREE.Color(0x88a184);  // cool muted sage
  const lawnRainy = new THREE.Color(0x4e6e48);     // deep wet emerald-olive
  const lawnCold = new THREE.Color(0x7c8a7a);      // chilly desaturated winter olive
  const lawnNight = new THREE.Color(0x3f5459);     // twilight blue-green
  const lawnTarget = new THREE.Color(0xffffff);
  const waterDeepBase = new THREE.Color(PAL.waterDeep), waterLightBase = new THREE.Color(PAL.waterLight);
  const waterStormDeep = new THREE.Color(0x2f4e5c), waterStormLight = new THREE.Color(0x567782);
  const treeTint = new THREE.Color(0xffffff);

  function update(dt, rootWorld, snapshot = null) {
    time += dt;
    if (snapshot) {
    const lw = snapshot.liveWeather;
    const rain = lw ? clamp01(lw.rain_mm_h / 2.5) : clamp01(snapshot.weatherMix?.rain ?? 0);
    const cloud = lw ? clamp01(lw.cloud_cover) : clamp01(rain * 0.8);
    const uv = lw ? clamp01(lw.uv_index / 5.5) : clamp01(snapshot.weatherMix?.sun ?? 1);
    const temp = lw ? lw.temp_c : 18;
    const cold = clamp01((11 - temp) / 7);
    const night = lw ? clamp01((0.6 - lw.uv_index) / 0.6) : 0;

    lawnTarget.copy(lawnSunny)
      .lerp(lawnOvercast, cloud * 0.85)
      .lerp(lawnRainy, rain * 0.9)
      .lerp(lawnCold, cold * 0.55)
      .lerp(lawnNight, night * 0.7);

    const k = 1 - Math.exp(-Math.max(0.001, dt) * 2.2);
    lawnCap.color.lerp(lawnTarget, k);
    lawnCap.roughness = THREE.MathUtils.lerp(lawnCap.roughness, 0.92 - rain * 0.42, k);

    treeTint.copy(lawnTarget).lerp(new THREE.Color(0xffffff), 0.35);
    for (const entry of treeMats) {
      entry.mat.color.copy(entry.base).multiply(treeTint);
    }

    const stormMix = clamp01(rain * 0.8 + cloud * 0.3 + night * 0.5);
    waterUniforms.uDeep.value.lerp(waterDeepBase.clone().lerp(waterStormDeep, stormMix), k);
    waterUniforms.uLight.value.lerp(waterLightBase.clone().lerp(waterStormLight, stormMix), k);
  }
  
    if (!armed && tau < revealEnd + 1) tau += dt;
    const sweeping = tau < SWEEP_SECONDS + 0.4 * REVEAL_PACE;
    const sweep = sweeping ? SWEEP_FROM + clamp01(tau / SWEEP_SECONDS) * (SWEEP_TO - SWEEP_FROM) : SWEEP_TO + 4;
    waterUniforms.uTime.value = time; waterUniforms.uSweep.value = sweep; waterUniforms.uVis.value = visibility;
    sweepPlane.constant = sweep; worldPlane.copy(sweepPlane); if (rootWorld) worldPlane.applyMatrix4(rootWorld);
    for (const item of items) {
      const age = tau - item.at, g = item.group;
      g.visible = age > 0;
      if (!g.visible) continue;
      const s = Math.max(.001, itemScaleY(item, age));
      if (item.grow) { const xz = 0.7 + 0.3 * easeOutCubic(clamp01(age / (.8 * REVEAL_PACE))); g.scale.set(xz, s, xz); } else g.scale.y = s;
      const flash = Math.max(0, 1 - age / (1.0 * REVEAL_PACE)) * .55;
      for (const m of wallFlash.get(item)) m.emissiveIntensity = flash;
    }
    for (const tree of trees) {
      const age = tau - tree.at;
      tree.group.visible = age > 0;
      if (tree.group.visible) tree.group.scale.setScalar(Math.max(.001, easeOutBack(clamp01(age / (.6 * REVEAL_PACE)), 1.9)) * tree.s);
    }
  }
  return {
    root, meshes, trees, items, waterMat, materials: new Set(mats),
    /** Hide the model until playReveal(); used while AR is still searching. */
    arm() { armed = true; tau = -1; },
    get armed() { return armed; },
    playReveal() { armed = false; tau = 0; },
    skipReveal() { armed = false; tau = revealEnd + 1; update(0); },
    update,
    get revealTime() { return tau; },
    get duration() { return revealEnd; },
    /** 0 → 1 once the model is complete: opens the flowers, bees and weather. */
    get gate() { return clamp01((tau - gateStart) / (0.9 * REVEAL_PACE)); },
    get done() { return tau >= revealEnd; },
    setVisibility(alpha) { visibility = clamp01(alpha); },
    stats: { buildings: SPEC.blocks.length, bridges: SPEC.bridges.length, trees: treeSpots.length },
    dispose() {
      const geos = new Set(), ms = new Set(), tx = new Set();
      root.traverse(o => { if (o.geometry) geos.add(o.geometry); for (const m of Array.isArray(o.material) ? o.material : o.material ? [o.material] : []) { ms.add(m); if (m.map) tx.add(m.map); } });
      geos.forEach(g => g.dispose()); ms.forEach(m => m.dispose()); tx.forEach(t => t.dispose()); lawnTex?.dispose();
    },
  };
}
