import * as THREE from 'three';

/** Stylised toy bee; the face points along local +Z. */
export function makeBee({ secondary = false } = {}) {
  const root = new THREE.Group();
  root.name = secondary ? 'companion-toy-bumblebee' : 'hero-toy-bumblebee';
  const plastic = (color, extra = {}) => new THREE.MeshPhysicalMaterial({
    color, roughness: .29, metalness: 0, clearcoat: .55, clearcoatRoughness: .23, ...extra,
  });
  const yellow = plastic(0xf3cf36);
  const stripe = plastic(0x202322, { roughness: .32 });
  const eye = plastic(0x101517, { roughness: .11, clearcoat: 1 });
  const highlight = new THREE.MeshBasicMaterial({ color: 0xfffef8 });
  const pollen = plastic(0xe8ae39, { roughness: .55, clearcoat: .1 });
  const sphere = new THREE.SphereGeometry(1, secondary ? 14 : 24, secondary ? 10 : 16);
  const addEllipsoid = (material, position, scale, parent = root) => {
    const mesh = new THREE.Mesh(sphere, material);
    mesh.position.set(...position); mesh.scale.set(...scale); mesh.castShadow = !secondary;
    parent.add(mesh); return mesh;
  };

  // One yellow oval with two smooth bands; separate spherical strips avoid colour stair-steps at the stripe edges.
  const body = new THREE.Mesh(new THREE.SphereGeometry(1, secondary ? 32 : 48, secondary ? 20 : 32), yellow);
  body.scale.set(.30, .29, .43); body.position.z = -.015; body.castShadow = !secondary;
  body.name = 'single-yellow-oval'; root.add(body);
  for (const [start, width] of [[1.18, .33], [2.03, .31]]) {
    const geometry = new THREE.SphereGeometry(1, secondary ? 32 : 48, secondary ? 4 : 7, 0, Math.PI * 2, start, width);
    geometry.rotateX(Math.PI / 2);
    const band = new THREE.Mesh(geometry, stripe);
    band.scale.set(.303, .293, .433); band.position.z = -.015;
    band.name = 'smooth-black-body-band'; band.castShadow = !secondary; root.add(band);
  }

  const surfaceZ = (x, y) => -.015 + .43 * Math.sqrt(Math.max(0, 1 - (x / .30) ** 2 - (y / .29) ** 2));
  for (const side of [-1, 1]) {
    const eyes = new THREE.Group(); eyes.position.set(side * .117, .067, surfaceZ(side * .117, .067) + .006);
    eyes.rotation.y = side * .31; eyes.rotation.z = -side * .055; root.add(eyes);
    addEllipsoid(eye, [0, 0, 0], [.047, .066, .025], eyes);
    addEllipsoid(highlight, [-.011, .024, .023], [.013, .018, .005], eyes);
    addEllipsoid(highlight, [.012, -.022, .025], [.005, .007, .003], eyes);
  }
  const smilePoints = Array.from({ length: 13 }, (_, index) => {
    const u = index / 12, x = (u * 2 - 1) * .082;
    const y = -.027 - Math.sin(Math.PI * u) * .052;
    return new THREE.Vector3(x, y, surfaceZ(x, y) + .012);
  });
  const mouth = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(smilePoints), 20, .012, 8, false), stripe);
  mouth.name = 'small-u-shaped-smile'; root.add(mouth);

  for (const side of [-1, 1]) {
    const points = [
      new THREE.Vector3(side * .105, .205, .225),
      new THREE.Vector3(side * .135, .335, .25),
      new THREE.Vector3(side * .19, .44, .28),
      new THREE.Vector3(side * .225, .465, .275),
    ];
    const stalk = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points), 12, .014, 8, false), stripe);
    stalk.name = 'curved-antenna'; root.add(stalk);
    addEllipsoid(eye, points.at(-1).toArray(), [.036, .037, .035]);
  }

  const wingMaterial = plastic(0xf7f6ef, {
    transparent: true, opacity: .66, side: THREE.DoubleSide, depthWrite: false,
    roughness: .31, clearcoat: .25,
  });
  const wingGeometry = new THREE.SphereGeometry(1, secondary ? 14 : 22, secondary ? 8 : 12);
  const wings = [];
  for (const side of [-1, 1]) {
    const hinge = new THREE.Group(); hinge.position.set(side * .095, .215, -.025); root.add(hinge);
    const petal = new THREE.Mesh(wingGeometry, wingMaterial);
    petal.position.set(side * .20, .065, -.15); petal.scale.set(.205, .022, .34);
    petal.rotation.set(-.25, side * .56, 0); petal.name = 'milky-petal-wing'; hinge.add(petal);
    const small = new THREE.Mesh(wingGeometry, wingMaterial);
    small.position.set(side * .14, .035, -.27); small.scale.set(.13, .017, .24);
    small.rotation.set(-.18, side * .25, 0); small.name = 'small-petal-wing'; hinge.add(small);
    wings.push({ hinge, side });
  }

  const baskets = [];
  for (const side of [-1, 1]) {
    const leg = new THREE.CatmullRomCurve3([
      new THREE.Vector3(side * .20, -.16, -.12),
      new THREE.Vector3(side * .26, -.245, -.15),
      new THREE.Vector3(side * .29, -.245, -.11),
    ]);
    root.add(new THREE.Mesh(new THREE.TubeGeometry(leg, 6, .017, 6, false), stripe));
    addEllipsoid(stripe, [side * .13, -.255, .13], [.032, .035, .055]);
    const basket = addEllipsoid(pollen, [side * .29, -.22, -.16], [.068, .095, .07]);
    basket.name = 'pollen-basket'; baskets.push(basket);
  }
  const hit = new THREE.Mesh(new THREE.SphereGeometry(.65, 10, 7), new THREE.MeshBasicMaterial({ visible: false }));
  hit.userData.bee = true; root.add(hit);
  if (secondary) root.traverse(object => { object.castShadow = false; });
  return { root, wings, baskets, hit, body };
}
