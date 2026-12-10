import * as THREE from 'three';

/** A storybook moss-and-stone shelter with a visible entrance, not a hive diagram. */
export function createBumblebeeNest({ x = -6, y = .6, z = -4.96 } = {}) {
  const root = new THREE.Group(); root.name = 'moss-and-stone-bumblebee-nest'; root.position.set(x, y, z);
  const material = (color, extra = {}) => new THREE.MeshStandardMaterial({ color, roughness: .87, metalness: 0, ...extra });
  const moss = material(0x80915a), darkMoss = material(0x62784b), stone = material(0xb5b09a);
  const earth = material(0x775b3a), dark = material(0x423b29), wax = material(0xd0a35c);
  const pollenMaterial = material(0xe4bb46, { roughness: .6, emissive: 0xa86e13, emissiveIntensity: .08 });
  const orb = new THREE.SphereGeometry(1, 12, 8);
  const addOrb = (mat, position, scale) => {
    const mesh = new THREE.Mesh(orb, mat); mesh.position.set(...position); mesh.scale.set(...scale);
    mesh.castShadow = true; mesh.receiveShadow = true; root.add(mesh); return mesh;
  };
  const floor = new THREE.Mesh(new THREE.CircleGeometry(.76, 32), earth);
  floor.rotation.x = -Math.PI / 2; floor.position.set(0, .012, -.22); floor.scale.set(1, 1.13, 1); floor.receiveShadow = true; root.add(floor);

  // Open the front of the mound instead of painting a door on a solid sphere. The bee stands at local z=0, clear of the shell.
  const dome = new THREE.SphereGeometry(1, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2).toNonIndexed();
  dome.scale(.76, .64, .72); dome.translate(0, .025, -.43);
  const source = dome.getAttribute('position'), positions = [];
  for (let index = 0; index < source.count; index += 3) {
    let cx = 0, cy = 0, cz = 0;
    for (let k = 0; k < 3; k++) { cx += source.getX(index + k) / 3; cy += source.getY(index + k) / 3; cz += source.getZ(index + k) / 3; }
    if (cz > -.38 && (cx / .46) ** 2 + ((cy - .11) / .62) ** 2 < 1) continue;
    for (let k = 0; k < 3; k++) positions.push(source.getX(index + k), source.getY(index + k), source.getZ(index + k));
  }
  dome.dispose();
  const shellGeometry = new THREE.BufferGeometry(); shellGeometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3)); shellGeometry.computeVertexNormals();
  const shell = new THREE.Mesh(shellGeometry, moss); shell.material.side = THREE.DoubleSide; shell.castShadow = true; shell.receiveShadow = true; root.add(shell);
  const entrance = new THREE.Mesh(new THREE.CircleGeometry(1, 32), dark);
  entrance.position.set(0, .30, -.47); entrance.scale.set(.43, .37, 1); root.add(entrance);

  for (let i = 0; i < 11; i++) {
    const angle = i / 10 * Math.PI;
    const rock = addOrb(stone, [.54 * Math.cos(angle), .09 + .61 * Math.sin(angle), -.13], [.12, .095, .14]);
    rock.rotation.z = angle - Math.PI / 2;
  }
  for (let i = 0; i < 17; i++) {
    const angle = .25 + i / 16 * Math.PI * 1.45;
    addOrb(i % 3 ? moss : darkMoss,
      [Math.cos(angle) * .63, .08 + (i % 3) * .022, -.43 - Math.sin(angle) * .60],
      [.11 + (i % 2) * .035, .075, .12]);
  }
  const doorstep = addOrb(stone, [0, .025, .23], [.44, .045, .29]); doorstep.castShadow = false;

  const fills = [];
  for (let i = 0; i < 3; i++) {
    const px = i === 1 ? -.38 : .38 + (i - 1) * .09, pz = i === 1 ? .17 : -.04 - i * .17;
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(.095, .075, .115, 12, 1, true), wax);
    pot.position.set(px, .085, pz); pot.castShadow = true; root.add(pot);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(.09, .013, 6, 16), wax);
    rim.rotation.x = Math.PI / 2; rim.position.set(px, .145, pz); root.add(rim);
    const fill = addOrb(pollenMaterial, [px, .105, pz], [.074, .017, .074]); fills.push(fill);
  }
  const glowMaterial = new THREE.MeshBasicMaterial({ color: 0xefc861, transparent: true, opacity: .09, depthWrite: false });
  const glow = new THREE.Mesh(new THREE.RingGeometry(.30, .61, 40), glowMaterial);
  glow.rotation.x = -Math.PI / 2; glow.position.set(0, .021, .11); root.add(glow);
  const particlePositions = new Float32Array(12 * 3), particleGeometry = new THREE.BufferGeometry();
  particleGeometry.setAttribute('position', new THREE.BufferAttribute(particlePositions, 3));
  const particles = new THREE.Points(particleGeometry, new THREE.PointsMaterial({ color: 0xf1c44a, size: .034, transparent: true, opacity: .8, depthWrite: false }));
  particles.visible = false; root.add(particles);
  const anchor = new THREE.Object3D(); anchor.position.set(0, .97, -.20); root.add(anchor);

  function update(snapshot) {
    const actors = [snapshot, ...(snapshot.companions || [])];
    const stores = actors.reduce((sum, actor) => sum + (actor.nest?.storedPollen || 0), 0);
    const delivering = actors.filter(actor => (actor.character?.action || actor.bee?.action) === 'delivering');
    const progress = delivering.length ? delivering[0].character?.deliveryProgress || 0 : 0;
    const warmth = delivering.length ? .25 + .75 * Math.sin(Math.PI * progress) : 0;
    glowMaterial.opacity = .055 + warmth * .23;
    pollenMaterial.emissiveIntensity = .07 + warmth * .28;
    for (let i = 0; i < fills.length; i++) {
      fills[i].scale.y = .012 + Math.min(1, stores / 3) * .025;
      fills[i].position.y = .10 + Math.min(1, stores / 3) * .025;
    }
    particles.visible = delivering.length > 0;
    if (particles.visible) {
      for (let i = 0; i < 12; i++) {
        const u = (progress * 1.6 + i / 12) % 1, side = i % 2 ? 1 : -1;
        particlePositions[i * 3] = side * (.25 + u * .11);
        particlePositions[i * 3 + 1] = .32 * (1 - u) + .12 + Math.sin(u * Math.PI) * .08;
        particlePositions[i * 3 + 2] = -.12 + u * .24;
      }
      particleGeometry.attributes.position.needsUpdate = true;
    }
    root.userData.storedPollen = stores;
    root.userData.deliveries = actors.reduce((sum, actor) => sum + (actor.nest?.deliveries || 0), 0);
  }
  return { root, anchor, update };
}
