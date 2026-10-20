import React, { useEffect, useRef, useState, useCallback } from 'react';
import * as Cesium from 'cesium';
import { createApplicationViewer, installTrackpadPinchZoom } from '../../godeye/viewer.js';
import { createEsriImagery, createOsmImagery } from '../../godeye/imagery.js';
import { createKeylessTerrain } from '../../godeye/terrain.js';
import {
  toggleCameraTilt,
  frameIsTilted,
  readCameraTargetFrame,
  animateCameraHeadingPitch,
  normalizedHeading
} from '../../godeye/cameraOrientation.js';
import '../../godeye/godeye.css';

export interface GodsEyeGlobeProps {
  center?: [number, number]; // [lat, lng]
  zoom?: number;
  height?: string | number;
  className?: string;
  style?: React.CSSProperties;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
  showResetButton?: boolean;
  initialStack?: 'esri-imagery' | 'osm' | 'photoreal';
  children?: React.ReactNode;
}

export const GodsEyeGlobe: React.FC<GodsEyeGlobeProps> = ({
  center = [11.0183, 76.9580], // Default: Coimbatore, Tamil Nadu
  zoom = 14,
  height = '100%',
  className = '',
  style = {},
  onMapClick,
  showResetButton = true,
  initialStack = 'esri-imagery',
  children
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const creditRef = useRef<HTMLDivElement>(null);
  const viewerRef = useRef<Cesium.Viewer | null>(null);
  const activeLayerRef = useRef<Cesium.ImageryLayer | null>(null);

  const [isLoading, setIsLoading] = useState(true);
  const [activeStack, setActiveStack] = useState<'esri-imagery' | 'osm' | 'photoreal'>(initialStack);
  const [isTilted, setIsTilted] = useState(false);
  const [headingDegrees, setHeadingDegrees] = useState(0);
  const [telemetry, setTelemetry] = useState({
    lat: center[0],
    lng: center[1],
    alt: '12.5 km',
    pitch: '-89°'
  });

  // Calculate Cesium camera altitude from Leaflet zoom approximation
  const zoomToAltitude = useCallback((z: number) => {
    return Math.max(400, Math.min(25000000, 40000000 / Math.pow(2, z - 1)));
  }, []);

  // Update telemetry readout from current camera state
  const updateCameraTelemetry = useCallback((viewer: Cesium.Viewer) => {
    if (viewer.isDestroyed()) return;
    const camera = viewer.camera;
    const pos = camera.positionCartographic;
    if (!pos) return;

    const lat = Cesium.Math.toDegrees(pos.latitude);
    const lng = Cesium.Math.toDegrees(pos.longitude);
    const altM = pos.height;
    const altStr = altM >= 1000 ? `${(altM / 1000).toFixed(1)} km` : `${Math.round(altM)} m`;
    const pitchDeg = Math.round(Cesium.Math.toDegrees(camera.pitch));
    const headingDeg = Math.round(Cesium.Math.toDegrees(normalizedHeading(camera.heading)));

    setHeadingDegrees(headingDeg);
    setTelemetry({
      lat: parseFloat(lat.toFixed(4)),
      lng: parseFloat(lng.toFixed(4)),
      alt: altStr,
      pitch: `${pitchDeg}°`
    });

    const frame = readCameraTargetFrame(viewer);
    setIsTilted(frameIsTilted(frame));
  }, []);

  // Initialize Cesium Viewer
  useEffect(() => {
    if (!containerRef.current || !creditRef.current) return;

    let viewer: Cesium.Viewer;
    try {
      viewer = createApplicationViewer({
        container: containerRef.current,
        creditContainer: creditRef.current
      });
      viewerRef.current = viewer;
    } catch (err) {
      console.error('[GodsEye] Viewer creation error:', err);
      setIsLoading(false);
      return;
    }

    const disposePinchZoom = installTrackpadPinchZoom(viewer);

    // Attach keyless terrain
    createKeylessTerrain()
      .then((terrainProvider) => {
        if (!viewer.isDestroyed()) {
          viewer.terrainProvider = terrainProvider;
        }
      })
      .catch((err) => console.warn('[GodsEye] Terrain setup notice:', err));

    // Load initial Esri satellite imagery
    createEsriImagery()
      .then((provider) => {
        if (!viewer.isDestroyed()) {
          viewer.imageryLayers.removeAll();
          const layer = viewer.imageryLayers.addImageryProvider(provider);
          activeLayerRef.current = layer;
          setIsLoading(false);
        }
      })
      .catch((err) => {
        console.warn('[GodsEye] Esri satellite fallback to OSM:', err);
        if (!viewer.isDestroyed()) {
          const osm = createOsmImagery();
          const layer = viewer.imageryLayers.addImageryProvider(osm);
          activeLayerRef.current = layer;
          setIsLoading(false);
        }
      });

    // Fly to initial target position
    const targetAlt = zoomToAltitude(zoom);
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(center[1], center[0], targetAlt),
      orientation: {
        heading: Cesium.Math.toRadians(0),
        pitch: Cesium.Math.toRadians(-89),
        roll: 0.0
      },
      duration: 2.5,
      easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT,
      complete: () => {
        updateCameraTelemetry(viewer);
      }
    });

    // Listen to camera movements
    const removeCameraListener = viewer.camera.changed.addEventListener(() => {
      updateCameraTelemetry(viewer);
    });

    // Screen-space click listener
    const clickHandler = new Cesium.ScreenSpaceEventHandler(viewer.scene.canvas);
    clickHandler.setInputAction((movement: any) => {
      if (!movement?.position) return;
      const cartesian = viewer.camera.pickEllipsoid(movement.position, viewer.scene.globe.ellipsoid);
      if (cartesian && onMapClick) {
        const carto = Cesium.Cartographic.fromCartesian(cartesian);
        onMapClick({
          lat: Cesium.Math.toDegrees(carto.latitude),
          lng: Cesium.Math.toDegrees(carto.longitude)
        });
      }
    }, Cesium.ScreenSpaceEventType.LEFT_CLICK);

    return () => {
      disposePinchZoom();
      removeCameraListener();
      clickHandler.destroy();
      if (!viewer.isDestroyed()) {
        viewer.destroy();
      }
      viewerRef.current = null;
    };
  }, []);

  // Switch basemap layer (Esri, OSM)
  const switchBasemap = useCallback(async (stack: 'esri-imagery' | 'osm' | 'photoreal') => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;

    setActiveStack(stack);

    try {
      if (stack === 'osm') {
        const osm = createOsmImagery();
        viewer.imageryLayers.removeAll();
        activeLayerRef.current = viewer.imageryLayers.addImageryProvider(osm);
      } else {
        // esri-imagery or fallback
        const esri = await createEsriImagery();
        viewer.imageryLayers.removeAll();
        activeLayerRef.current = viewer.imageryLayers.addImageryProvider(esri);
      }
      viewer.scene.requestRender();
    } catch (err) {
      console.warn('[GodsEye] Basemap switch error:', err);
    }
  }, []);

  // Tilt Toggle: 2D Nadir (-89°) <-> 3D Oblique (-35°)
  const handleTilt = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const res = toggleCameraTilt(viewer);
    if (res && typeof res === 'object') {
      setIsTilted(res.tilted);
    }
  }, []);

  // North-up Bearing Reset
  const handleNorthUp = useCallback(async () => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    await animateCameraHeadingPitch(viewer, { heading: 0 });
    updateCameraTelemetry(viewer);
  }, [updateCameraTelemetry]);

  // Reset to full sector or globe view
  const handleResetView = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    viewer.camera.flyTo({
      destination: Cesium.Cartesian3.fromDegrees(center[1], center[0], zoomToAltitude(zoom)),
      orientation: {
        heading: 0,
        pitch: Cesium.Math.toRadians(-89),
        roll: 0
      },
      duration: 1.8,
      easingFunction: Cesium.EasingFunction.CUBIC_IN_OUT
    });
  }, [center, zoom, zoomToAltitude]);

  // Zoom In
  const handleZoomIn = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const camera = viewer.camera;
    const alt = camera.positionCartographic.height;
    camera.zoomIn(Math.max(200, alt * 0.4));
    updateCameraTelemetry(viewer);
  }, [updateCameraTelemetry]);

  // Zoom Out
  const handleZoomOut = useCallback(() => {
    const viewer = viewerRef.current;
    if (!viewer || viewer.isDestroyed()) return;
    const camera = viewer.camera;
    const alt = camera.positionCartographic.height;
    camera.zoomOut(Math.max(200, alt * 0.4));
    updateCameraTelemetry(viewer);
  }, [updateCameraTelemetry]);

  return (
    <div
      className={`godeye-container ${className}`}
      style={{ height: height, ...style }}
    >
      {/* Cesium Globe Canvas Mount */}
      <div ref={containerRef} className="godeye-cesium-wrapper" />

      {/* Center Reticle Crosshair */}
      <div className="godeye-crosshair" aria-hidden="true">
        <div className="godeye-crosshair-ring" />
      </div>

      {/* Floating Top-Center Actions Bar */}
      <div className="godeye-top-actions">
        {/* Tilt Map Toggle Button */}
        <button
          type="button"
          className={`godeye-action-btn ${isTilted ? 'active' : ''}`}
          onClick={handleTilt}
          title={isTilted ? 'Switch to 2D Top-Down View' : 'Tilt to 3D Oblique View'}
          aria-label="Tilt map view"
          aria-pressed={isTilted}
        >
          <span className="material-symbols-outlined">view_in_ar</span>
        </button>

        {/* North-Up Compass Button */}
        <button
          type="button"
          className="godeye-action-btn"
          onClick={handleNorthUp}
          title={`Heading: ${headingDegrees}°. Click to reset North-up`}
          aria-label="Reset map bearing to north"
        >
          <div className="godeye-compass-wrap">
            <span className="godeye-compass-n">N</span>
            <span
              className="material-symbols-outlined godeye-compass-needle"
              style={{ transform: `rotate(${-headingDegrees}deg)` }}
            >
              navigation
            </span>
          </div>
        </button>

        {/* Reset Globe / Sector View */}
        {showResetButton && (
          <button
            type="button"
            className="godeye-action-btn"
            onClick={handleResetView}
            title="Reset to Sector View"
            aria-label="Reset to sector view"
          >
            <span className="material-symbols-outlined">public</span>
          </button>
        )}

        <div className="godeye-divider" />

        {/* Basemap Stack Selector */}
        <div className="godeye-stack-segment" role="group" aria-label="Map style">
          <button
            type="button"
            className={`godeye-stack-chip ${activeStack === 'esri-imagery' ? 'active' : ''}`}
            onClick={() => switchBasemap('esri-imagery')}
            title="Esri World Satellite Imagery"
          >
            SAT
          </button>
          <button
            type="button"
            className={`godeye-stack-chip ${activeStack === 'osm' ? 'active' : ''}`}
            onClick={() => switchBasemap('osm')}
            title="OpenStreetMap Cartographic Basemap"
          >
            OSM
          </button>
        </div>
      </div>

      {/* Zoom In/Out Controls (Top Right) */}
      <div className="godeye-zoom-controls">
        <button
          type="button"
          className="godeye-zoom-btn"
          onClick={handleZoomIn}
          title="Zoom In"
          aria-label="Zoom in"
        >
          +
        </button>
        <button
          type="button"
          className="godeye-zoom-btn"
          onClick={handleZoomOut}
          title="Zoom Out"
          aria-label="Zoom out"
        >
          −
        </button>
      </div>

      {/* Bottom Telemetry Bar */}
      <div className="godeye-bottom-bar">
        {/* Telemetry Badge */}
        <div className="godeye-telemetry-badge">
          <div className="godeye-telemetry-item">
            <span className="godeye-telemetry-label">GPS:</span>
            <span className="godeye-telemetry-val">
              {telemetry.lat.toFixed(4)}°N, {telemetry.lng.toFixed(4)}°E
            </span>
          </div>
          <div className="godeye-telemetry-item">
            <span className="godeye-telemetry-label">ALT:</span>
            <span className="godeye-telemetry-val">{telemetry.alt}</span>
          </div>
          <div className="godeye-telemetry-item">
            <span className="godeye-telemetry-label">PITCH:</span>
            <span className="godeye-telemetry-val">{telemetry.pitch}</span>
          </div>
          <div className="godeye-telemetry-item">
            <span className="godeye-telemetry-label">HDG:</span>
            <span className="godeye-telemetry-val">{headingDegrees}°</span>
          </div>
        </div>

        {/* Real Cesium / Attribution Credits */}
        <div ref={creditRef} className="godeye-credits" />
      </div>

      {/* Startup Loader Spinner */}
      {isLoading && (
        <div className="godeye-loader">
          <div className="godeye-loader-spinner" />
          <div className="godeye-loader-text">Initializing 3D Globe...</div>
        </div>
      )}
    </div>
  );
};

export default GodsEyeGlobe;
