import * as Cesium from 'cesium';

/** Re:Earth / Mapterhorn ellipsoidal quantized mesh, CC BY 4.0. */
export const KEYLESS_TERRAIN_URL =
  'https://terrain.reearth.land/cesium-mesh/ellipsoid';

export async function createWorldTerrain(accessToken) {
  const token = String(accessToken || '').trim();
  if (!token) throw new Error('World terrain requires an explicit ion token');
  const resource = await Cesium.IonResource.fromAssetId(1, { accessToken: token });
  return await Cesium.CesiumTerrainProvider.fromUrl(resource, {
    requestVertexNormals: true,
    requestWaterMask: false,
    ellipsoid: Cesium.Ellipsoid.WGS84,
  });
}

export async function createKeylessTerrain() {
  try {
    return await Cesium.CesiumTerrainProvider.fromUrl(
      new Cesium.Resource({
        url: KEYLESS_TERRAIN_URL,
        retryAttempts: 3,
      })
    );
  } catch (error) {
    console.warn(
      '[GodsEye] Keyless terrain unavailable, falling back to flat ellipsoid:',
      error
    );
    return new Cesium.EllipsoidTerrainProvider();
  }
}
