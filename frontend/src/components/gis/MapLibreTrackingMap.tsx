import React, { useState, useRef, useCallback, useEffect, useMemo } from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './MapLibreTrackingMap.css';
import { Camera, VehicleTrajectory, VehicleDetection } from '../../services/gisService';
import {
  Map as MapcnMap,
  MapControls,
  MapRef,
  MapMarker,
  MarkerContent,
  MarkerTooltip,
  MapPopup,
  MapRoute,
  OPENFREEMAP_STYLES
} from './mapcn';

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

export const normalizeCamId = (id?: string | null): string => {
  if (!id) return '';
  const upper = id.trim().toUpperCase();
  if (upper === 'CAM-001' || upper === 'CAM_001' || upper === 'CAM-1' || upper === 'CAM_1') {
    return 'CAM_01';
  }
  return upper;
};

/**
 * NETRA Tactical Tracking Map — Built with Mapcn & God's Eye View HUD
 * - Pure OpenFreeMap Liberty Street Basemap with OpenStreetMap data
 * - MapLibre GL JS Native 3D Globe Projection transitioning to 2D Streets
 * - Real camera nodes, verified trajectory paths, and interactive telemetry cards
 */
export const MapLibreTrackingMap: React.FC<MapLibreTrackingMapProps> = ({
  cameras = [],
  trajectory = null,
  selectedDetection = null,
  onSelectDetection,
  selectedCamera = null,
  onSelectCamera,
  showPredictedRoutes = true,
  onTogglePredictedRoutes,
  center = [11.0220, 76.9650], // Centered on Coimbatore arterial grid
  zoom = 13.0,
  autoFitCoords,
  height = '100%',
  className = '',
  style = {},
  onMapClick
}) => {
  const mapRef = useRef<MapRef | null>(null);
  const [activeStyleKey, setActiveStyleKey] = useState<keyof typeof BASEMAP_STYLES>('liberty');
  const [popupCamera, setPopupCamera] = useState<Camera | null>(null);
  const [popupDetection, setPopupDetection] = useState<VehicleDetection | null>(null);

  const [telemetry, setTelemetry] = useState({
    lat: center[0],
    lng: center[1],
    zoom: zoom,
    projection: 'globe'
  });

  // Keep popupCamera synced with external selectedCamera prop
  useEffect(() => {
    if (selectedCamera) {
      setPopupCamera(selectedCamera);
      setPopupDetection(null);
    }
  }, [selectedCamera]);

  // Keep popupDetection synced with external selectedDetection prop
  useEffect(() => {
    if (selectedDetection) {
      setPopupDetection(selectedDetection);
      setPopupCamera(null);
    }
  }, [selectedDetection]);

  // Track map viewport telemetry for HUD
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

  // Deduplicate cameras and fan out any nodes sharing identical coordinates
  const displayCameras = useMemo(() => {
    // 1. Deduplicate cameras by normalized camera ID so CAM-001 and CAM_01 merge into canonical CAM_01
    const uniqueCamMap = new Map<string, Camera>();
    for (const cam of (cameras || [])) {
      if (!cam || !cam.id) continue;
      const normId = normalizeCamId(cam.id);
      const existing = uniqueCamMap.get(normId);
      if (!existing) {
        uniqueCamMap.set(normId, { ...cam, id: normId });
      } else if (
        typeof cam.id === 'string' &&
        cam.id.includes('_') &&
        typeof existing.id === 'string' &&
        !existing.id.includes('_')
      ) {
        uniqueCamMap.set(normId, { ...cam, id: normId });
      }
    }
    const dedupedCameras = Array.from(uniqueCamMap.values());

    const coordCounts = new Map<string, number>();
    return dedupedCameras
      .filter(
        (cam) =>
          cam &&
          typeof cam.latitude === 'number' &&
          typeof cam.longitude === 'number' &&
          !isNaN(cam.latitude) &&
          !isNaN(cam.longitude)
      )
      .map((cam) => {
        const key = `${cam.latitude.toFixed(5)},${cam.longitude.toFixed(5)}`;
        const count = coordCounts.get(key) || 0;
        coordCounts.set(key, count + 1);

        if (count === 0) {
          return cam;
        }
        // If two distinct nodes share exact coordinates, fan them out by ~180 meters so each is individually distinguishable
        const angle = (count * 2 * Math.PI) / 8;
        const radius = 0.0016 * Math.ceil(count / 8);
        return {
          ...cam,
          latitude: cam.latitude + radius * Math.cos(angle),
          longitude: cam.longitude + radius * Math.sin(angle)
        };
      });
  }, [cameras]);

  // Trajectory analysis with normalized camera IDs
  const observedCameraIds = useMemo(() => {
    const ids = new Set<string>();
    if (trajectory?.detections) {
      trajectory.detections.forEach((d) => ids.add(normalizeCamId(d.cameraId)));
    }
    return ids;
  }, [trajectory]);

  const cameraSequenceMap = useMemo(() => {
    const seq = new Map<string, number>();
    if (trajectory?.detections) {
      trajectory.detections.forEach((d, idx) => seq.set(normalizeCamId(d.cameraId), idx));
    }
    return seq;
  }, [trajectory]);

  const latestCameraId = useMemo(() => {
    if (trajectory?.detections && trajectory.detections.length > 0) {
      return normalizeCamId(trajectory.detections[trajectory.detections.length - 1].cameraId);
    }
    return null;
  }, [trajectory]);

  // Trajectory polyline coordinates snapped cleanly to displayed camera positions
  const trajectoryCoordinates = useMemo(() => {
    if (!trajectory?.detections || trajectory.detections.length < 2) return [];
    return trajectory.detections.map((d) => {
      const normId = normalizeCamId(d.cameraId);
      const cam = displayCameras.find((c) => normalizeCamId(c.id) === normId);
      return [cam ? cam.longitude : d.longitude, cam ? cam.latitude : d.latitude] as [number, number];
    });
  }, [trajectory, displayCameras]);

  const latestDetection = useMemo(() => {
    if (trajectory?.detections && trajectory.detections.length > 0) {
      const raw = trajectory.detections[trajectory.detections.length - 1];
      const normId = normalizeCamId(raw.cameraId);
      const cam = displayCameras.find((c) => normalizeCamId(c.id) === normId);
      return {
        ...raw,
        longitude: cam ? cam.longitude : raw.longitude,
        latitude: cam ? cam.latitude : raw.latitude
      };
    }
    return null;
  }, [trajectory, displayCameras]);

  // Center/fly on detection if provided
  useEffect(() => {
    if (mapRef.current && selectedDetection) {
      const normId = normalizeCamId(selectedDetection.cameraId);
      const cam = displayCameras.find((c) => normalizeCamId(c.id) === normId);
      const targetLng = cam ? cam.longitude : selectedDetection.longitude;
      const targetLat = cam ? cam.latitude : selectedDetection.latitude;
      mapRef.current.flyTo({
        center: [targetLng, targetLat],
        zoom: 15.5,
        duration: 900
      });
    } else if (mapRef.current && selectedCamera) {
      const normId = normalizeCamId(selectedCamera.id);
      const cam = displayCameras.find((c) => normalizeCamId(c.id) === normId);
      const targetLng = cam ? cam.longitude : selectedCamera.longitude;
      const targetLat = cam ? cam.latitude : selectedCamera.latitude;
      mapRef.current.flyTo({
        center: [targetLng, targetLat],
        zoom: 15.5,
        duration: 900
      });
    }
  }, [selectedDetection, selectedCamera, displayCameras]);

  // Auto-fit bounds when multiple coordinates are given (e.g. camera network or trajectory)
  useEffect(() => {
    if (!mapRef.current || !autoFitCoords || autoFitCoords.length <= 1) return;
    const map = mapRef.current;

    const doFit = () => {
      try {
        const bounds = new maplibregl.LngLatBounds();
        autoFitCoords.forEach(([lat, lng]) => {
          if (!isNaN(lat) && !isNaN(lng)) {
            bounds.extend([lng, lat]);
          }
        });
        if (!bounds.isEmpty()) {
          map.fitBounds(bounds, {
            padding: 80,
            maxZoom: 15.5,
            duration: 900
          });
        }
      } catch (err) {
        console.warn('fitBounds error:', err);
      }
    };

    if (map.loaded()) {
      doFit();
    } else {
      map.once('load', doFit);
    }
  }, [autoFitCoords]);

  // Convert [lat, lng] center prop to [lng, lat] GeoJSON center for MapLibre
  const initialCenter: [number, number] = [center[1], center[0]];

  return (
    <div
      className={`netra-maplibre-container ${className}`}
      style={{ height, ...style }}
    >
      {/* Mapcn Map Component with OpenFreeMap Liberty & Globe Projection */}
      <MapcnMap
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

        {/* ------------------------------------------------------------- */}
        {/* Camera Node Pins                                              */}
        {/* ------------------------------------------------------------- */}
        {displayCameras.map((cam) => {
          const normCamId = normalizeCamId(cam.id);
          const isObserved = observedCameraIds.has(normCamId);
          const isLatest = latestCameraId === normCamId;
          const isSelected =
            normalizeCamId(selectedCamera?.id) === normCamId ||
            normalizeCamId(popupCamera?.id) === normCamId;
          const seqIndex = cameraSequenceMap.get(normCamId);

          if (!cam || typeof cam.longitude !== 'number' || typeof cam.latitude !== 'number' || isNaN(cam.longitude) || isNaN(cam.latitude)) {
            return null;
          }

          return (
            <MapMarker
              key={cam.id}
              longitude={cam.longitude}
              latitude={cam.latitude}
              onClick={() => {
                setPopupCamera(cam);
                setPopupDetection(null);
                onSelectCamera?.(cam);
              }}
            >
              <MarkerContent>
                <div
                  className={`netra-cam-marker ${isObserved ? 'observed' : ''} ${isLatest ? 'latest-seen' : ''} ${isSelected ? 'selected' : ''}`}
                  title={`${cam.id}: ${cam.name}`}
                >
                  <div className="netra-cam-pin">
                    <span className="material-symbols-outlined">videocam</span>
                    <span className={`netra-cam-status-dot ${cam.status || 'online'}`} />
                    {seqIndex !== undefined && (
                      <span className="netra-cam-seq-badge">{seqIndex + 1}</span>
                    )}
                  </div>
                  <div className="netra-cam-label">{cam.id}</div>
                </div>
              </MarkerContent>
              <MarkerTooltip offset={18}>
                <div style={{ fontFamily: 'JetBrains Mono', fontSize: '11px', fontWeight: 700 }}>
                  <div style={{ color: '#00C8FF' }}>{cam.id}</div>
                  <div style={{ color: '#f8fafc', fontWeight: 500, fontSize: '10px' }}>{cam.name}</div>
                  <div style={{ color: cam.status === 'online' ? '#4ade80' : '#f87171', fontSize: '9.5px', textTransform: 'uppercase' }}>
                    ● {cam.status || 'online'}
                  </div>
                </div>
              </MarkerTooltip>
            </MapMarker>
          );
        })}

        {/* ------------------------------------------------------------- */}
        {/* Verified Trajectory Path Polyline                             */}
        {/* ------------------------------------------------------------- */}
        {trajectoryCoordinates.length >= 2 && (
          <MapRoute
            id="netra-verified-trajectory"
            coordinates={trajectoryCoordinates}
            color="#00C8FF"
            width={4}
            opacity={0.92}
          />
        )}

        {/* ------------------------------------------------------------- */}
        {/* Trajectory Vehicle Sightings Pins                             */}
        {/* ------------------------------------------------------------- */}
        {trajectory?.detections &&
          trajectory.detections.map((det, idx) => {
            const isLast = idx === trajectory.detections.length - 1;
            const normDetId = normalizeCamId(det.cameraId);
            const isSelected = normalizeCamId(selectedDetection?.cameraId) === normDetId;
            const cam = displayCameras.find((c) => normalizeCamId(c.id) === normDetId);
            const lng = cam ? cam.longitude : det.longitude;
            const lat = cam ? cam.latitude : det.latitude;

            if (typeof lng !== 'number' || typeof lat !== 'number' || isNaN(lng) || isNaN(lat)) {
              return null;
            }

            return (
              <MapMarker
                key={`det-${det.cameraId}-${idx}`}
                longitude={lng}
                latitude={lat}
                onClick={() => {
                  const resolvedDet = { ...det, longitude: lng, latitude: lat };
                  setPopupDetection(resolvedDet);
                  setPopupCamera(null);
                  onSelectDetection?.(resolvedDet);
                }}
              >
                <MarkerContent>
                  <div
                    style={{
                      transform: 'translate(-50%, -50%)',
                      display: 'flex',
                      flexDirection: 'column',
                      alignItems: 'center',
                      cursor: 'pointer',
                      zIndex: isLast ? 40 : 25
                    }}
                  >
                    <div
                      style={{
                        padding: '2px 6px',
                        borderRadius: '4px',
                        background: isLast ? '#ea580c' : '#0284c7',
                        border: `2px solid ${isSelected ? '#ffffff' : 'rgba(255,255,255,0.8)'}`,
                        boxShadow: isLast
                          ? '0 0 16px rgba(234, 88, 12, 0.8), 0 4px 10px rgba(0,0,0,0.5)'
                          : '0 0 10px rgba(2, 132, 199, 0.6)',
                        color: '#ffffff',
                        fontSize: '10px',
                        fontWeight: 800,
                        fontFamily: 'JetBrains Mono',
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px'
                      }}
                    >
                      <span className="material-symbols-outlined" style={{ fontSize: '13px' }}>
                        directions_car
                      </span>
                      <span>#{idx + 1}</span>
                    </div>
                  </div>
                </MarkerContent>
              </MapMarker>
            );
          })}

        {/* ------------------------------------------------------------- */}
        {/* Predicted Exit Corridors (When enabled)                       */}
        {/* ------------------------------------------------------------- */}
        {showPredictedRoutes && latestDetection && (
          <>
            <MapRoute
              id="predicted-exit-north"
              coordinates={[
                [latestDetection.longitude, latestDetection.latitude],
                [latestDetection.longitude + 0.0038, latestDetection.latitude + 0.0042]
              ]}
              color="#f59e0b"
              width={3}
              opacity={0.85}
              dashArray={[4, 3]}
            />
            <MapMarker
              longitude={latestDetection.longitude + 0.0038}
              latitude={latestDetection.latitude + 0.0042}
            >
              <MarkerContent>
                <div className="netra-egress-badge" style={{ borderColor: '#f59e0b', color: '#f59e0b' }}>
                  <span>NORTH ARTERY</span>
                  <span className="netra-egress-pct">45%</span>
                </div>
              </MarkerContent>
            </MapMarker>

            <MapRoute
              id="predicted-exit-east"
              coordinates={[
                [latestDetection.longitude, latestDetection.latitude],
                [latestDetection.longitude + 0.0045, latestDetection.latitude - 0.0028]
              ]}
              color="#38bdf8"
              width={3}
              opacity={0.8}
              dashArray={[4, 3]}
            />
            <MapMarker
              longitude={latestDetection.longitude + 0.0045}
              latitude={latestDetection.latitude - 0.0028}
            >
              <MarkerContent>
                <div className="netra-egress-badge" style={{ borderColor: '#38bdf8', color: '#38bdf8' }}>
                  <span>EAST HIGHWAY</span>
                  <span className="netra-egress-pct">35%</span>
                </div>
              </MarkerContent>
            </MapMarker>
          </>
        )}

        {/* ------------------------------------------------------------- */}
        {/* Interactive Camera Telemetry Popup                            */}
        {/* ------------------------------------------------------------- */}
        {popupCamera && (
          <MapPopup
            longitude={popupCamera.longitude}
            latitude={popupCamera.latitude}
            onClose={() => setPopupCamera(null)}
            offset={24}
          >
            <div style={{ minWidth: '220px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                <strong style={{ fontFamily: 'JetBrains Mono', color: '#00C8FF', fontSize: '13px' }}>
                  {popupCamera.id}
                </strong>
                <span
                  style={{
                    fontSize: '9.5px',
                    fontWeight: 700,
                    padding: '2px 6px',
                    borderRadius: '9999px',
                    background: popupCamera.status === 'online' ? 'rgba(74, 222, 128, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                    color: popupCamera.status === 'online' ? '#4ade80' : '#f87171',
                    border: `1px solid ${popupCamera.status === 'online' ? 'rgba(74, 222, 128, 0.4)' : 'rgba(239, 68, 68, 0.4)'}`,
                    textTransform: 'uppercase'
                  }}
                >
                  {popupCamera.status || 'online'}
                </span>
              </div>
              <div style={{ fontSize: '12px', fontWeight: 600, color: '#f8fafc', marginBottom: '6px' }}>
                {popupCamera.name}
              </div>
              <div style={{ fontSize: '11px', color: '#9DB0C9', display: 'flex', flexDirection: 'column', gap: '3px' }}>
                <div>Road: <span style={{ color: '#e2e8f0' }}>{popupCamera.roadName || popupCamera.road_name || 'Corridor Node'}</span></div>
                <div>Location: <span style={{ color: '#e2e8f0' }}>{popupCamera.locationName || 'Coimbatore Grid'}</span></div>
                <div>Coordinates: <span style={{ color: '#38bdf8', fontFamily: 'monospace' }}>{popupCamera.latitude.toFixed(4)}°N, {popupCamera.longitude.toFixed(4)}°E</span></div>
                {popupCamera.speedLimitKmh && (
                  <div>Speed Limit: <span style={{ color: '#e2e8f0' }}>{popupCamera.speedLimitKmh} km/h</span></div>
                )}
                {popupCamera.speedAvg && (
                  <div>Avg Corridor Speed: <span style={{ color: '#4ade80' }}>{popupCamera.speedAvg}</span></div>
                )}
                {popupCamera.vehicleCount !== undefined && (
                  <div>Total Ingested Vehicles: <span style={{ color: '#f59e0b', fontWeight: 700 }}>{popupCamera.vehicleCount}</span></div>
                )}
              </div>
            </div>
          </MapPopup>
        )}

        {/* ------------------------------------------------------------- */}
        {/* Interactive Detection Popup                                   */}
        {/* ------------------------------------------------------------- */}
        {popupDetection && (
          <MapPopup
            longitude={popupDetection.longitude}
            latitude={popupDetection.latitude}
            onClose={() => setPopupDetection(null)}
            offset={20}
          >
            <div style={{ minWidth: '200px' }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', marginBottom: '6px' }}>
                <strong style={{ fontFamily: 'JetBrains Mono', color: '#ff7a1a', fontSize: '13px' }}>
                  {popupDetection.plate || 'TARGET DETECTED'}
                </strong>
                <span style={{ fontSize: '10px', color: '#9DB0C9', fontFamily: 'JetBrains Mono' }}>
                  {popupDetection.timestamp}
                </span>
              </div>
              <div style={{ fontSize: '11.5px', color: '#EAF2FF', marginBottom: '4px' }}>
                Sensor: <strong style={{ color: '#00C8FF' }}>{popupDetection.cameraId}</strong>
              </div>
              <div style={{ fontSize: '11px', color: '#9DB0C9', display: 'flex', flexDirection: 'column', gap: '2px' }}>
                <div>Vehicle Type: <span style={{ color: '#38bdf8', textTransform: 'uppercase' }}>{popupDetection.vehicleType || 'Vehicle'}</span></div>
                <div>Confidence: <span style={{ color: '#22c55e', fontWeight: 700 }}>{(popupDetection.confidence * 100).toFixed(1)}%</span></div>
                {popupDetection.speed && (
                  <div>Instantaneous Speed: <span style={{ color: '#e2e8f0' }}>{popupDetection.speed}</span></div>
                )}
              </div>
            </div>
          </MapPopup>
        )}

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

          {/* Toggle predicted routes button */}
          {trajectory && (
            <div className="mapcn-control-group">
              <button
                type="button"
                className={`mapcn-control-button ${showPredictedRoutes ? 'active' : ''}`}
                title="Toggle Predicted Corridors"
                onClick={() => onTogglePredictedRoutes?.(!showPredictedRoutes)}
                aria-label="Toggle predicted corridors"
              >
                <span className="material-symbols-outlined" style={{ fontSize: '18px', color: showPredictedRoutes ? '#f59e0b' : '#94a3b8' }}>
                  alt_route
                </span>
              </button>
            </div>
          )}
        </MapControls>

        {/* Floating Route Legend & Telemetry HUD */}
        {trajectory && (
          <div className="netra-map-legend">
            <div className="netra-legend-header">
              <span className="netra-legend-title">CORRIDOR RE-ID</span>
              <span style={{ fontSize: '9.5px', color: '#9DB0C9', fontFamily: 'JetBrains Mono' }}>
                {trajectory.plate}
              </span>
            </div>
            <div className="netra-legend-row">
              <div className="netra-legend-line" style={{ background: '#00C8FF' }} />
              <span>Verified Trajectory Path</span>
            </div>
            {showPredictedRoutes && (
              <div className="netra-legend-row">
                <div className="netra-legend-line dashed" style={{ color: '#f59e0b' }} />
                <span>Predicted Exit Corridors</span>
              </div>
            )}
            <div className="netra-legend-row">
              <div className="netra-legend-dot" style={{ background: '#22c55e' }} />
              <span>Active Sensor Node ({cameras.length})</span>
            </div>
            <div className="netra-legend-row">
              <div className="netra-legend-dot" style={{ background: '#ea580c' }} />
              <span>Latest Verified Checkpoint</span>
            </div>
          </div>
        )}

        {/* Bottom Telemetry HUD Bar (Coordinates & Basemap) */}
        <div className="netra-map-bottom-bar">
          <div className="netra-hud-badge">
            <span className="netra-hud-badge-label">COORDINATES</span>
            <span>{telemetry.lat.toFixed(4)}° N, {telemetry.lng.toFixed(4)}° E</span>
            <span style={{ color: 'rgba(255,255,255,0.2)' }}>|</span>
            <span className="netra-hud-badge-label">ZOOM</span>
            <span>{telemetry.zoom}</span>
            <span style={{ color: 'rgba(255,255,255,0.2)' }}>|</span>
            <span className="netra-hud-badge-label">NODES</span>
            <span>{cameras.length} CAMERAS</span>
            <span style={{ color: 'rgba(255,255,255,0.2)' }}>|</span>
            <span className="netra-hud-badge-label">STYLE</span>
            <span>{BASEMAP_STYLES[activeStyleKey].name}</span>
          </div>
        </div>
      </MapcnMap>
    </div>
  );
};

export default MapLibreTrackingMap;
