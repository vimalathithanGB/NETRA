import React, { useState, useRef, useCallback, useEffect } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './MapLibreTrackingMap.css';
import { Camera, VehicleTrajectory, VehicleDetection } from '../../services/gisService';
import { Map, MapControls, MapRef, OPENFREEMAP_STYLES } from './mapcn';

export interface MapLibreTrackingMapProps {
  cameras?: Camera[];
  trajectory?: VehicleTrajectory | null;
  selectedDetection?: VehicleDetection | null;
  onSelectDetection?: (detection: VehicleDetection) => void;
  selectedCamera?: Camera | null;
  onSelectCamera?: (camera: Camera) => void;
  showPredictedRoutes?: boolean;
  onTogglePredictedRoutes?: (active: boolean) => void;
  center?: [number, number]; // [lat, lng]
  zoom?: number;
  autoFitCoords?: [number, number][];
  height?: string | number;
  className?: string;
  style?: React.CSSProperties;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
}

const BASEMAP_STYLES = {
  liberty: {
    name: 'Liberty (Street)',
    url: OPENFREEMAP_STYLES.liberty
  },
  bright: {
    name: 'Bright',
    url: OPENFREEMAP_STYLES.bright
  },
  positron: {
    name: 'Positron (Light)',
    url: OPENFREEMAP_STYLES.positron
  }
};

/**
 * NETRA Tactical Tracking Map — Built with Mapcn & God's Eye View HUD
 * - Pure OpenFreeMap Liberty Street Basemap with OpenStreetMap data
 * - MapLibre GL JS v6 Native 3D Globe Projection transitioning to 2D Streets
 * - Strictly NO demo cameras, NO fake vehicles, NO simulated route paths
 */
export const MapLibreTrackingMap: React.FC<MapLibreTrackingMapProps> = ({
  cameras = [],
  trajectory = null,
  selectedDetection = null,
  onSelectDetection,
  selectedCamera = null,
  onSelectCamera,
  showPredictedRoutes = false,
  onTogglePredictedRoutes,
  center = [11.0183, 76.9580], // [lat, lng] (Coimbatore, India)
  zoom = 13,
  autoFitCoords,
  height = '100%',
  className = '',
  style = {},
  onMapClick
}) => {
  const mapRef = useRef<MapRef | null>(null);
  const [activeStyleKey, setActiveStyleKey] = useState<keyof typeof BASEMAP_STYLES>('liberty');
  const [telemetry, setTelemetry] = useState({
    lat: center[0],
    lng: center[1],
    zoom: zoom,
    projection: 'globe'
  });

  // Track map viewport telemetry for the God's Eye View HUD bottom bar
  const handleViewportChange = useCallback((vp: { center: [number, number]; zoom: number }) => {
    setTelemetry((prev) => ({
      ...prev,
      lat: Number(vp.center[1].toFixed(4)),
      lng: Number(vp.center[0].toFixed(4)),
      zoom: Number(vp.zoom.toFixed(1))
    }));
  }, []);

  const handleStyleChange = useCallback((key: keyof typeof BASEMAP_STYLES) => {
    setActiveStyleKey(key);
  }, []);

  // Center on detection if provided in future integrations
  useEffect(() => {
    if (mapRef.current && selectedDetection) {
      mapRef.current.flyTo({
        center: [selectedDetection.longitude, selectedDetection.latitude],
        zoom: 15.5,
        duration: 900
      });
    }
  }, [selectedDetection]);

  // Convert [lat, lng] center prop to [lng, lat] GeoJSON center for MapLibre
  const initialCenter: [number, number] = [center[1], center[0]];

  return (
    <div
      className={`netra-maplibre-container ${className}`}
      style={{ height, ...style }}
    >
      {/* Mapcn Map Component with OpenFreeMap Liberty & Globe Projection */}
      <Map
        ref={mapRef}
        styleUrl={BASEMAP_STYLES[activeStyleKey].url}
        center={initialCenter}
        zoom={zoom}
        projection={{ type: 'globe' }}
        onViewportChange={handleViewportChange}
        onMapClick={onMapClick}
      >
        {/* God's Eye Center Reticle Overlay */}
        <div className="netra-map-reticle">
          <div className="netra-map-reticle-ring" />
        </div>

        {/* Mapcn Floating HUD Controls */}
        <MapControls
          position="top-right"
          showZoom={true}
          showCompass={true}
          showProjectionToggle={true}
          showLocate={true}
          showFullscreen={true}
        >
          {/* Basemap Style Switcher embedded into HUD */}
          <div className="mapcn-control-group">
            <button
              type="button"
              className={`mapcn-control-button ${activeStyleKey === 'liberty' ? 'active' : ''}`}
              title="OpenFreeMap Liberty (Street Map)"
              onClick={() => handleStyleChange('liberty')}
              aria-label="Liberty style"
            >
              <span className="mapcn-control-badge" style={{ color: activeStyleKey === 'liberty' ? '#38bdf8' : '#94a3b8' }}>
                LIB
              </span>
            </button>
            <button
              type="button"
              className={`mapcn-control-button ${activeStyleKey === 'bright' ? 'active' : ''}`}
              title="OpenFreeMap Bright"
              onClick={() => handleStyleChange('bright')}
              aria-label="Bright style"
            >
              <span className="mapcn-control-badge" style={{ color: activeStyleKey === 'bright' ? '#38bdf8' : '#94a3b8' }}>
                BRT
              </span>
            </button>
            <button
              type="button"
              className={`mapcn-control-button ${activeStyleKey === 'positron' ? 'active' : ''}`}
              title="OpenFreeMap Positron (Light)"
              onClick={() => handleStyleChange('positron')}
              aria-label="Positron style"
            >
              <span className="mapcn-control-badge" style={{ color: activeStyleKey === 'positron' ? '#38bdf8' : '#94a3b8' }}>
                POS
              </span>
            </button>
          </div>
        </MapControls>

        {/* Bottom Telemetry HUD Bar (Coordinates & Basemap) */}
        <div className="netra-map-bottom-bar">
          <div className="netra-hud-badge">
            <span className="netra-hud-badge-label">COORDINATES</span>
            <span>{telemetry.lat.toFixed(4)}° N, {telemetry.lng.toFixed(4)}° E</span>
            <span style={{ color: 'rgba(255,255,255,0.2)' }}>|</span>
            <span className="netra-hud-badge-label">ZOOM</span>
            <span>{telemetry.zoom}</span>
            <span style={{ color: 'rgba(255,255,255,0.2)' }}>|</span>
            <span className="netra-hud-badge-label">STYLE</span>
            <span>{BASEMAP_STYLES[activeStyleKey].name}</span>
          </div>
        </div>
      </Map>
    </div>
  );
};

export default MapLibreTrackingMap;
