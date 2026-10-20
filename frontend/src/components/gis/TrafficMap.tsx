import React from 'react';
import { MapLibreTrackingMap, MapLibreTrackingMapProps } from './MapLibreTrackingMap';

export interface TrafficMapProps extends MapLibreTrackingMapProps {
  tileLayerType?: 'standard' | 'satellite' | 'dark';
  showResetButton?: boolean;
  minZoom?: number;
  maxZoom?: number;
  children?: React.ReactNode;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
}

/**
 * NETRA TrafficMap — Powered by MapLibre GL JS & OpenFreeMap
 * Google Maps-inspired 2D Street Map with God's Eye View Tactical Operations HUD.
 */
export const TrafficMap: React.FC<TrafficMapProps> = ({
  center = [11.0183, 76.9580],
  zoom = 14,
  height = '100%',
  autoFitCoords,
  className = '',
  style = {},
  cameras = [],
  trajectory = null,
  selectedDetection = null,
  onSelectDetection,
  selectedCamera = null,
  onSelectCamera,
  showPredictedRoutes = true,
  onTogglePredictedRoutes,
  onMapClick
}) => {
  return (
    <MapLibreTrackingMap
      center={center}
      zoom={zoom}
      height={height}
      autoFitCoords={autoFitCoords}
      className={className}
      style={style}
      cameras={cameras}
      trajectory={trajectory}
      selectedDetection={selectedDetection}
      onSelectDetection={onSelectDetection}
      selectedCamera={selectedCamera}
      onSelectCamera={onSelectCamera}
      showPredictedRoutes={showPredictedRoutes}
      onTogglePredictedRoutes={onTogglePredictedRoutes}
      onMapClick={onMapClick}
    />
  );
};

export default TrafficMap;
