// Enables click-to-pick raycasting without interfering with orbiting or panning.

const DRAG_THRESHOLD_PX = 6;

export function enableRaycasting(scene, onPick, onEmptyClick) {
  let downX = 0;
  let downY = 0;

  return scene.onPointerObservable.add((pointerInfo) => {
    const evt = pointerInfo.event;

    if (pointerInfo.type === BABYLON.PointerEventTypes.POINTERDOWN) {
      downX = evt.clientX;
      downY = evt.clientY;
      return;
    }

    if (pointerInfo.type !== BABYLON.PointerEventTypes.POINTERUP) return;
    if (evt.button !== 0) return; // Left-click / primary tap only

    // Ignore pointer releases after orbiting or panning
    const moved = Math.hypot(evt.clientX - downX, evt.clientY - downY);
    if (moved > DRAG_THRESHOLD_PX) return;

    const pickResult = scene.pick(scene.pointerX, scene.pointerY, (mesh) => {
      if (!mesh.isVisible || !mesh.isEnabled()) return false;
      // Ignore createDefaultEnvironment helper meshes
      if (mesh.name === "BackgroundPlane" || mesh.name === "BackgroundSkybox") {
        return false;
      }
      return true;
    });

    if (pickResult && pickResult.hit && pickResult.pickedMesh) {
      if (typeof onPick === "function") onPick(pickResult);
    } else if (typeof onEmptyClick === "function") {
      onEmptyClick();
    }
  });
}