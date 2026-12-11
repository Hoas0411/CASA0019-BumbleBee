import { BEE_MODEL_SITES } from './bee-records.js';
import * as THREE from 'three';
import { STLLoader } from 'three/addons/loaders/STLLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { STL_BASE64 } from './model-data.js';
import { createWorldEffects } from './world-effects.js';
import { PATCHES } from './habitat-config.js';
import { ECO_PATCHES } from './ecology-config.js';
import { createParkModel } from './park-model.js';
import { createHabitat, createBackgroundLife } from './habitats.js';
import { createEcologyOverlay } from './ecology-overlay.js';
import { makeBee } from './bee-model.js';
import { createBumblebeeNest } from './nest-model.js';
import { NEST } from './engine.js';

const PALETTE = { cream: 0xe6e1d4, ground: 0xd5e0d1, leaf: 0x7b9769, darkLeaf: 0x536b46, lavender: 0x9d87ba, coral: 0xe7a38d, ivory: 0xfff5d8, honey: 0xe8b640, ink: 0x272b25 };
const seeded = (n) => { const x = Math.sin(n * 127.1 + 311.7) * 43758.5453; return x - Math.floor(x); };

function standard(color, extra = {}) {
  return new THREE.MeshStandardMaterial({ color, roughness: 0.92, metalness: 0, ...extra });
}

function groundGlowTexture() {
  const canvas = document.createElement('canvas'); canvas.width = canvas.height = 128;
  const ctx = canvas.getContext('2d');
  const gradient = ctx.createRadialGradient(64, 64, 5, 64, 64, 62);
  gradient.addColorStop(0, 'rgba(57,66,45,.20)');
  gradient.addColorStop(0.4, 'rgba(57,66,45,.11)');
  gradient.addColorStop(1, 'rgba(57,66,45,0)');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, 128, 128);
  return new THREE.CanvasTexture(canvas);
}

function animateBee(visual,snapshot,t,wind,index=0) {
  const b=snapshot.bee||{...NEST,heading:0,phase:'resting',pollen:0};
  const action=b.action||snapshot.character?.action||b.phase;
  const shelter=snapshot.character?.shelterFactor||0,warmup=snapshot.character?.warmup||0;
  const resting=b.phase==='resting',spread=resting&&index? .25:0,a=index*2.1;
  // Small contact offset so the rounded toy's belly sits on the doorstep; it fades out during ascent.
  const nearNest=Math.hypot(b.x-NEST.x,b.z-NEST.z)<.5;
  const contact=nearNest&&b.phase!=='foraging'?.17*(1-THREE.MathUtils.smoothstep(b.y,NEST.y,NEST.y+.5)):0;
  visual.root.position.set(b.x+Math.cos(a)*spread,b.y+contact-.12*shelter+Math.sin(t*95)*.007*warmup,b.z+Math.sin(a)*spread);
  visual.root.rotation.y=(b.heading||0)+(action==='correcting'?Math.sin(t*3.5)*.13*wind:0);
  visual.root.rotation.z=action==='correcting'?Math.sin(t*6)*.16*wind:Math.sin(t*2.8)*.018;
  visual.root.rotation.x=action==='collecting'?.16+Math.sin(t*4)*.035:action==='delivering'?.05+Math.sin(t*6)*.025:action==='sheltering'?.10:action==='warming'?Math.sin(t*83)*.014:Math.sin(t*3.2)*.025;
  const flying=!['resting','foraging'].includes(b.phase);
  for(const {hinge,side}of visual.wings){hinge.rotation.z=side*(.12+(flying?Math.sin(t*72)*.52:action==='warming'?.025*Math.sin(t*23):.04*Math.sin(t*8)));hinge.rotation.y=side*shelter*.7;}
  for(const basket of visual.baskets){basket.scale.set(.068,.095,.07).multiplyScalar(.07+Math.min(1,b.pollen||0)*.93);basket.visible=(b.pollen||0)>.01;}
  return{b,action};
}

