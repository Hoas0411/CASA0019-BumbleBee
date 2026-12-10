// Smoothly frames clicked meshes on an ArcRotateCamera and supports resetting the view.

const homeStates = new WeakMap();

export function initFocusManager(scene) {
  const cam = scene.activeCamera;
  if (!cam) return;

  homeStates.set(scene, {
    target: cam.target.clone(),
    radius: cam.radius,
    alpha: cam.alpha,
    beta: cam.beta,
  });

  // Press "R" anywhere (when not typing) to reset back to the full QEOP overview
  window.addEventListener("keydown", (e) => {
    if (e.key.toLowerCase() === "r" && e.target.tagName !== "INPUT") {
      resetFocus(scene);
    }
  });
}

function animateProp(scene, targetObj, prop, fromVal, toVal, type, durationFrames = 28) {
  const ease = new BABYLON.CubicEase();
  ease.setEasingMode(BABYLON.EasingFunction.EASINGMODE_EASEOUT);

  BABYLON.Animation.CreateAndStartAnimation(
    `focus_${prop}`,
    targetObj,
    prop,
    60,
    durationFrames,
    fromVal,
    toVal,
    BABYLON.Animation.ANIMATIONLOOPMODE_CONSTANT,
    ease
  );
}

export function focusMesh(scene, mesh) {
  const cam = scene.activeCamera;
  if (!cam || !mesh) return;

  mesh.computeWorldMatrix(true);
  const sphere = mesh.getBoundingInfo().boundingSphere;
  const targetPoint = sphere.centerWorld.clone();
  const desiredRadius = Math.max(sphere.radiusWorld * 2.6, 1.5);

  animateProp(scene, cam, "target", cam.target.clone(), targetPoint, BABYLON.Animation.ANIMATIONTYPE_VECTOR3);
  animateProp(scene, cam, "radius", cam.radius, desiredRadius, BABYLON.Animation.ANIMATIONTYPE_FLOAT);
}

export function resetFocus(scene) {
  const cam = scene.activeCamera;
  const home = homeStates.get(scene);
  if (!cam || !home) return;

  animateProp(scene, cam, "target", cam.target.clone(), home.target.clone(), BABYLON.Animation.ANIMATIONTYPE_VECTOR3);
  animateProp(scene, cam, "radius", cam.radius, home.radius, BABYLON.Animation.ANIMATIONTYPE_FLOAT);
}