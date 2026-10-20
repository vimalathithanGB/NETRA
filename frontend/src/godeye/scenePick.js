/**
 * Validation for positions that came back from a Cesium screen pick.
 * Source: God's Eye View (https://github.com/bilawalsidhu/gods-eye-view)
 * License: MIT
 */

const MIN_PICK_MAGNITUDE_M = 6_000_000;
const MAX_PICK_MAGNITUDE_M = 1_000_000_000;

export function isPickedWorldPosition(position) {
  if (!position) return false;
  const { x, y, z } = position;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z))
    return false;
  const magnitude = Math.hypot(x, y, z);
  return magnitude >= MIN_PICK_MAGNITUDE_M && magnitude <= MAX_PICK_MAGNITUDE_M;
}

export function pickGroundPosition(viewer, screenPosition) {
  const scene = viewer?.scene;
  let position = null;
  if (
    scene?.pickPositionSupported &&
    typeof scene.pickPosition === 'function'
  ) {
    try {
      position = scene.pickPosition(screenPosition);
    } catch {
      position = null;
    }
  }
  if (
    !isPickedWorldPosition(position) &&
    typeof viewer?.camera?.pickEllipsoid === 'function'
  ) {
    try {
      position = viewer.camera.pickEllipsoid(screenPosition);
    } catch {
      position = null;
    }
  }
  return isPickedWorldPosition(position) ? position : null;
}

export function isSurfacePick(picked) {
  if (!picked) return true;
  if (picked.id !== undefined) return false;
  return (
    picked.content !== undefined || picked.primitive?.isCesium3DTileset === true
  );
}
