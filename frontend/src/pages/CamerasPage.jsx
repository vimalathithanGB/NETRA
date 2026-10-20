import React, { useState, useEffect } from 'react';
import { getCameras } from '../services/gisService';

export default function CamerasPage() {
  const [selectedCorridor, setSelectedCorridor] = useState('All Corridors');
  const [camList, setCamList] = useState([]);
  const [activeCam, setActiveCam] = useState(null);
  const [isLoading, setIsLoading] = useState(true);

  // Fetch verified camera records from PostgreSQL via FastAPI backend
  useEffect(() => {
    getCameras()
      .then((data) => {
        if (data && data.length > 0) {
          const mapped = data.map((c) => ({
            id: c.id,
            name: c.name || `Camera ${c.id}`,
            location: c.locationName || c.location_name || c.name || `Node ${c.id}`,
            roadName: c.roadName || c.road_name || 'Corridor Link',
            fps: c.fps || 60,
            status: c.status === 'online' ? 'Active' : c.status === 'warning' ? 'Degraded' : 'Offline',
            latency: '< 10ms',
            edgeModel: 'NETRA-YOLO-v11',
            speedLimitKmh: c.speedLimitKmh || c.speed_limit_kmh || 40,
            latitude: c.latitude,
            longitude: c.longitude,
            vehicleCount: c.vehicleCount ?? 0,
            lastDetection: c.lastDetection || 'Active'
          }));
          setCamList(mapped);
          setActiveCam(mapped[0]);
        }
        setIsLoading(false);
      })
      .catch((err) => {
        console.warn('Cameras load exception:', err);
        setIsLoading(false);
      });
  }, []);

  // Compute dynamic corridor filters from real camera records
  const uniqueCorridors = [
    'All Corridors',
    ...Array.from(new Set(camList.map((c) => c.roadName).filter(Boolean)))
  ];

  const filteredCameras = selectedCorridor === 'All Corridors'
    ? camList
    : camList.filter((c) => c.roadName === selectedCorridor);

  return (
    <div style={{ padding: '1.5rem 2rem' }}>
      {/* Title Bar */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '1.25rem', flexWrap: 'wrap', gap: '1rem' }}>
        <div>
          <div style={{ fontSize: '11px', fontWeight: 700, textTransform: 'uppercase', color: '#00C8FF', letterSpacing: '0.08em' }}>
            Optical Surveillance Network
          </div>
          <h1 style={{ fontSize: '22px', fontWeight: 800, color: '#EAF2FF', margin: 0 }}>
            Live Camera Feeds &amp; Node Matrix
          </h1>
          <p style={{ fontSize: '12.5px', color: '#9DB0C9', margin: '3px 0 0 0' }}>
            Multi-corridor real-time video surveillance feeds with automated vehicle detection overlays
          </p>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
          <select
            value={selectedCorridor}
            onChange={(e) => setSelectedCorridor(e.target.value)}
            style={{
              padding: '7px 14px',
              borderRadius: '8px',
              border: '1px solid rgba(0, 200, 255, 0.25)',
              fontSize: '12px',
              backgroundColor: '#0D1B2D',
              color: '#EAF2FF',
              fontWeight: 600,
              outline: 'none'
            }}
          >
            {uniqueCorridors.map((corridor) => (
              <option key={corridor} value={corridor} style={{ backgroundColor: '#071426', color: '#EAF2FF' }}>
                {corridor}
              </option>
            ))}
          </select>

          <span style={{
            display: 'flex',
            alignItems: 'center',
            gap: '6px',
            backgroundColor: 'rgba(0, 200, 255, 0.12)',
            color: '#00C8FF',
            border: '1px solid rgba(0, 200, 255, 0.3)',
            padding: '6px 12px',
            borderRadius: '8px',
            fontSize: '11.5px',
            fontWeight: 700
          }}>
            <span style={{ width: '6px', height: '6px', borderRadius: '9999px', backgroundColor: '#00C8FF' }} className="animate-pulse-subtle" />
            <span>{camList.length} Active Feeds</span>
          </span>
        </div>
      </div>

      {isLoading ? (
        <div style={{
          backgroundColor: '#0D1B2D',
          borderRadius: '12px',
          border: '1px solid rgba(0, 200, 255, 0.15)',
          padding: '3rem',
          textAlign: 'center',
          color: '#9DB0C9'
        }}>
          Connecting to NETRA Video Matrix &amp; Camera Records...
        </div>
      ) : activeCam ? (
        /* Grid: Main Selected Video Stream + Camera List */
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(12, 1fr)', gap: '1.25rem' }}>
          {/* Left 8 Cols: Main Active Feed Preview */}
          <div style={{
            gridColumn: 'span 8',
            backgroundColor: '#0D1B2D',
            borderRadius: '12px',
            border: '1px solid rgba(0, 200, 255, 0.2)',
            overflow: 'hidden',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)'
          }}>
            {/* Feed Header */}
            <div style={{
              padding: '12px 16px',
              backgroundColor: '#050D1B',
              borderBottom: '1px solid rgba(0, 200, 255, 0.15)',
              color: '#EAF2FF',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '12px'
            }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                <span style={{ width: '7px', height: '7px', borderRadius: '9999px', backgroundColor: '#ef4444' }} className="animate-pulse-subtle" />
                <strong style={{ fontFamily: 'var(--font-mono)', color: '#00C8FF' }}>{activeCam.id}</strong>
                <span style={{ color: '#9DB0C9' }}>•</span>
                <span style={{ color: '#EAF2FF' }}>{activeCam.location}</span>
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '12px', fontSize: '11px', color: '#9DB0C9' }}>
                <span>FPS: <strong style={{ color: '#4ade80' }}>{activeCam.fps}</strong></span>
                <span>Limit: <strong style={{ color: '#00C8FF' }}>{activeCam.speedLimitKmh} km/h</strong></span>
                <span style={{ backgroundColor: 'rgba(0, 200, 255, 0.12)', border: '1px solid rgba(0, 200, 255, 0.25)', padding: '2px 8px', borderRadius: '4px', color: '#00C8FF' }}>
                  {activeCam.edgeModel}
                </span>
              </div>
            </div>

            {/* Live Camera Canvas with HUD Overlays */}
            {(() => {
              const cid = (activeCam.id || '').toUpperCase().replace('-', '_');
              let streamUrl = null;
              if (cid.includes('CAM_01') || cid.includes('CAM_001')) streamUrl = '/api/v1/video-testing/jobs/JOB-CAM01-155508/video';
              else if (cid.includes('CAM_02') || cid.includes('CAM_002')) streamUrl = '/api/v1/video-testing/jobs/JOB-CAM02-155602/video';
              else if (cid.includes('CAM_03') || cid.includes('CAM_003')) streamUrl = '/api/v1/video-testing/jobs/JOB-CAM03-155532/video';

              return (
                <div style={{
                  position: 'relative',
                  height: '420px',
                  backgroundColor: '#071426',
                  overflow: 'hidden'
                }}>
                  {streamUrl ? (
                    <video
                      key={streamUrl}
                      autoPlay
                      loop
                      muted
                      playsInline
                      controls
                      style={{ width: '100%', height: '100%', objectFit: 'contain', backgroundColor: '#050c18' }}
                      src={streamUrl}
                    />
                  ) : (
                    <div style={{
                      width: '100%',
                      height: '100%',
                      backgroundImage: `url('https://lh3.googleusercontent.com/aida-public/AB6AXuDocl6ay--j8pqhOmgC9HCjTlFmbxdsck5CVgGzxg7wplMwgxTZTRHrMjvXgL30117PMsVWFTADJrFtAwELPQB8rlYvc6rN3MybElQcwXdXQ6duazVfOzZ2ClifjYbMrh7N1EV5BoOSMzwTzUSog2sVwrsw6K-5oaWPFqBa2pjIpcj6CNzp1wZNmf7WuGo3SgiZBdkiAM1FbyMO2EGpB8toMnaf7_H6YRYV2OQPB9tFdh961ZmwEbeoww')`,
                      backgroundSize: 'cover',
                      backgroundPosition: 'center',
                      position: 'relative'
                    }}>
                      <div style={{ position: 'absolute', inset: 0, backgroundColor: 'rgba(7, 20, 38, 0.45)' }} />
                    </div>
                  )}

                  {/* Top HUD Overlay */}
                  <div style={{
                    position: 'absolute',
                    top: '12px',
                    left: '12px',
                    backgroundColor: 'rgba(5, 13, 27, 0.9)',
                    backdropFilter: 'blur(6px)',
                    padding: '6px 12px',
                    borderRadius: '6px',
                    border: '1px solid rgba(0, 200, 255, 0.35)',
                    color: '#EAF2FF',
                    fontSize: '11px',
                    fontFamily: 'var(--font-mono)',
                    pointerEvents: 'none'
                  }}>
                    <div>REC ● LIVE OPTICAL STREAM</div>
                    <div style={{ color: '#00C8FF', fontSize: '10px' }}>
                      NODE: {activeCam.id} | CORRIDOR: {activeCam.roadName}
                    </div>
                  </div>

                  {/* Bottom Real-time Stream Status */}
                  <div style={{
                    position: 'absolute',
                    bottom: '12px',
                    left: '12px',
                    right: '12px',
                    backgroundColor: 'rgba(5, 13, 27, 0.9)',
                    backdropFilter: 'blur(6px)',
                    padding: '8px 12px',
                    borderRadius: '6px',
                    border: '1px solid rgba(0, 200, 255, 0.3)',
                    color: '#EAF2FF',
                    fontSize: '11px',
                    fontFamily: 'var(--font-mono)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    flexWrap: 'wrap',
                    gap: '8px',
                    pointerEvents: 'none'
                  }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                      <span style={{ width: '8px', height: '8px', borderRadius: '9999px', backgroundColor: '#22c55e' }} className="animate-pulse-subtle" />
                      <span>{streamUrl ? `LIVE INFERENCE ACTIVE ON NODE ${activeCam.id}` : `STREAM READY FOR NODE ${activeCam.id}`} ({activeCam.roadName})</span>
                    </div>
                    <div style={{ color: '#00C8FF', fontSize: '10.5px' }}>
                      COORDS: {activeCam.latitude?.toFixed(4)}°N, {activeCam.longitude?.toFixed(4)}°E
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Camera Metadata Telemetry Strip */}
            <div style={{
              padding: '12px 16px',
              backgroundColor: '#071426',
              borderTop: '1px solid rgba(0, 200, 255, 0.15)',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'space-between',
              fontSize: '12px',
              color: '#9DB0C9',
              flexWrap: 'wrap',
              gap: '8px'
            }}>
              <div>
                <strong style={{ color: '#EAF2FF' }}>Road Corridor:</strong> {activeCam.roadName}
              </div>
              <div>
                <strong style={{ color: '#EAF2FF' }}>Speed Limit:</strong> {activeCam.speedLimitKmh} km/h
              </div>
              <div>
                <strong style={{ color: '#EAF2FF' }}>Optical Status:</strong> <span style={{ color: '#4ade80', fontWeight: 700 }}>{activeCam.status}</span>
              </div>
            </div>
          </div>

          {/* Right 4 Cols: Real Backend Camera Matrix List */}
          <div style={{
            gridColumn: 'span 4',
            backgroundColor: '#0D1B2D',
            borderRadius: '12px',
            border: '1px solid rgba(0, 200, 255, 0.2)',
            padding: '1rem',
            boxShadow: '0 8px 24px rgba(0, 0, 0, 0.4)'
          }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: '10px' }}>
              <div style={{ fontSize: '13px', fontWeight: 700, color: '#EAF2FF' }}>
                Select Active Camera Node
              </div>
              <span style={{ fontSize: '11px', color: '#9DB0C9' }}>
                {filteredCameras.length} Nodes
              </span>
            </div>

            <div style={{ display: 'flex', flexDirection: 'column', gap: '8px', maxHeight: '460px', overflowY: 'auto' }}>
              {filteredCameras.map((node) => {
                const isSelected = activeCam && activeCam.id === node.id;
                return (
                  <div
                    key={node.id}
                    onClick={() => setActiveCam(node)}
                    style={{
                      padding: '10px 12px',
                      borderRadius: '8px',
                      border: isSelected ? '1px solid #00C8FF' : '1px solid rgba(0, 200, 255, 0.15)',
                      backgroundColor: isSelected ? 'rgba(22, 139, 255, 0.18)' : '#071426',
                      boxShadow: isSelected ? '0 0 14px rgba(0, 200, 255, 0.2)' : 'none',
                      cursor: 'pointer',
                      transition: 'all 0.15s ease'
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                      <span style={{ fontFamily: 'var(--font-mono)', fontWeight: 700, fontSize: '12px', color: isSelected ? '#00C8FF' : '#EAF2FF' }}>
                        {node.id}
                      </span>
                      <span style={{
                        fontSize: '10px',
                        fontWeight: 700,
                        color: node.status === 'Active' ? '#4ade80' : '#facc15',
                        backgroundColor: node.status === 'Active' ? 'rgba(74, 222, 128, 0.15)' : 'rgba(250, 204, 21, 0.15)',
                        border: `1px solid ${node.status === 'Active' ? 'rgba(74, 222, 128, 0.3)' : 'rgba(250, 204, 21, 0.3)'}`,
                        padding: '1px 6px',
                        borderRadius: '4px'
                      }}>
                        {node.status}
                      </span>
                    </div>
                    <div style={{ fontSize: '11px', color: '#EAF2FF', marginTop: '3px' }}>
                      {node.location}
                    </div>
                    <div style={{ fontSize: '10.5px', color: '#9DB0C9', marginTop: '2px' }}>
                      Corridor: {node.roadName}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      ) : (
        <div style={{
          backgroundColor: '#0D1B2D',
          borderRadius: '12px',
          border: '1px solid rgba(0, 200, 255, 0.15)',
          padding: '3rem',
          textAlign: 'center',
          color: '#9DB0C9'
        }}>
          No active camera nodes found in grid database.
        </div>
      )}
    </div>
  );
}
