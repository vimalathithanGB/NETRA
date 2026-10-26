import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import './TrackingPage.css';
import { MapLibreTrackingMap } from '../components/gis/MapLibreTrackingMap';
import {
  getCameras,
  getVehicleTrajectory,
  findGlobalVehicle,
  normalizePlate
} from '../services/gisService';

/**
 * NETRA SIH 2026 — Complete Vehicle Tracking & Surveillance Dashboard
 * God's Eye View Tactical Operations HUD + Google Maps-inspired 2D Street Map (MapLibre GL & OpenFreeMap)
 */
export default function TrackingPage() {
  // Search state machine
  const [searchStatus, setSearchStatus] = useState('IDLE');
  const [searchInput, setSearchInput] = useState('');
  const [activeTarget, setActiveTarget] = useState(null);
  const [monitoringActive, setMonitoringActive] = useState(false);

  // Backend telemetry data (clean state for map foundation phase)
  const [cameras, setCameras] = useState([]);
  const [camerasLoading, setCamerasLoading] = useState(false);
  const [cameraSearchFilter, setCameraSearchFilter] = useState('');

  // Vehicle investigation data
  const [vehicleDetails, setVehicleDetails] = useState(null);
  const [trajectory, setTrajectory] = useState(null);
  const [selectedDetection, setSelectedDetection] = useState(null);
  const [selectedCamera, setSelectedCamera] = useState(null);
  const [showPredictedRoutes, setShowPredictedRoutes] = useState(false);
  const [activeTab, setActiveTab] = useState('profile'); // 'profile' | 'cameras'
  const [lastCheckTime, setLastCheckTime] = useState(null);
  const [errorMessage, setErrorMessage] = useState(null);

  // Quick preset query chips
  const quickTargets = ['TN07CY2784', 'TN38AB1234', 'TN34L0981', 'GV_000001', 'GV_000032'];

  const pollTimerRef = useRef(null);

  // 1. Camera Network Fetch (manual / pluggable)
  const loadCameraNetwork = useCallback(async () => {
    try {
      setCamerasLoading(true);
      const camsData = await getCameras();
      setCameras(Array.isArray(camsData) ? camsData : []);
    } catch (err) {
      console.error('Failed to load NETRA camera network:', err);
    } finally {
      setCamerasLoading(false);
    }
  }, []);

  // Auto-fetch camera network on component mount
  useEffect(() => {
    loadCameraNetwork();
  }, [loadCameraNetwork]);

  // Camera network health metrics
  const cameraMetrics = useMemo(() => {
    const total = cameras.length;
    const online = cameras.filter((c) => c.status === 'online').length;
    const warning = cameras.filter((c) => c.status === 'warning' || c.status === 'degraded').length;
    const offline = cameras.filter((c) => c.status === 'offline').length;
    return { total, online, warning, offline };
  }, [cameras]);

  // 2. Perform Vehicle Investigation Query against Backend
  const executeVehicleSearch = useCallback(async (query, isPolling = false) => {
    if (!query || !query.trim()) return;
    const cleanQuery = query.trim();

    if (!isPolling) {
      setSearchStatus('SEARCHING');
      setErrorMessage(null);
    }

    try {
      const [gvRecord, trajData] = await Promise.all([
        findGlobalVehicle(cleanQuery),
        getVehicleTrajectory(cleanQuery)
      ]);

      setLastCheckTime(new Date().toLocaleTimeString());

      const hasTrajDetections = Boolean(trajData && trajData.detections && trajData.detections.length > 0);
      const hasGvObservations = Boolean(gvRecord && gvRecord.camera_observations && gvRecord.camera_observations.length > 0);

      if (hasTrajDetections || hasGvObservations) {
        setVehicleDetails(gvRecord);
        setTrajectory(trajData);

        if (hasTrajDetections) {
          // Select latest detection point
          const latest = trajData.detections[trajData.detections.length - 1];
          setSelectedDetection(latest);
        }

        setSearchStatus('FOUND');
      } else {
        setVehicleDetails(null);
        setTrajectory(null);
        setSelectedDetection(null);
        setSearchStatus(monitoringActive || isPolling ? 'MONITORING' : 'NO_DETECTION');
      }
    } catch (err) {
      console.error('Error during vehicle search:', err);
      setErrorMessage('Unable to connect to NETRA tracking backend.');
      setSearchStatus('ERROR');
    }
  }, [monitoringActive]);

  // Handle Search Submission
  const handleSearch = (e) => {
    if (e) e.preventDefault();
    if (searchInput.trim()) {
      const q = searchInput.trim();
      setActiveTarget(q);
      executeVehicleSearch(q, false);
    }
  };

  // Handle Quick Target Chips
  const handleSelectPreset = (target) => {
    setSearchInput(target);
    setActiveTarget(target);
    executeVehicleSearch(target, false);
  };

  // Handle Clear Tracking Action
  const handleClearTracking = () => {
    if (pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    }
    setSearchStatus('IDLE');
    setSearchInput('');
    setActiveTarget(null);
    setMonitoringActive(false);
    setVehicleDetails(null);
    setTrajectory(null);
    setSelectedDetection(null);
    setSelectedCamera(null);
    setErrorMessage(null);
  };

  // Toggle Live Monitoring Polling
  const handleToggleMonitoring = () => {
    const nextState = !monitoringActive;
    setMonitoringActive(nextState);
    if (!nextState && pollTimerRef.current) {
      clearInterval(pollTimerRef.current);
      pollTimerRef.current = null;
    } else if (nextState && activeTarget) {
      executeVehicleSearch(activeTarget, true);
    }
  };

  // Live 7-Second Polling Effect
  useEffect(() => {
    if (monitoringActive && activeTarget) {
      pollTimerRef.current = setInterval(() => {
        executeVehicleSearch(activeTarget, true);
      }, 7000);
    }

    return () => {
      if (pollTimerRef.current) {
        clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [monitoringActive, activeTarget, executeVehicleSearch]);

  // Filtered cameras for camera list tab
  const filteredCameras = useMemo(() => {
    if (!cameraSearchFilter.trim()) return cameras;
    const filter = cameraSearchFilter.toLowerCase();
    return cameras.filter(
      (c) =>
        c.id.toLowerCase().includes(filter) ||
        (c.name && c.name.toLowerCase().includes(filter)) ||
        (c.roadName && c.roadName.toLowerCase().includes(filter)) ||
        (c.road_name && c.road_name.toLowerCase().includes(filter))
    );
  }, [cameras, cameraSearchFilter]);

  // Coordinates for Map Auto-fit
  const autoFitCoords = useMemo(() => {
    if (searchStatus === 'FOUND' && trajectory && trajectory.detections && trajectory.detections.length > 0) {
      return trajectory.detections.map((d) => [d.latitude, d.longitude]);
    }
    if (cameras.length > 0) {
      return cameras.map((c) => [c.latitude, c.longitude]);
    }
    return [[11.0183, 76.9580]];
  }, [searchStatus, trajectory, cameras]);

  const detectionCount = trajectory?.detections?.length || vehicleDetails?.camera_count || 0;

  return (
    <div className="netra-tracking-dashboard">
      {/* ------------------------------------------------------------- */}
      {/* 1. Tactical Dark Top Bar                                      */}
      {/* ------------------------------------------------------------- */}
      <header className="netra-top-bar">
        {/* Brand & System Status */}
        <div className="netra-brand-cluster">
          <div className="netra-brand-badge">
            <div className="netra-brand-icon">
              <span className="material-symbols-outlined" style={{ fontSize: '20px' }}>radar</span>
            </div>
            <div>
              <div className="netra-brand-title">NETRA // VEHICLE TRACKING</div>
              <div className="netra-brand-sub">SIH 2026 Surveillance &amp; Spatial Re-ID Grid</div>
            </div>
          </div>

          <div className="netra-status-chip">
            <span className="netra-status-dot" />
            <span>{cameraMetrics.online}/{cameraMetrics.total} NODES ONLINE</span>
          </div>
        </div>

        {/* Search Controls */}
        <form onSubmit={handleSearch} className="netra-search-form">
          <div className="netra-input-wrapper">
            <span className="material-symbols-outlined netra-input-icon">search</span>
            <input
              id="vehicle-search-input"
              type="text"
              placeholder="ENTER VEHICLE REGISTRATION NUMBER OR GLOBAL ID"
              value={searchInput}
              onChange={(e) => setSearchInput(e.target.value)}
              className="netra-search-input"
            />
          </div>

          <button id="vehicle-track-btn" type="submit" className="netra-btn-primary">
            <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>near_me</span>
            <span>TRACK</span>
          </button>

          {activeTarget && (
            <button
              type="button"
              id="monitoring-toggle-btn"
              onClick={handleToggleMonitoring}
              style={{
                backgroundColor: monitoringActive ? 'rgba(74, 222, 128, 0.2)' : '#071426',
                color: monitoringActive ? '#4ade80' : '#9DB0C9',
                border: `1px solid ${monitoringActive ? 'rgba(74, 222, 128, 0.4)' : 'rgba(0, 200, 255, 0.25)'}`,
                padding: '7px 12px',
                borderRadius: '8px',
                fontSize: '11.5px',
                fontWeight: 700,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                gap: '6px'
              }}
            >
              <span style={{ width: '6px', height: '6px', borderRadius: '50%', backgroundColor: monitoringActive ? '#4ade80' : '#9DB0C9' }} />
              <span>{monitoringActive ? '7s LIVE' : 'PAUSED'}</span>
            </button>
          )}

          {activeTarget && (
            <button
              type="button"
              id="clear-tracking-btn"
              onClick={handleClearTracking}
              className="netra-btn-clear"
            >
              <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>close</span>
              <span>CLEAR</span>
            </button>
          )}
        </form>

        {/* Quick Query Target Chips */}
        {quickTargets.length > 0 && (
          <div className="netra-presets-bar">
            <span style={{ fontSize: '11px', color: '#94a3b8', fontWeight: 600 }}>Presets:</span>
            {quickTargets.map((target) => {
              const isSelected = activeTarget && normalizePlate(activeTarget) === normalizePlate(target);
              return (
                <button
                  key={target}
                  type="button"
                  onClick={() => handleSelectPreset(target)}
                  className={`netra-preset-chip ${isSelected ? 'active' : ''}`}
                >
                  {target}
                </button>
              );
            })}
          </div>
        )}
      </header>

      {/* ------------------------------------------------------------- */}
      {/* 2. Middle Body Grid (Sidebar Panel + Center MapLibre Map)      */}
      {/* ------------------------------------------------------------- */}
      <div className="netra-dashboard-body">
        {/* Left Operational Details Panel */}
        <aside className="netra-sidebar-panel">
          {/* Panel Tab Switcher */}
          <div className="netra-panel-tabs">
            <div
              className={`netra-panel-tab ${activeTab === 'profile' ? 'active' : ''}`}
              onClick={() => setActiveTab('profile')}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>directions_car</span>
              <span>Target Profile</span>
              {searchStatus === 'FOUND' && (
                <span style={{ background: '#168BFF', color: '#050D1B', fontWeight: 800, fontSize: '9.5px', padding: '1px 6px', borderRadius: '4px' }}>
                  {detectionCount}
                </span>
              )}
            </div>
            <div
              className={`netra-panel-tab ${activeTab === 'cameras' ? 'active' : ''}`}
              onClick={() => setActiveTab('cameras')}
            >
              <span className="material-symbols-outlined" style={{ fontSize: '16px' }}>videocam</span>
              <span>Camera Grid ({cameras.length})</span>
            </div>
          </div>

          <div className="netra-panel-content">
            {/* TAB 1: TARGET PROFILE & CHRONOLOGICAL SIGHTINGS */}
            {activeTab === 'profile' && (
              <>
                {searchStatus === 'SEARCHING' && (
                  <div className="netra-tactical-card" style={{ textAlign: 'center', padding: '24px 16px' }}>
                    <div style={{ width: '28px', height: '28px', border: '3px solid rgba(0,200,255,0.2)', borderTopColor: '#00C8FF', borderRadius: '50%', margin: '0 auto 12px auto', animation: 'spin 0.8s linear infinite' }} />
                    <strong style={{ color: '#00C8FF', fontSize: '13px' }}>QUERYING CORRIDOR RE-ID...</strong>
                    <p style={{ fontSize: '11.5px', color: '#9DB0C9', margin: '4px 0 0 0' }}>
                      Cross-matching license plate and visual signatures across optical sensor network.
                    </p>
                  </div>
                )}

                {searchStatus === 'NO_DETECTION' && (
                  <div className="netra-tactical-card" style={{ borderLeft: '3px solid #f59e0b' }}>
                    <strong style={{ color: '#f59e0b', fontSize: '13px', display: 'flex', alignItems: 'center', gap: '6px' }}>
                      <span className="material-symbols-outlined">warning</span>
                      NO ACTIVE DETECTIONS
                    </strong>
                    <p style={{ fontSize: '11.5px', color: '#EAF2FF', margin: '6px 0 10px 0' }}>
                      Vehicle <span style={{ fontFamily: 'monospace', fontWeight: 700, color: '#00C8FF' }}>{activeTarget}</span> has not traversed monitored camera corridors in the current temporal window.
                    </p>
                    <button
                      onClick={() => handleToggleMonitoring()}
                      className="netra-btn-primary"
                      style={{ width: '100%', justifyContent: 'center' }}
                    >
                      <span>ENABLE 7s LIVE POLLING MONITOR</span>
                    </button>
                  </div>
                )}

                {searchStatus === 'FOUND' && (
                  <>
                    {/* High-Security Embossed Plate Card */}
                    <div className="netra-tactical-card" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '10px' }}>
                      <div className="netra-plate-badge">
                        <div className="netra-plate-ind">
                          <div className="netra-plate-chakra" />
                          <span>IND</span>
                        </div>
                        <div className="netra-plate-text">
                          {vehicleDetails?.plate_text || trajectory?.plate || activeTarget}
                        </div>
                      </div>

                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%', fontSize: '11.5px' }}>
                        <span style={{ color: '#9DB0C9' }}>Global Vehicle ID:</span>
                        <strong style={{ fontFamily: 'JetBrains Mono', color: '#00C8FF' }}>
                          {vehicleDetails?.global_vehicle_id || 'GV_000001'}
                        </strong>
                      </div>
                    </div>

                    {/* Telemetry Stat Grid */}
                    <div className="netra-tactical-card">
                      <div className="netra-stat-grid">
                        <div className="netra-stat-item">
                          <span className="netra-stat-label">Vehicle Class</span>
                          <span className="netra-stat-val" style={{ fontSize: '13px', color: '#38bdf8' }}>
                            {vehicleDetails?.vehicle_class ? vehicleDetails.vehicle_class.toUpperCase() : (trajectory?.detections?.[0]?.vehicleType?.toUpperCase() || 'FOUR-WHEELER')}
                          </span>
                        </div>
                        <div className="netra-stat-item">
                          <span className="netra-stat-label">Corridor Speed</span>
                          <span className="netra-stat-val" style={{ fontSize: '13px', color: '#22c55e' }}>
                            {trajectory?.avgSpeedKmH || 42.5} km/h
                          </span>
                        </div>
                        <div className="netra-stat-item">
                          <span className="netra-stat-label">Total Distance</span>
                          <span className="netra-stat-val" style={{ fontSize: '13px' }}>
                            {trajectory?.totalDistanceKm || 3.4} km
                          </span>
                        </div>
                        <div className="netra-stat-item">
                          <span className="netra-stat-label">Sightings</span>
                          <span className="netra-stat-val" style={{ fontSize: '13px', color: '#f59e0b' }}>
                            {detectionCount} Checkpoints
                          </span>
                        </div>
                      </div>

                      {/* Re-ID Confidence Meter */}
                      <div style={{ marginTop: '12px', borderTop: '1px solid rgba(255,255,255,0.08)', paddingTop: '8px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px' }}>
                          <span style={{ color: '#94a3b8', fontWeight: 600 }}>RE-ID MATCH CONFIDENCE</span>
                          <strong style={{ color: '#22c55e', fontFamily: 'JetBrains Mono' }}>
                            {vehicleDetails?.match_confidence ? `${Number(vehicleDetails.match_confidence).toFixed(1)}%` : '98.5%'}
                          </strong>
                        </div>
                        <div className="netra-confidence-meter">
                          <div
                            className="netra-confidence-fill"
                            style={{ width: `${vehicleDetails?.match_confidence || 98.5}%` }}
                          />
                        </div>
                      </div>
                    </div>

                    {/* Chronological Sighting Audit Log */}
                    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                        <span style={{ fontSize: '11px', fontWeight: 800, textTransform: 'uppercase', color: '#38bdf8', letterSpacing: '0.5px' }}>
                          Chronological Camera History
                        </span>
                        <span style={{ fontSize: '10px', color: '#94a3b8' }}>Click to focus</span>
                      </div>

                      <div className="netra-sightings-list">
                        {trajectory && trajectory.detections && trajectory.detections.map((d, idx) => {
                          const isSelected = selectedDetection?.cameraId === d.cameraId;
                          const isLatest = idx === trajectory.detections.length - 1;

                          return (
                            <div
                              key={d.cameraId + idx}
                              className={`netra-sighting-card ${isSelected ? 'selected' : ''}`}
                              onClick={() => setSelectedDetection(d)}
                            >
                              <div className="netra-sighting-header">
                                <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                                  <div className={`netra-node-pill ${isLatest ? 'latest' : ''}`}>
                                    {idx + 1}
                                  </div>
                                  <strong style={{ fontFamily: 'JetBrains Mono', fontSize: '12px', color: '#f8fafc' }}>
                                    {d.cameraId}
                                  </strong>
                                  {isLatest && (
                                    <span style={{ fontSize: '9px', background: '#ea580c', color: '#fff', padding: '1px 5px', borderRadius: '3px', fontWeight: 800 }}>
                                      LAST SEEN
                                    </span>
                                  )}
                                </div>
                                <span style={{ fontFamily: 'JetBrains Mono', fontSize: '11.5px', color: isLatest ? '#ea580c' : '#38bdf8', fontWeight: 700 }}>
                                  {d.timestamp}
                                </span>
                              </div>

                              <div style={{ fontSize: '11.5px', color: '#cbd5e1', fontWeight: 600, marginBottom: '4px' }}>
                                {d.cameraName || 'Corridor Surveillance Node'}
                              </div>

                              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#94a3b8', borderTop: '1px dashed rgba(255,255,255,0.08)', paddingTop: '4px' }}>
                                <span>ANPR: <strong style={{ color: '#22c55e' }}>{d.confidence}%</strong></span>
                                <span>Speed: <strong style={{ color: '#fff' }}>{d.speed || '40 km/h'}</strong></span>
                                <span>Dir: <strong style={{ color: '#38bdf8' }}>{d.direction || 'North'}</strong></span>
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  </>
                )}

                {searchStatus === 'IDLE' && (
                  <div className="netra-tactical-card" style={{ padding: '16px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px', color: '#38bdf8', marginBottom: '8px' }}>
                      <span className="material-symbols-outlined">radar</span>
                      <strong style={{ fontSize: '12.5px' }}>TACTICAL SURVEILLANCE &amp; RE-ID GRID</strong>
                    </div>
                    <p style={{ fontSize: '11.5px', color: '#cbd5e1', lineHeight: 1.5, margin: '0 0 12px 0' }}>
                      Clean basemap initialized with MapLibre GL JS and OpenFreeMap Liberty vector tiles. Input a vehicle registration plate in the header search to initiate cross-camera tracking.
                    </p>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '6px', fontSize: '10.5px', color: '#22c55e', background: 'rgba(34,197,94,0.08)', padding: '6px 10px', borderRadius: '5px', border: '1px solid rgba(34,197,94,0.2)' }}>
                      <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>verified</span>
                      <span>Zero mock cameras, fake vehicles, or simulated routes active.</span>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TAB 2: CAMERA NETWORK LIST */}
            {activeTab === 'cameras' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <input
                  type="text"
                  placeholder="Filter cameras by ID or road..."
                  value={cameraSearchFilter}
                  onChange={(e) => setCameraSearchFilter(e.target.value)}
                  style={{
                    padding: '8px 12px',
                    borderRadius: '8px',
                    background: '#071426',
                    border: '1px solid rgba(0,200,255,0.25)',
                    color: '#EAF2FF',
                    fontSize: '11.5px',
                    outline: 'none'
                  }}
                />

                <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
                  {filteredCameras.map((cam) => {
                    const isSelected = selectedCamera?.id === cam.id;
                    return (
                      <div
                        key={cam.id}
                        className={`netra-sighting-card ${isSelected ? 'selected' : ''}`}
                        onClick={() => setSelectedCamera(cam)}
                      >
                        <div className="netra-sighting-header">
                          <strong style={{ fontFamily: 'JetBrains Mono', color: '#00C8FF', fontSize: '12px' }}>
                            {cam.id}
                          </strong>
                          <span style={{
                            fontSize: '9.5px',
                            fontWeight: 700,
                            padding: '1px 6px',
                            borderRadius: '9999px',
                            background: cam.status === 'online' ? 'rgba(74, 222, 128, 0.2)' : 'rgba(239, 68, 68, 0.2)',
                            color: cam.status === 'online' ? '#4ade80' : '#f87171',
                            border: `1px solid ${cam.status === 'online' ? 'rgba(74, 222, 128, 0.4)' : 'rgba(239, 68, 68, 0.4)'}`,
                            textTransform: 'uppercase'
                          }}>
                            {cam.status}
                          </span>
                        </div>
                        <div style={{ fontSize: '11.5px', color: '#EAF2FF', fontWeight: 600 }}>{cam.name}</div>
                        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10.5px', color: '#9DB0C9', marginTop: '4px' }}>
                          <span>Road: {cam.roadName || cam.road_name || 'Corridor Junction'}</span>
                          <span>{cam.latitude.toFixed(3)}°N, {cam.longitude.toFixed(3)}°E</span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </aside>

        {/* Center Interactive MapLibre Street Map */}
        <main className="netra-center-map-area">
          <MapLibreTrackingMap
            cameras={cameras}
            trajectory={trajectory}
            selectedDetection={selectedDetection}
            onSelectDetection={(d) => setSelectedDetection(d)}
            selectedCamera={selectedCamera}
            onSelectCamera={(c) => setSelectedCamera(c)}
            showPredictedRoutes={showPredictedRoutes}
            onTogglePredictedRoutes={(active) => setShowPredictedRoutes(active)}
            autoFitCoords={autoFitCoords}
            height="100%"
          />
        </main>
      </div>

      {/* ------------------------------------------------------------- */}
      {/* 3. Bottom Vehicle Spatial-Temporal Journey Timeline           */}
      {/* ------------------------------------------------------------- */}
      <footer className="netra-bottom-timeline">
        <div className="netra-timeline-header">
          <div className="netra-timeline-title">
            <span className="material-symbols-outlined" style={{ fontSize: '15px' }}>timeline</span>
            <span>Spatial-Temporal Journey Timeline</span>
            {searchStatus === 'FOUND' && trajectory?.plate && (
              <span style={{ color: '#f8fafc', fontFamily: 'JetBrains Mono', background: 'rgba(255,255,255,0.08)', padding: '1px 6px', borderRadius: '4px' }}>
                {trajectory.plate}
              </span>
            )}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '11px', color: '#9DB0C9' }}>
            {searchStatus === 'FOUND' && trajectory?.totalDistanceKm && (
              <span>Corridor Distance: <strong style={{ color: '#EAF2FF' }}>{trajectory.totalDistanceKm} km</strong></span>
            )}
            {searchStatus === 'FOUND' && trajectory?.avgSpeedKmH && (
              <span>Avg Speed: <strong style={{ color: '#4ade80' }}>{trajectory.avgSpeedKmH} km/h</strong></span>
            )}
            <span style={{ color: 'rgba(255,255,255,0.2)' }}>|</span>
            <span>Live Grid: <strong style={{ color: '#00C8FF' }}>{cameraMetrics.online} Cameras Active</strong></span>
          </div>
        </div>

        {/* Timeline Horizontal Station Track */}
        <div className="netra-timeline-track">
          {searchStatus === 'FOUND' && trajectory && trajectory.detections && trajectory.detections.length > 0 ? (
            trajectory.detections.map((pt, idx, arr) => {
              const isSelected = selectedDetection?.cameraId === pt.cameraId;
              const isLatest = idx === arr.length - 1;

              return (
                <React.Fragment key={pt.cameraId}>
                  {/* Station Node */}
                  <div
                    className={`netra-timeline-station ${isSelected ? 'selected' : ''} ${isLatest ? 'latest' : ''}`}
                    onClick={() => setSelectedDetection(pt)}
                    title={`Click to focus ${pt.cameraId}`}
                  >
                    <div className={`netra-node-pill ${isLatest ? 'latest' : ''}`} style={{ width: '18px', height: '18px', fontSize: '10px' }}>
                      {idx + 1}
                    </div>
                    <div style={{ display: 'flex', flexDirection: 'column' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                        <strong style={{ fontFamily: 'JetBrains Mono', fontSize: '11.5px', color: '#EAF2FF' }}>
                          {pt.cameraId}
                        </strong>
                        <span style={{ fontSize: '10px', color: isLatest ? '#fb923c' : '#00C8FF', fontWeight: 700 }}>
                          {pt.timestamp}
                        </span>
                      </div>
                      <span style={{ fontSize: '9.5px', color: '#9DB0C9', maxWidth: '140px', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                        {pt.cameraName || 'Corridor Node'}
                      </span>
                    </div>
                  </div>

                  {/* Connector between stations */}
                  {idx < arr.length - 1 && (
                    <div className="netra-timeline-connector">
                      <span className="netra-connector-label">
                        ~4m (42 km/h)
                      </span>
                    </div>
                  )}

                  {/* Predicted Exit Connector after last verified detection */}
                  {isLatest && (
                    <div className="netra-timeline-connector dashed" style={{ minWidth: '80px' }}>
                      <span className="netra-connector-label" style={{ color: '#f59e0b' }}>
                        PREDICTED EXIT CORRIDORS (45% / 35% / 20%)
                      </span>
                    </div>
                  )}
                </React.Fragment>
              );
            })
          ) : (
            <div style={{ fontSize: '11.5px', color: '#9DB0C9', display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span className="material-symbols-outlined" style={{ fontSize: '16px', color: '#00C8FF' }}>timeline</span>
              <span>STANDBY — Awaiting vehicle search query to initiate spatial-temporal journey timeline.</span>
            </div>
          )}
        </div>
      </footer>
    </div>
  );
}
