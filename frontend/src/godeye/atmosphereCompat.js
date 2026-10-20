/**
 * Workaround for Apple's Metal/ANGLE shader translator rejecting Cesium's
 * per-vertex model atmosphere.
 * Source: God's Eye View (https://github.com/bilawalsidhu/gods-eye-view)
 * License: MIT
 */

export function isAppleMobilePlatform(navigatorLike = globalThis.navigator) {
  if (!navigatorLike) return false;
  const ua = String(navigatorLike.userAgent || '');
  if (/\b(iPad|iPhone|iPod)\b/.test(ua)) return true;
  const platform = String(navigatorLike.platform || '');
  const macLike =
    platform === 'MacIntel' ||
    platform === 'MacARM' ||
    /\bMacintosh\b/.test(ua);
  const touchPoints = Number(navigatorLike.maxTouchPoints) || 0;
  return macLike && touchPoints > 1;
}

export function shouldDisableModelAtmosphere({
  navigatorLike = globalThis.navigator,
} = {}) {
  return isAppleMobilePlatform(navigatorLike);
}

export function applyModelAtmosphereWorkaround(scene, options = {}) {
  if (!scene?.fog) return false;
  if (!shouldDisableModelAtmosphere(options)) return false;
  scene.fog.renderable = false;
  return true;
}