export function createParkScene({ container, onSelectPatch = () => {}, onSelectBee = () => {} }) {
  const scene = new THREE.Scene();
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setClearColor(0xeff2e9, 0); renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.03;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; renderer.localClippingEnabled = true;
  Object.assign(renderer.domElement.style, { display: 'block', width: '100%', height: '100%', touchAction: 'none', position: 'relative', zIndex: '1' });
  renderer.domElement.setAttribute('aria-label', 'Interactive ecological maquette. Drag to orbit, pinch to zoom, and select a bee or flower patch.');
  container.appendChild(renderer.domElement);
  const camera = new THREE.PerspectiveCamera(38, 1, .05, 150);
  const controls = new OrbitControls(camera, renderer.domElement); controls.enableDamping = true; controls.dampingFactor = .075;
  controls.enablePan = false; controls.minDistance = 10; controls.maxDistance = 70; controls.maxPolarAngle = Math.PI * .47; controls.minPolarAngle = .06;
  controls.target.set(0, .6, 0); camera.position.set(17, 18, -21); controls.update();
  const root = new THREE.Group(); root.name = 'park-anchor'; scene.add(root);
  const hemi = new THREE.HemisphereLight(0xfffff1, 0x8a9d80, 1.65);
  scene.add(hemi);

  const key = new THREE.DirectionalLight(0xfff3dc, 2.5); key.position.set(-9, 17, -8); key.castShadow = true;
  key.shadow.mapSize.set(1024, 1024); key.shadow.camera.left = key.shadow.camera.bottom = -13; key.shadow.camera.right = key.shadow.camera.top = 13; key.shadow.camera.near = .5; key.shadow.camera.far = 55; key.shadow.normalBias = .025; key.shadow.bias = -.00015; key.shadow.radius = 3; root.add(key);root.add(key.target);key.target.position.set(0,.5,0);
  const fill = new THREE.DirectionalLight(0xd6e5f3, .55); fill.position.set(10, 6, 8); root.add(fill);root.add(fill.target);
  const source = atob(STL_BASE64); const array = Uint8Array.from(source, c => c.charCodeAt(0));
  const geometry = new STLLoader().parse(array.buffer);
  const position = geometry.getAttribute('position');
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    position.setXYZ(i, (x - 73.369568) / 10, z / 10, -(y - 76.08696) / 10);
  }
  position.needsUpdate = true; geometry.computeVertexNormals(); geometry.computeBoundingBox(); geometry.computeBoundingSphere();
  const physicalMat = standard(PALETTE.cream, { flatShading: true });
  const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: true });
  const model = new THREE.Mesh(geometry, physicalMat); model.name = 'original-user-STL'; model.castShadow = true; model.receiveShadow = true; root.add(model);
  const receiverMat=new THREE.ShadowMaterial({color:0x34402f,opacity:.28,depthWrite:false,polygonOffset:true,polygonOffsetFactor:-1,polygonOffsetUnits:-1});
  const receiver=new THREE.Mesh(geometry,receiverMat);receiver.name='real-model-shadow-receiver';receiver.receiveShadow=true;receiver.visible=false;receiver.renderOrder=1;root.add(receiver);
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(200, 200), standard(PALETTE.ground)); ground.rotation.x = -Math.PI / 2; ground.position.y = -.06; ground.receiveShadow = true; scene.add(ground);
  const shadow = new THREE.Mesh(new THREE.PlaneGeometry(22, 22), new THREE.MeshBasicMaterial({ map: groundGlowTexture(), transparent: true, depthWrite: false })); shadow.rotation.x = -Math.PI / 2; shadow.position.y = -.045; scene.add(shadow);
  // Bumble's eye view: a sky dome around the camera, plus a ground plane that follows the park in AR (where the normal ground is hidden).
  const sky = (() => {
    const geo = new THREE.SphereGeometry(1, 28, 18), position = geo.attributes.position, colors = [];
    const zenith = new THREE.Color(0x73a9d8), upper = new THREE.Color(0xa9d0ea), horizon = new THREE.Color(0xeaf0e0), below = new THREE.Color(0xd5e0d1), c = new THREE.Color();
    for (let i = 0; i < position.count; i++) {
      const y = position.getY(i);
      if (y >= 0) c.copy(horizon).lerp(upper, Math.min(1, y / .35)).lerp(zenith, Math.max(0, (y - .35) / .65)); else c.copy(horizon).lerp(below, Math.min(1, -y / .12));
      colors.push(c.r, c.g, c.b);
    }
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    const mesh = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false, toneMapped: false }));
    mesh.renderOrder = -1000; mesh.frustumCulled = false; mesh.visible = false; scene.add(mesh); return mesh;
  })();
  const eyeGround = new THREE.Mesh(new THREE.PlaneGeometry(400, 400), standard(PALETTE.ground)); eyeGround.rotation.x = -Math.PI / 2; eyeGround.receiveShadow = true;
  const eyeGroundHolder = new THREE.Group(); eyeGroundHolder.matrixAutoUpdate = false; eyeGroundHolder.visible = false; eyeGround.position.y = -.06; eyeGroundHolder.add(eyeGround); scene.add(eyeGroundHolder);
  // Recorded bee areas (Biodiversity Action Plan), hidden until asked for. Three marker kinds, none a GPS point:
  //   pin   - disc, ring and small pin on a feature that is on the print
  //   strip - band along the southern edge (direction only)
  //   arrow - flat arrow near the northern edge, pointing beyond the print
  const recordSites = new Map(), recordGroup = new THREE.Group(); recordGroup.name = 'bee-record-areas'; recordGroup.visible = false; root.add(recordGroup);
  const recordMat = opacity => new THREE.MeshBasicMaterial({ color: 0xefbb47, transparent: true, opacity, depthWrite: false, side: THREE.DoubleSide });
  const flat = (geometry, opacity, rotX = -Math.PI / 2) => { const m = new THREE.Mesh(geometry, recordMat(opacity)); m.rotation.x = rotX; m.renderOrder = 3; return m; };
  for (const site of BEE_MODEL_SITES) {
    const g = new THREE.Group(); g.name = `record-${site.id}`; g.position.set(site.x, .6, site.z);
    let disc, ring;
    if (site.kind === 'strip') {
      disc = flat(new THREE.PlaneGeometry(site.length, site.width), .26);
      ring = new THREE.Group();
      for (const side of [-1, 1]) { const edge = flat(new THREE.PlaneGeometry(site.length, .14), .9); edge.position.z = side * site.width / 2; ring.add(edge); }
      for (const side of [-1, 1]) { const cap = flat(new THREE.PlaneGeometry(.14, site.width), .9); cap.position.x = side * site.length / 2; ring.add(cap); }
    } else if (site.kind === 'arrow') {
      const tri = (sx, sy) => { const sh = new THREE.Shape(); sh.moveTo(-site.width / 2 * sx, -site.length / 2 * sy); sh.lineTo(site.width / 2 * sx, -site.length / 2 * sy); sh.lineTo(0, site.length / 2 * sy); sh.closePath(); return sh; };
      disc = flat(new THREE.ShapeGeometry(tri(.8, .8)), .3, Math.PI / 2);          // rotated so the point faces +z (north)
      const outer = tri(1, 1); outer.holes.push(new THREE.Path(tri(.78, .78).getPoints().reverse()));
      ring = flat(new THREE.ShapeGeometry(outer), .9, Math.PI / 2);
    } else {
      disc = flat(new THREE.CircleGeometry(site.radius * .8, 40), .26); ring = flat(new THREE.RingGeometry(site.radius * .8, site.radius, 56), .9);
    }
    disc.position.y = .36; ring.position.y = .37;   // above the grass blades
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(.03, .03, 1.5, 8), new THREE.MeshBasicMaterial({ color: 0xb98a24 })); stem.position.y = .75;
    const head = new THREE.Mesh(new THREE.SphereGeometry(.17, 16, 12), new THREE.MeshBasicMaterial({ color: 0xefbb47 })); head.position.y = 1.55;
    const anchor = new THREE.Object3D(); anchor.position.y = 1.85;
    g.add(disc, ring, stem, head, anchor); recordGroup.add(g); recordSites.set(site.id, { group: g, anchor, ring, head });
  }
  const effects = createWorldEffects({root,geometry});effects.playIntro();
  const ecology=createEcologyOverlay({root,geometry,surface:effects.surface});
  // Redesigned maquette built from the STL's footprints and levels. It replaces the cream print in the preview and in scan AR; the printed
  // model stays the occluder for marker/alignment modes.
  const parkModel=createParkModel({avoid:[...PATCHES.map(p=>[p.x,p.z,1.3]),...ECO_PATCHES.map(p=>[p.x,p.z,.95]),[NEST.x,NEST.z,1.2],...ecology.treeSites.map(t=>[t.x,t.z,.8])]});
  root.add(parkModel.root);parkModel.playReveal();
  const parkModelMaterials=parkModel.materials;
  const patchObjects = new Map();
  PATCHES.forEach((p, i) => { const habitat=createHabitat(p,i,effects.surface);root.add(habitat.root);patchObjects.set(p.id,habitat); });
  const backgroundLife=createBackgroundLife(PATCHES);root.add(backgroundLife.root);
  const bee = makeBee(); bee.root.scale.setScalar(1.15); root.add(bee.root);
  const companions=Array.from({length:7},(_,i)=>{const visual=makeBee({secondary:true});visual.root.name=`companion-bumblebee-${i+1}`;visual.root.scale.setScalar(.78+(i%3)*.045);visual.root.visible=false;visual.hit.userData.beeId=`companion-${i}`;root.add(visual.root);const data=new Float32Array(30*3),geometry=new THREE.BufferGeometry();geometry.setAttribute('position',new THREE.BufferAttribute(data,3));geometry.setDrawRange(0,0);const trail=new THREE.Line(geometry,new THREE.LineBasicMaterial({color:0xd8c18b,transparent:true,opacity:.17,depthWrite:false}));trail.frustumCulled=false;root.add(trail);return{...visual,id:`companion-${i}`,trail,trailArray:data};});  const beeShadow = new THREE.Mesh(new THREE.CircleGeometry(.33, 24), new THREE.MeshBasicMaterial({ color: 0x77765e, transparent: true, opacity: .15, depthWrite: false })); beeShadow.rotation.x = -Math.PI / 2; root.add(beeShadow);
  const nestVisual=createBumblebeeNest({x:NEST.x,y:effects.surface(NEST.x,NEST.z).y+.008,z:NEST.z+.04});
  const nest=nestVisual.root;root.add(nest);
  const trailGeo = new THREE.BufferGeometry(); const trailArray = new Float32Array(180 * 3); trailGeo.setAttribute('position', new THREE.BufferAttribute(trailArray, 3)); trailGeo.setDrawRange(0, 0);
  const trail = new THREE.Line(trailGeo, new THREE.LineDashedMaterial({ color: 0xcaa746, dashSize: .10, gapSize: .075, transparent: true, opacity: .65, depthWrite: false })); root.add(trail);
  const pollenGeo = new THREE.BufferGeometry(); const pollenArray = new Float32Array(16 * 3); pollenGeo.setAttribute('position', new THREE.BufferAttribute(pollenArray, 3));
  const pollen = new THREE.Points(pollenGeo, new THREE.PointsMaterial({ color: 0xe8b746, size: .055, transparent: true, opacity: .75, depthWrite: false })); root.add(pollen);
  const comparison=new THREE.Line(new THREE.BufferGeometry(),new THREE.LineDashedMaterial({color:0xa29bbc,transparent:true,opacity:.52,dashSize:.12,gapSize:.085,depthWrite:false}));comparison.visible=false;root.add(comparison);
  let lightDirection=-132,lightStrength=1,trackingVisibility=1,shadowScale=1;
  let cameraLightTarget={brightness:1,warmth:0},cameraBrightness=1,cameraWarmth=0;
  const neutralKey=new THREE.Color(0xfff3dc),neutralFill=new THREE.Color(0xd6e5f3);
  const viewport=new THREE.Vector4(),anchorWorld=new THREE.Vector3(),anchorProjected=new THREE.Vector3(),cameraWorld=new THREE.Vector3(),occlusionDirection=new THREE.Vector3();
  const occlusionRay=new THREE.Raycaster();
  const fadingModes=new Map();
  const hiddenByFade=new Set();
  function restoreTrackingMaterials(){for(const m of hiddenByFade)m.visible=true;hiddenByFade.clear();for(const[m,original]of fadingModes){if(m.transparent!==original.transparent){m.transparent=original.transparent;m.needsUpdate=true;}m.depthWrite=original.depthWrite;}fadingModes.clear();}
  const audioPosition=new THREE.Vector3(),audioProjected=new THREE.Vector3();
  let modelStyle = 'virtual';
  let arMode = false, vision = false, heatmap = false, currentView = 'overview', lastSnapshot = null;
  // Bumble's eye view: camera at the bee's head, looking where it flies (smoothed), leaning into turns; drag to look around.
  let beeEye = false, savedProjection = null, eyeHeading = null, eyeClimb = 0, eyeRoll = 0, eyeYaw = 0, eyeLookPitch = 0, eyePrev = null, eyeDrag = null;
  const eyeAt = new THREE.Vector3(), eyeTarget = new THREE.Vector3(), eyeUp = new THREE.Vector3(), eyeForward = new THREE.Vector3(), eyeQuaternion = new THREE.Quaternion();
  const eyeLocal = new THREE.Matrix4(), eyeWorld = new THREE.Matrix4(), eyeScale = new THREE.Vector3();
  const EYE_FOV = 74, EYE_LOOK_BACK = 1.6;                          // degrees (vertical); how fast a drag-to-look turns back to the flight direction (per second)
  let resizeObserver, cameraGoal = null, targetGoal = null;
  const raycaster = new THREE.Raycaster(), pointer = new THREE.Vector2();
  const boardRay = new THREE.Raycaster(), boardPixel = new THREE.Vector2();
  function isBoardGroundPixel({x,y,width,height}) {
    if (![x,y,width,height].every(Number.isFinite)||width<=0||height<=0) return false;
    boardPixel.set(x/width*2-1,1-y/height*2);
    root.updateMatrixWorld(true);camera.updateMatrixWorld(true);
    boardRay.setFromCamera(boardPixel,camera);
    const hit=boardRay.intersectObject(model,false)[0];
    if(!hit||hit.face.normal.y<.95)return false;
    const local=model.worldToLocal(hit.point.clone());
    return Math.abs(local.y-.6)<.025;
  }
  let down = {x:0,y:0};
  function pointerDown(e) { if (e.isPrimary === false) return; down = { x:e.clientX, y:e.clientY }; cameraGoal = null; targetGoal = null; }
  function viewportRect() {
    if(arMode)return renderer.getViewport(viewport);
    return viewport.set(0,0,container.clientWidth,container.clientHeight);
  }
  function occluded(worldPoint, margin=.07) {
    camera.getWorldPosition(cameraWorld);occlusionDirection.copy(worldPoint).sub(cameraWorld);
    const distance=occlusionDirection.length();if(distance<.001)return false;
    occlusionDirection.divideScalar(distance);occlusionRay.set(cameraWorld,occlusionDirection);
    occlusionRay.near=0;occlusionRay.far=Math.max(0,distance-margin*root.getWorldScale(audioPosition).x);
    return occlusionRay.intersectObject(model,false).length>0;
  }
  function pointerUp(e) {
    if (e.isPrimary === false || !root.visible || (arMode && trackingVisibility<.8) || Math.hypot(e.clientX-down.x,e.clientY-down.y)>7) return;
    const r=renderer.domElement.getBoundingClientRect(),v=viewportRect();
    const x=e.clientX-r.left,y=r.height-(e.clientY-r.top);
    if(x<v.x||x>v.x+v.z||y<v.y||y>v.y+v.w)return;
    pointer.set((x-v.x)/v.z*2-1,(y-v.y)/v.w*2-1);
    root.updateMatrixWorld(true);camera.updateMatrixWorld(true);raycaster.setFromCamera(pointer,camera);
    const hits=raycaster.intersectObjects([bee.hit,...companions.filter(c=>c.root.visible).map(c=>c.hit),...[...patchObjects.values(),...ecology.patches.values()].map(p=>p.hit)]);
    // An invisible selection cylinder must not reach through printed buildings.
    const physicalHits=raycaster.intersectObject(model,false);
    const physicalDistance=physicalHits[0]?.distance??Infinity;
    const hit=hits.find(h=>h.distance<=physicalDistance+.035*root.getWorldScale(audioPosition).x);
    if(hit){const data=hit.object.userData;if(data.bee)onSelectBee(data.beeId||'bee');else if(data.patchId)onSelectPatch(data.patchId);}
  }
  renderer.domElement.addEventListener('pointerdown',pointerDown); renderer.domElement.addEventListener('pointerup',pointerUp);
  function fittedView(view = 'overview') {
    const target = new THREE.Vector3(0, view === 'top' ? .35 : 1.65, 0);
    const direction = view === 'top' ? new THREE.Vector3(.001, 1, -.001).normalize() : new THREE.Vector3(17, 21, -21).normalize();
    const right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), direction).normalize();
    const up = new THREE.Vector3().crossVectors(direction, right).normalize();
    const vertical = Math.tan(THREE.MathUtils.degToRad(camera.fov * .5));
    const horizontal = vertical * camera.aspect;
    let distance = 0;
    // Frame the print together with the weather envelope; tall cloud banks need room above the model, also on portrait phones.
    const framing=[];
    for(const x of [-7.34,7.34])for(const y of [0,2.8])for(const z of [-7.61,7.61])framing.push({x,y,z});
    framing.push(...(effects.framingPoints||[]));
    for(const point of framing){
      const relative=new THREE.Vector3(point.x,point.y,point.z).sub(target);
      const required=Math.max(Math.abs(relative.dot(right))/horizontal,Math.abs(relative.dot(up))/vertical);
      distance=Math.max(distance,relative.dot(direction)+required*1.12);
    }
    return { position: direction.multiplyScalar(distance).add(target), target };
  }
  // resolution: device pixel density, lowered only when frames are slow
  let quality = 1, sharpness = 'auto', pixelRatio = renderer.getPixelRatio();
  const deviceRatio = () => window.devicePixelRatio || 1;
  const ratioFor = mode => mode === 'max' ? Math.min(deviceRatio(), 3) : mode === 'balanced' ? Math.min(deviceRatio(), 2) : mode === 'fast' ? Math.min(deviceRatio(), 1.25) : Math.min(deviceRatio(), 3);
  function applyDensity() {
    const low = quality === 0, size = low ? 512 : (pixelRatio >= 2 ? 2048 : 1024);
    if (key.shadow.mapSize.x !== size) { key.shadow.mapSize.set(size, size); key.shadow.map?.dispose(); key.shadow.map = null; }
    ecology.setQuality(low ? 0 : 1); effects.setQuality?.(low ? 0 : 1);
  }
  function applyPixelRatio(ratio) {
    const next = Math.max(1, Math.round(ratio * 100) / 100), changed = Math.abs(next - renderer.getPixelRatio()) > 0.005;
    pixelRatio = next;
    if (changed) renderer.setPixelRatio(next);
    applyDensity();
    if (changed) resize();
  }
  // Frame-time governor (auto mode only): step down when frames take > 40 ms, back up after sustained headroom.
  const governor = (() => {
    let last = 0, windowStart = 0, frames = 0, fast = 0, holdUntil = 0;
    const ladder = [3, 2.5, 2, 1.75, 1.5, 1.25, 1];
    return {
      reset() { last = 0; windowStart = 0; frames = 0; fast = 0; holdUntil = performance.now() + 1500; },
      tick(now) {
        if (sharpness !== 'auto') return;
        if (document.hidden) { last = 0; windowStart = 0; return; }
        if (!windowStart || now - last > 2500) { windowStart = now; frames = 0; last = now; return; }   // tab switch / long pause: start over
        last = now; frames++;
        if (now - windowStart < 1000) return;
        const interval = (now - windowStart) / frames; windowStart = now; frames = 0;
        const cap = ratioFor('auto'), steps = ladder.filter(r => r <= cap + 0.001);
        if (!steps.length || steps[0] < cap - 0.001) steps.unshift(cap);
        let index = steps.findIndex(r => r <= pixelRatio + 0.001); if (index < 0) index = steps.length - 1;
        // Hand tracking shares the main thread, so ~30 fps is normal in AR. Dropping to 2x costs nothing visible and happens at 40 ms
        // frames; below 2x (visibly softer) only when frames are really slow (< 15 fps).
        const nextRatio = steps[index + 1], limit = nextRatio !== undefined && nextRatio >= 2 ? 40 : 66;
        if (interval > limit && now > holdUntil) {
          fast = 0;
          if (index < steps.length - 1) { applyPixelRatio(steps[index + 1]); holdUntil = now + 2500; }
          else if (quality === 1) { autoLow = true; quality = 0; applyDensity(); holdUntil = now + 2500; }
        } else if (interval < 24) {
          if (++fast >= 5 && now > holdUntil && index > 0) { fast = 0; applyPixelRatio(steps[index - 1]); holdUntil = now + 8000; }
          else if (fast >= 5 && now > holdUntil && autoLow) { fast = 0; autoLow = false; quality = 1; applyDensity(); holdUntil = now + 8000; }
        } else fast = 0;
      },
    };
  })();
  let autoLow = false;
  function resize() {
    const width=Math.max(1,container.clientWidth),height=Math.max(1,container.clientHeight);
    renderer.setSize(width,height,false);
    if(!arMode){
      camera.aspect=width/height;camera.updateProjectionMatrix();
      if(currentView!=='bee'&&currentView!=='patch'){
        const fitted=fittedView(currentView);camera.position.copy(fitted.position);controls.target.copy(fitted.target);
        cameraGoal=targetGoal=null;controls.update();
      }
    }
  }
  if(typeof ResizeObserver !== 'undefined'){resizeObserver=new ResizeObserver(resize);resizeObserver.observe(container);} else window.addEventListener('resize',resize);
  resize();
  function setVision(enabled) {
    vision=!!enabled;for(const patch of patchObjects.values())patch.setVision(vision);ecology.setVision(vision);
  }
  function selectPatch(id) {for(const patch of patchObjects.values())patch.setSelected(patch.id===id);ecology.selectPatch(id);}
  function focusPatch(id) {
    const patch=patchObjects.get(id)||ecology.patches.get(id);if(!patch||arMode)return;
    if(beeEye)setBeeEye(false);
    currentView='patch';controls.minDistance=2.2;
    const {x,z,baseY}=patch.config;targetGoal=new THREE.Vector3(x,baseY+.42,z);
    cameraGoal=new THREE.Vector3(x+3.8,baseY+4.1,z-4.5);selectPatch(id);
  }
  function getScreenAnchor(kind,id) {
    if(!root.visible||(arMode&&trackingVisibility<.8))return {x:0,y:0,visible:false};
    const key=kind==='patch'?id:kind;
    root.updateMatrixWorld(true);camera.updateMatrixWorld(true);
    if(key==='bee'){if(!bee.root.visible)return{x:0,y:0,visible:false};bee.root.getWorldPosition(anchorWorld);anchorWorld.y+=.67*root.getWorldScale(audioPosition).x;}
    else if(companions.some(c=>c.id===key)){const companion=companions.find(c=>c.id===key);if(!companion.root.visible)return{x:0,y:0,visible:false};companion.root.getWorldPosition(anchorWorld);anchorWorld.y+=.3*root.getWorldScale(audioPosition).x;}
    else if(key==='nest'){nestVisual.anchor.getWorldPosition(anchorWorld);}
    else if(key.startsWith('rec:')){const site=recordSites.get(key.slice(4));if(!site||!recordGroup.visible)return{x:0,y:0,visible:false};site.anchor.getWorldPosition(anchorWorld);}
    else {const patch=patchObjects.get(key)||ecology.patches.get(key);if(!patch)return{x:0,y:0,visible:false};patch.anchor.getWorldPosition(anchorWorld);}
    anchorProjected.copy(anchorWorld).project(camera);const v=viewportRect();
    const x=v.x+(anchorProjected.x*.5+.5)*v.z,y=container.clientHeight-(v.y+(anchorProjected.y*.5+.5)*v.w);
    const visible=anchorProjected.z>=-1&&anchorProjected.z<=1&&anchorProjected.x>=-1&&anchorProjected.x<=1&&anchorProjected.y>=-1&&anchorProjected.y<=1&&!occluded(anchorWorld);
    return{x,y,visible};
  }
  /**
   * 'bee' = Bumble's eye view (also in AR, where it replaces the camera picture until left); 'ar' = leave it and show the camera picture
   * again.
   */
  function setView(view) {
    if(view==='bee'){currentView='bee';setBeeEye(true);return;}
    if(beeEye)setBeeEye(false);
    if(view==='ar')return;
    currentView=view;
    controls.minDistance=10;
    if(arMode)return;
    const fitted=fittedView(view);cameraGoal=fitted.position;targetGoal=fitted.target;
  }
  function setBeeEye(on) {
    on=!!on;if(on===beeEye)return;beeEye=on;
    if(on){
      if(arMode)savedProjection=camera.projectionMatrix.clone();
      cameraGoal=targetGoal=null;controls.enabled=false;eyeHeading=null;eyePrev=null;eyeClimb=eyeRoll=eyeYaw=eyeLookPitch=0;eyeDrag=null;
      trackingVisibility=1;effects.setVisibility(1);ecology.setVisibility(1);
      sky.visible=true;eyeGroundHolder.visible=arMode;beeShadow.visible=false;
      renderer.setClearColor(0xeaf0e0,1);
    } else {
      sky.visible=false;eyeGroundHolder.visible=false;bee.root.visible=true;beeShadow.visible=!arMode;trail.visible=false;
      camera.fov=38;camera.near=.05;camera.far=150;camera.scale.set(1,1,1);
      if(arMode&&savedProjection){camera.projectionMatrix.copy(savedProjection);camera.projectionMatrixInverse.copy(savedProjection).invert();camera.position.set(0,0,0);camera.quaternion.identity();camera.updateMatrixWorld(true);}
      else{camera.updateProjectionMatrix();controls.enabled=true;resize();}
      renderer.setClearColor(0xeff2e9,0);savedProjection=null;
    }
  }
  /** Puts the camera at the bee's head (park coordinates) and carries it through the park's own transform, so it also works in AR. */
  function updateBeeEye(b,dt) {
    root.updateMatrixWorld(true);
    const heading=b.heading||0;
    if(eyeHeading===null)eyeHeading=heading;
    const diff=((heading-eyeHeading+Math.PI)%(Math.PI*2)+Math.PI*2)%(Math.PI*2)-Math.PI;
    eyeHeading+=diff*(1-Math.exp(-dt*5));
    if(eyePrev&&dt>0){
      const vy=(b.y-eyePrev.y)/dt,vh=Math.hypot(b.x-eyePrev.x,b.z-eyePrev.z)/dt;
      eyeClimb+=(THREE.MathUtils.clamp(Math.atan2(vy,Math.max(.5,vh)),-.7,.7)-eyeClimb)*(1-Math.exp(-dt*3));
      eyeRoll+=(THREE.MathUtils.clamp(-diff/dt*.1,-.32,.32)-eyeRoll)*(1-Math.exp(-dt*4));
    }
    eyePrev={x:b.x,y:b.y,z:b.z};
    if(!eyeDrag){const k=Math.exp(-dt*EYE_LOOK_BACK);eyeYaw*=k;eyeLookPitch*=k;}
    const yaw=eyeHeading+eyeYaw,pitch=THREE.MathUtils.clamp(eyeClimb*.6-.1+eyeLookPitch,-1.25,1.1);
    eyeForward.set(Math.sin(yaw)*Math.cos(pitch),Math.sin(pitch),Math.cos(yaw)*Math.cos(pitch));
    eyeAt.set(b.x+Math.sin(eyeHeading)*.2,b.y+.14,b.z+Math.cos(eyeHeading)*.2);
    eyeTarget.copy(eyeAt).add(eyeForward);
    eyeUp.set(0,1,0).applyAxisAngle(eyeForward,eyeRoll);
    eyeLocal.lookAt(eyeAt,eyeTarget,eyeUp).setPosition(eyeAt);
    eyeWorld.multiplyMatrices(root.matrixWorld,eyeLocal);
    eyeWorld.decompose(camera.position,eyeQuaternion,eyeScale);camera.quaternion.copy(eyeQuaternion);camera.scale.set(1,1,1);
    const unit=root.matrixWorld.getMaxScaleOnAxis()||1,width=Math.max(1,container.clientWidth),height=Math.max(1,container.clientHeight);
    if(arMode)renderer.setViewport(0,0,width,height);               // the eye view fills the screen instead of the letterboxed camera picture
    camera.fov=EYE_FOV;camera.aspect=width/height;camera.near=.04*unit;camera.far=260*unit;camera.updateProjectionMatrix();camera.updateMatrixWorld(true);
    sky.position.copy(camera.position);sky.scale.setScalar(camera.far*.9);
    if(arMode){eyeGroundHolder.matrix.copy(root.matrixWorld);eyeGroundHolder.matrixWorldNeedsUpdate=true;}
  }
  function eyeDown(e){if(!beeEye||e.isPrimary===false)return;eyeDrag={x:e.clientX,y:e.clientY};}
  function eyeMove(e){if(!beeEye||!eyeDrag||e.isPrimary===false)return;const dx=e.clientX-eyeDrag.x,dy=e.clientY-eyeDrag.y;eyeDrag.x=e.clientX;eyeDrag.y=e.clientY;eyeYaw=THREE.MathUtils.clamp(eyeYaw+dx*.006,-2.7,2.7);eyeLookPitch=THREE.MathUtils.clamp(eyeLookPitch+dy*.005,-.9,.9);}
  function eyeUp2(){eyeDrag=null;}
  renderer.domElement.addEventListener('pointerdown',eyeDown);renderer.domElement.addEventListener('pointermove',eyeMove);renderer.domElement.addEventListener('pointerup',eyeUp2);renderer.domElement.addEventListener('pointercancel',eyeUp2);
  function applyModelStyle() {
    const virtual=modelStyle==='virtual';
    parkModel.root.visible=virtual;
    model.visible=!virtual;
    model.material=arMode?depthMat:physicalMat;model.renderOrder=arMode?-100:0;model.castShadow=!arMode;
    receiver.visible=arMode&&!virtual;
  }
  function setModelStyle(style) {modelStyle=style==='printed'?'printed':'virtual';applyModelStyle();}
  
  function setARMode(enabled) {
    if(beeEye)setBeeEye(false);
    arMode=!!enabled;if(!arMode){trackingVisibility=1;effects.setVisibility(1);ecology.setVisibility(1);restoreTrackingMaterials();} controls.enabled=!arMode; shadow.visible=beeShadow.visible=!arMode;
    modelStyle=arMode?'printed':'virtual';applyModelStyle();
    renderer.shadowMap.enabled=true;
    scene.background=null; renderer.setClearColor(0xeff2e9,0); cameraGoal=targetGoal=null;
    if(!arMode){root.matrixAutoUpdate=true;root.position.set(0,0,0);root.quaternion.identity();root.scale.set(1,1,1);root.updateMatrix();camera.matrixAutoUpdate=true;camera.position.set(17,18,-21);camera.quaternion.identity();camera.scale.set(1,1,1);camera.fov=38;camera.near=.05;camera.far=150;controls.target.set(0,.6,0);controls.update();resize();}
  }

  applyModelStyle();
  function update(snapshot, delta = .016) {
    if(!snapshot)return;
    lastSnapshot=snapshot;
    if(beeEye)root.visible=true;                                   // the eye view does not depend on the card being in sight
    const t=Number(snapshot.time)||0, dt=Math.min(.1,Math.max(0,delta));
    if(recordGroup.visible)for(const r of recordSites.values()){r.ring.scale.setScalar(1+Math.sin(t*2.2)*.025);r.head.position.y=1.55+Math.sin(t*2.6)*.05;}
    // The reveal advances on the same clock as the scan line, then opens the living layer.
    root.updateMatrixWorld(true);
    parkModel.setVisibility(trackingVisibility);parkModel.update(snapshot.paused?0:dt,root.matrixWorld, snapshot);
    const virtual=modelStyle==='virtual',gate=virtual?parkModel.gate:1;
    effects.setVisibility(trackingVisibility);effects.update(snapshot,dt);ecology.setVisibility(trackingVisibility*gate);
    const anchorScale=root.getWorldScale(new THREE.Vector3()).x;
    if(Math.abs(anchorScale-shadowScale)>.001){shadowScale=anchorScale;const c=key.shadow.camera;c.left=c.bottom=-13*anchorScale;c.right=c.top=13*anchorScale;c.near=.1*anchorScale;c.far=55*anchorScale;c.updateProjectionMatrix();key.shadow.normalBias=.025*anchorScale;}
    const weatherAmount=Number.isFinite(snapshot.weatherAmount)?snapshot.weatherAmount:1;
    const windAmount=snapshot.weatherMix?.wind ?? (snapshot.weather==='windy'?weatherAmount:0);
    const rainAmount=snapshot.weatherMix?.rain ?? (snapshot.weather==='rainy'?weatherAmount:0);
    for(const data of snapshot.patches||PATCHES) {
      const p=patchObjects.get(data.id);if(!p)continue;p.update(data,snapshot,dt,heatmap);
    }
    backgroundLife.update(snapshot);
    const activeBees = Number.isFinite(snapshot.activeBeeCount) ? snapshot.activeBeeCount : 8;
    const mainBeeActive = activeBees > 0;
    const {b,action}=animateBee(bee,snapshot,t,windAmount);
    bee.root.visible = mainBeeActive && !beeEye;
    for(let i=0;i<companions.length;i++){
      const visual=companions[i],state=snapshot.companions?.[i];
      const allowed = i < activeBees - 1;
      const action=state?.character?.action||state?.bee?.action;
      visual.root.visible=allowed && !!state && (state.bee?.phase!=='resting'||action==='warming'||action==='delivering');
      visual.trail.visible=allowed && !!state;
      if(!allowed || !state)continue;
      animateBee(visual,state,t+i*.29,windAmount,i+1);
      const points=(state.trail||[]).slice(-30);let count=0;
      for(const point of points){if(Number.isFinite(point.x)&&Number.isFinite(point.y)&&Number.isFinite(point.z)){visual.trailArray[count*3]=point.x;visual.trailArray[count*3+1]=point.y;visual.trailArray[count*3+2]=point.z;count++;}}
      visual.trail.geometry.attributes.position.needsUpdate=true;visual.trail.geometry.setDrawRange(0,count);visual.trail.visible=count>1&&!['resting','foraging'].includes(state.bee?.phase);
    }
    nestVisual.update(snapshot);
    const below=effects.surface(b.x,b.z).y;
    beeShadow.visible = mainBeeActive && !arMode && !beeEye;
    beeShadow.position.set(b.x,below+.025,b.z);beeShadow.scale.setScalar(1+Math.max(0,b.y-below)*.2);beeShadow.material.opacity=Math.max(.025,.15-(b.y-below)*.025);
    const points=(snapshot.trail||[]).slice(-180);let count=0;
    for(const p of points){if(Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z)){trailArray[count*3]=p.x;trailArray[count*3+1]=p.y;trailArray[count*3+2]=p.z;count++;}}
    trailGeo.setDrawRange(0,count);trailGeo.attributes.position.needsUpdate=true;if(count>1)trail.computeLineDistances();trail.visible=mainBeeActive && count>1 && !beeEye;
    pollen.visible=mainBeeActive && action==='collecting';
    
    if(pollen.visible){for(let i=0;i<16;i++){const a=i*2.3999;const u=(t*.28+seeded(i+11))%1;pollenArray[i*3]=b.x+Math.cos(a)*(.1+u*.22);pollenArray[i*3+1]=b.y-.25+u*.3;pollenArray[i*3+2]=b.z+Math.sin(a)*(.1+u*.22);}pollenGeo.attributes.position.needsUpdate=true;}
    cameraBrightness=THREE.MathUtils.damp(cameraBrightness,arMode?cameraLightTarget.brightness:1,2,dt);
    cameraWarmth=THREE.MathUtils.damp(cameraWarmth,arMode?cameraLightTarget.warmth:0,2,dt);
    ecology.update(snapshot,dt,{brightness:cameraBrightness*lightStrength,warmth:cameraWarmth});
    
