import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useMap } from './MapContext';
import { cn } from '../../../lib/utils';
import './mapcn.css';

export interface MapControlsProps {
  position?: 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
  showZoom?: boolean;
  showCompass?: boolean;
  showProjectionToggle?: boolean;
  showLocate?: boolean;
  showFullscreen?: boolean;
  className?: string;
  onLocate?: (coords: { longitude: number; latitude: number }) => void;
  children?: React.ReactNode;
}

export const MapControls: React.FC<MapControlsProps> = ({
  position = 'bottom-right',
  showZoom = true,
  showCompass = true,
  showProjectionToggle = true,
  showLocate = true,
  showFullscreen = true,
  className = '',
  onLocate,
  children
}) => {
  const { map, projectionType, setProjectionType } = useMap();
  const [isLocating, setIsLocating] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const compassRef = useRef<SVGSVGElement>(null);

  // Sync compass rotation and pitch
  useEffect(() => {
    if (!map) return;

    const updateRotation = () => {
      if (compassRef.current) {
        const bearing = map.getBearing();
        const pitch = map.getPitch();
        compassRef.current.style.transform = `rotateX(${pitch}deg) rotateZ(${-bearing}deg)`;
      }
    };

    map.on('rotate', updateRotation);
    map.on('pitch', updateRotation);
    updateRotation();

    return () => {
      map.off('rotate', updateRotation);
      map.off('pitch', updateRotation);
    };
  }, [map]);

  const handleZoomIn = useCallback(() => {
    map?.zoomTo((map.getZoom() || 0) + 1, { duration: 300 });
  }, [map]);

  const handleZoomOut = useCallback(() => {
    map?.zoomTo((map.getZoom() || 0) - 1, { duration: 300 });
  }, [map]);

  const handleResetBearing = useCallback(() => {
    map?.resetNorthPitch({ duration: 400 });
  }, [map]);

  const handleToggleProjection = useCallback(() => {
    const next = projectionType === 'globe' ? 'mercator' : 'globe';
    setProjectionType(next);
  }, [projectionType, setProjectionType]);

  const handleLocate = useCallback(() => {
    if (!('geolocation' in navigator)) return;
    setIsLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = {
          longitude: pos.coords.longitude,
          latitude: pos.coords.latitude
        };
        map?.flyTo({
          center: [coords.longitude, coords.latitude],
          zoom: 15,
          duration: 1600
        });
        onLocate?.(coords);
        setIsLocating(false);
      },
      (err) => {
        console.warn('Geolocation failed or denied:', err);
        setIsLocating(false);
      },
      { timeout: 10000, enableHighAccuracy: true }
    );
  }, [map, onLocate]);

  useEffect(() => {
    const onFsChange = () => setIsFullscreen(Boolean(document.fullscreenElement));
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const handleFullscreen = useCallback(() => {
    const container = map?.getContainer();
    if (!container) return;

    if (!document.fullscreenElement) {
      container.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  }, [map]);

  return (
    <div className={cn('mapcn-controls', position, className)}>
      {/* Zoom Controls */}
      {showZoom && (
        <div className="mapcn-control-group">
          <button
            type="button"
            className="mapcn-control-button"
            onClick={handleZoomIn}
            title="Zoom In"
            aria-label="Zoom in"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          <button
            type="button"
            className="mapcn-control-button"
            onClick={handleZoomOut}
            title="Zoom Out"
            aria-label="Zoom out"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
        </div>
      )}

      {/* 3D Compass & Bearing Reset */}
      {showCompass && (
        <div className="mapcn-control-group">
          <button
            type="button"
            className="mapcn-control-button"
            onClick={handleResetBearing}
            title="Reset North & Pitch"
            aria-label="Reset North and Pitch"
          >
            <svg
              ref={compassRef}
              className="mapcn-compass-svg"
              viewBox="0 0 24 24"
            >
              <polygon points="12,2 16,12 12,9" fill="#ef4444" />
              <polygon points="12,2 8,12 12,9" fill="#f87171" />
              <polygon points="12,22 16,12 12,15" fill="#94a3b8" />
              <polygon points="12,22 8,12 12,15" fill="#cbd5e1" />
            </svg>
          </button>
        </div>
      )}

      {/* Globe / 2D Mercator Projection Toggle */}
      {showProjectionToggle && (
        <div className="mapcn-control-group">
          <button
            type="button"
            className={cn('mapcn-control-button', projectionType === 'globe' ? 'active' : '')}
            onClick={handleToggleProjection}
            title={projectionType === 'globe' ? 'Switch to 2D Mercator Map' : 'Switch to 3D Globe Projection'}
            aria-label="Toggle projection"
          >
            {projectionType === 'globe' ? (
              <span className="mapcn-control-badge" style={{ color: '#38bdf8' }}>3D</span>
            ) : (
              <span className="mapcn-control-badge" style={{ color: '#94a3b8' }}>2D</span>
            )}
          </button>
        </div>
      )}

      {/* Locate Me */}
      {showLocate && (
        <div className="mapcn-control-group">
          <button
            type="button"
            className="mapcn-control-button"
            onClick={handleLocate}
            disabled={isLocating}
            title="Find My Location"
            aria-label="Find my location"
          >
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="4" />
              <line x1="12" y1="2" x2="12" y2="6" />
              <line x1="12" y1="18" x2="12" y2="22" />
              <line x1="2" y1="12" x2="6" y2="12" />
              <line x1="18" y1="12" x2="22" y2="12" />
            </svg>
          </button>
        </div>
      )}

      {/* Fullscreen Toggle */}
      {showFullscreen && (
        <div className="mapcn-control-group">
          <button
            type="button"
            className="mapcn-control-button"
            onClick={handleFullscreen}
            title={isFullscreen ? 'Exit Fullscreen' : 'Enter Fullscreen'}
            aria-label="Toggle fullscreen"
          >
            {isFullscreen ? (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 3v3a2 2 0 0 1-2 2H3m18 0h-3a2 2 0 0 1-2-2V3m0 18v-3a2 2 0 0 1 2-2h3M3 16h3a2 2 0 0 1 2 2v3" />
              </svg>
            ) : (
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 3H5a2 2 0 0 0-2 2v3m18 0V5a2 2 0 0 0-2-2h-3m0 18h3a2 2 0 0 0 2-2v-3M3 16v3a2 2 0 0 0 2 2h3" />
              </svg>
            )}
          </button>
        </div>
      )}

      {/* Optional custom children */}
      {children}
    </div>
  );
};

export default MapControls;