const lw = snapshot.liveWeather;
 const rainLvl = lw ? THREE.MathUtils.clamp(lw.rain_mm_h / 2.5, 0, 1) : rainAmount;
 const cloudLvl = lw ? THREE.MathUtils.clamp(lw.cloud_cover, 0, 1) : rainLvl * 0.8;
 const uvLvl = lw ? THREE.MathUtils.clamp(lw.uv_index / 5.5, 0, 1) : THREE.MathUtils.clamp(snapshot.weatherMix?.sun ?? 1, 0, 1);
 const nightLvl = lw ? THREE.MathUtils.clamp((0.45 - lw.uv_index) / 0.45, 0, 1) : 0;

 // Move key light across the sky based on simulated hour (06:00 -> 20:00)
 if (lw && !arMode) {
   const dayT = THREE.MathUtils.clamp((lw.sim_hour - 6) / 14, 0, 1);
   const elev = Math.sin(dayT * Math.PI);
   const azim = THREE.MathUtils.lerp(-2.3, 0.8, dayT);
   key.position.set(Math.cos(azim) * 14, 4 + elev * 15, Math.sin(azim) * 14);
 }

 const targetKeyInt = THREE.MathUtils.lerp(
   THREE.MathUtils.lerp(3.5, 1.1, cloudLvl) * (1 - rainLvl * 0.45),
   0.38,
   nightLvl
 ) * lightStrength * cameraBrightness;
 const targetHemiInt = THREE.MathUtils.lerp(
   THREE.MathUtils.lerp(1.9, 1.05, cloudLvl) * (1 - rainLvl * 0.25),
   0.55,
   nightLvl
 ) * cameraBrightness;
 const targetExposure = THREE.MathUtils.lerp(
   THREE.MathUtils.lerp(1.14, 0.92, cloudLvl) - rainLvl * 0.12,
   0.72,
   nightLvl
 );

 key.intensity = THREE.MathUtils.damp(key.intensity, targetKeyInt, 2.5, dt);
 hemi.intensity = THREE.MathUtils.damp(hemi.intensity, targetHemiInt, 2.5, dt);
 fill.intensity = THREE.MathUtils.damp(fill.intensity, (0.65 - rainLvl * 0.2 - nightLvl * 0.25) * cameraBrightness, 2.5, dt);
 renderer.toneMappingExposure = THREE.MathUtils.damp(renderer.toneMappingExposure, targetExposure, 2.5, dt);

 const kColor = 1 - Math.exp(-dt * 2.5);
 const keyGoal = new THREE.Color(0xfff0c2)
   .lerp(new THREE.Color(0xc5d8e6), cloudLvl * 0.8)
   .lerp(new THREE.Color(0x88a4ba), rainLvl * 0.85)
   .lerp(new THREE.Color(0x6482b5), nightLvl * 0.85);
 const hemiSkyGoal = new THREE.Color(0xfffff2)
   .lerp(new THREE.Color(0x9fb5c4), cloudLvl * 0.75)
   .lerp(new THREE.Color(0x6e8596), rainLvl * 0.85)
   .lerp(new THREE.Color(0x3b5070), nightLvl * 0.85);
 const hemiGroundGoal = new THREE.Color(0x8eb072)
   .lerp(new THREE.Color(0x4a5e4d), Math.max(cloudLvl, rainLvl) * 0.8)
   .lerp(new THREE.Color(0x1f2b26), nightLvl * 0.85);

  key.color.lerp(keyGoal, kColor);
  hemi.color.lerp(hemiSkyGoal, kColor);
  hemi.groundColor.lerp(hemiGroundGoal, kColor);
  fill.color.copy(neutralFill);
  key.color.r = THREE.MathUtils.clamp(key.color.r + cameraWarmth * .25, 0, 1);
  key.color.b = THREE.MathUtils.clamp(key.color.b - cameraWarmth * .25, 0, 1);
  fill.color.r = THREE.MathUtils.clamp(fill.color.r + cameraWarmth * .15, 0, 1);
  fill.color.b = THREE.MathUtils.clamp(fill.color.b - cameraWarmth * .15, 0, 1);
  
    if(beeEye)updateBeeEye(b,dt);
    else if(!arMode){
      if(cameraGoal&&targetGoal){camera.position.lerp(cameraGoal,1-Math.exp(-dt*5));controls.target.lerp(targetGoal,1-Math.exp(-dt*5));if(camera.position.distanceTo(cameraGoal)<.02){cameraGoal=null;targetGoal=null;}}
      controls.update();
    }
    // Fade only the virtual layer; the depth-only model keeps occluding during the short hold. The redesigned model follows the tracking
    // fade only; the living layer (flowers, bees, clouds) also waits for the reveal gate.
    const faded=[],hiddenNow=new Set();
    if((arMode&&trackingVisibility<.999)||gate<.999){
      const seen=new Set();
      root.traverse(o=>{for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[]){
        if(seen.has(m)||m===depthMat||m.isShaderMaterial)continue;seen.add(m);
        const alpha=(arMode?trackingVisibility:1)*(parkModelMaterials.has(m)?1:gate);
        if(alpha>.999)continue;
        // Fully faded layers are switched off, so they cast no stray shadows.
        if(alpha<.012){hiddenNow.add(m);if(m.visible){m.visible=false;hiddenByFade.add(m);}continue;}
        faded.push([m,m.opacity]);if(!fadingModes.has(m))fadingModes.set(m,{transparent:m.transparent,depthWrite:m.depthWrite});
        m.opacity*=alpha;if(!m.transparent){m.transparent=true;m.needsUpdate=true;}m.depthWrite=false;
      }});
      for(const m of hiddenByFade)if(!hiddenNow.has(m)){m.visible=true;hiddenByFade.delete(m);}
    }else if(fadingModes.size||hiddenByFade.size)restoreTrackingMaterials();
    governor.tick(performance.now());
    renderer.render(scene,camera);
    for(const [m,opacity]of faded)m.opacity=opacity;

  }
  function dispose(){
    resizeObserver?.disconnect();window.removeEventListener('resize',resize);renderer.domElement.removeEventListener('pointerdown',pointerDown);renderer.domElement.removeEventListener('pointerup',pointerUp);renderer.domElement.removeEventListener('pointerdown',eyeDown);renderer.domElement.removeEventListener('pointermove',eyeMove);renderer.domElement.removeEventListener('pointerup',eyeUp2);renderer.domElement.removeEventListener('pointercancel',eyeUp2);controls.dispose();
    const geometries=new Set(),materials=new Set(),textures=new Set();scene.traverse(o=>{if(o.geometry)geometries.add(o.geometry);for(const m of Array.isArray(o.material)?o.material:o.material?[o.material]:[]){materials.add(m);if(m.map)textures.add(m.map);for(const u of Object.values(m.uniforms||{})){if(u.value?.isTexture)textures.add(u.value);if(Array.isArray(u.value))for(const t of u.value)if(t?.isTexture)textures.add(t);}}});geometries.forEach(g=>g.dispose());materials.add(physicalMat);materials.add(depthMat);for(const p of patchObjects.values()){materials.add(p.swayDepth);materials.add(p.extraDepth);}materials.forEach(m=>m.dispose());textures.forEach(t=>t.dispose());renderer.dispose();renderer.domElement.remove();
  }
  return { update,setVision,selectPatch,focusPatch,getScreenAnchor,isBoardGroundPixel,
    setPlantingMode(enabled){for(const p of patchObjects.values())p.setPlantingMode(enabled);},
    setCameraLight({brightness=1,warmth=0}={}){cameraLightTarget={brightness:THREE.MathUtils.clamp(Number(brightness)||1,.86,1.12),warmth:THREE.MathUtils.clamp(Number(warmth)||0,-.16,.16)};},
    setHeatmap(enabled){heatmap=!!enabled;},setView,resize,capture(){renderer.render(scene,camera);return renderer.domElement.toDataURL('image/png');},dispose,setARMode,
    setLightDirection(degrees){lightDirection=Number.isFinite(Number(degrees))?Number(degrees):-132;const a=THREE.MathUtils.degToRad(lightDirection);key.position.set(Math.cos(a)*12,17,Math.sin(a)*12);},
    setLightStrength(value){lightStrength=THREE.MathUtils.clamp(Number(value)||1,.5,1.5);},
    playIntro(){effects.playIntro();parkModel.playReveal();},
    setModelStyle,armReveal(){parkModel.arm();},
    /** Test aid: top-surface heights of the redesigned model and of the printed STL at park (x, z) points. */
    debugHeights(points){root.updateMatrixWorld(true);const r=new THREE.Raycaster(),down=new THREE.Vector3(0,-1,0),trees=new Set(parkModel.trees.map(t=>t.group));
      const solid=h=>{let o=h.object;while(o){if(trees.has(o))return false;o=o.parent;}return h.object.material?.type!=='ShaderMaterial';};
      return points.map(([x,z])=>{r.set(new THREE.Vector3(x,12,z),down);const a=r.intersectObject(parkModel.root,true).find(solid),b=r.intersectObject(model,false)[0];return[a?a.point.y:null,b?b.point.y:null];});},
    get parkModel(){return parkModel;},
    setTrackingVisibility(alpha){trackingVisibility=beeEye?1:THREE.MathUtils.clamp(Number(alpha)||0,0,1);effects.setVisibility(trackingVisibility);ecology.setVisibility(trackingVisibility);},
    get beeEye(){return beeEye;},
    setBeeRecords(on){recordGroup.visible=!!on;},
    get beeRecords(){return recordGroup.visible;},
    /** Per marker: `visible` (a record for the chosen species) and `inSeason` (dimmed when false). Map of site id -> { visible, inSeason }. */
    setBeeRecordState(states){
      for (const [id, st] of Object.entries(states || {})) {
        const site = recordSites.get(id); if (!site) continue;
        site.group.visible = st.visible !== false; site.dim = st.inSeason === false;
        const k = site.dim ? .4 : 1;
        site.group.traverse(o => { if (!o.isMesh) return; const m = o.material; if (m.userData.base === undefined) m.userData.base = m.opacity; m.transparent = true; m.opacity = m.userData.base * k; m.needsUpdate = true; });
      }
    },
    getBeeRecordState(){ return Object.fromEntries([...recordSites].map(([id, r]) => [id, { visible: r.group.visible, dim: !!r.dim }])); },
    setQuality(level){quality=Number(level)===0?0:1;applyDensity();applyPixelRatio(pixelRatio);},
    /** 'auto' (device resolution, lowered only if the frame rate drops), 'max', 'balanced' or 'fast'. */
    setSharpness(mode){sharpness=['auto','max','balanced','fast'].includes(mode)?mode:'auto';governor.reset();applyPixelRatio(ratioFor(sharpness));return sharpness;},
    get sharpness(){return sharpness;},
    get pixelRatio(){return renderer.getPixelRatio();},
    setComparisonTrail(points){const valid=(points||[]).filter(p=>p&&Number.isFinite(p.x)&&Number.isFinite(p.y)&&Number.isFinite(p.z));const previousGeometry=comparison.geometry;comparison.geometry=new THREE.BufferGeometry().setFromPoints(valid.map(p=>new THREE.Vector3(p.x,p.y+.035,p.z)));previousGeometry.dispose();comparison.visible=valid.length>1;if(comparison.visible)comparison.computeLineDistances();},
    getBeeAudioPose(){bee.root.getWorldPosition(audioPosition);audioProjected.copy(audioPosition).project(camera);return {pan:THREE.MathUtils.clamp(audioProjected.x,-1,1),distance:audioPosition.distanceTo(camera.position),motion:lastSnapshot?.hardware?.activity||0};},
    get performanceBudget(){return {...effects.stats,...ecology.stats,bumblebees:4,habitats:PATCHES.length,flowerForms:4,flowers:[...patchObjects.values()].reduce((n,p)=>n+p.stats.flowers,0),backgroundButterflies:1,backgroundLadybugs:1};},
    get root(){return root;},get scene(){return scene;},get camera(){return camera;},get renderer(){return renderer;},
  };
}
