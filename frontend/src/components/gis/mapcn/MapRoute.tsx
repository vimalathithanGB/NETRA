import React, {
  useId,
  useMemo,
  useEffect,
  useRef,
  useCallback,
  ReactNode
} from 'react';
import * as maplibregl from 'maplibre-gl';
import { useMap, RouteContext, useMapRoute, RouteAnchor } from './MapContext';

export interface MapRouteProps {
  id?: string;
  /** Route coordinates as [longitude, latitude] GeoJSON coordinate pairs */
  coordinates: [number, number][];
  color?: string;
  width?: number;
  opacity?: number;
  dashArray?: [number, number];
  progress?: number;
  active?: boolean;
  activeColor?: string;
  activeWidth?: number;
  activeOpacity?: number;
  activeDashArray?: [number, number];
  beforeId?: string;
  onClick?: () => void;
  interactive?: boolean;
  children?: ReactNode;
}

function resolveBeforeId(map: maplibregl.Map, beforeId: string | undefined): string | undefined {
  return beforeId && map.getLayer(beforeId) ? beforeId : undefined;
}

export const MapRoute: React.FC<MapRouteProps> = ({
  id: propId,
  coordinates = [],
  color = '#0284c7',
  width = 4,
  opacity = 0.85,
  dashArray,
  progress,
  active = false,
  activeColor,
  activeWidth,
  activeOpacity,
  activeDashArray,
  beforeId,
  onClick,
  interactive = true,
  children
}) => {
  const { map, isLoaded } = useMap();
  const autoId = useId();
  const id = propId || autoId.replace(/[^a-zA-Z0-9_-]/g, '_');
  const sourceId = `mapcn-route-src-${id}`;
  const layerId = `mapcn-route-lyr-${id}`;
  const [ready, setReady] = React.useState(false);

  const resolvedColor = active ? (activeColor || color) : color;
  const resolvedWidth = active ? (activeWidth || width) : width;
  const resolvedOpacity = active ? (activeOpacity || opacity) : opacity;
  const resolvedDashArray = active ? (activeDashArray || dashArray) : dashArray;

  const childLayersRef = useRef<string[]>([]);
  const registerLayer = useCallback((childLayerId: string) => {
    childLayersRef.current = [...childLayersRef.current, childLayerId];
    return () => {
      childLayersRef.current = childLayersRef.current.filter((entry) => entry !== childLayerId);
    };
  }, []);

  const pointAt = useCallback(
    (at: RouteAnchor) => {
      if (!coordinates || coordinates.length === 0) return null;
      if (at === 'start') return coordinates[0];
      if (at === 'end') return coordinates[coordinates.length - 1];
      if (typeof at === 'number') {
        const idx = Math.min(Math.max(0, Math.floor(at * (coordinates.length - 1))), coordinates.length - 1);
        return coordinates[idx];
      }
      return null;
    },
    [coordinates]
  );

  useEffect(() => {
    if (!isLoaded || !map) return;

    try {
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: {
              type: 'LineString',
              coordinates: coordinates.length >= 2 ? coordinates : []
            }
          }
        });
      }

      if (!map.getLayer(layerId)) {
        map.addLayer(
          {
            id: layerId,
            type: 'line',
            source: sourceId,
            layout: { 'line-join': 'round', 'line-cap': 'round' },
            paint: {
              'line-color': resolvedColor,
              'line-width': resolvedWidth,
              'line-opacity': resolvedOpacity,
              ...(resolvedDashArray && { 'line-dasharray': resolvedDashArray })
            }
          },
          resolveBeforeId(map, beforeId)
        );
      }

      setReady(true);
    } catch (e) {
      console.warn('MapRoute addLayer error:', e);
    }

    return () => {
      setReady(false);
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch (_) {}
    };
  }, [isLoaded, map]);

  // Update line geometry when coordinates change
  useEffect(() => {
    if (!isLoaded || !map) return;
    const src = map.getSource(sourceId) as maplibregl.GeoJSONSource;
    if (src) {
      src.setData({
        type: 'Feature',
        properties: {},
        geometry: {
          type: 'LineString',
          coordinates: coordinates.length >= 2 ? coordinates : []
        }
      });
    }
  }, [isLoaded, map, coordinates, sourceId]);

  // Update styles
  useEffect(() => {
    if (!isLoaded || !map || !map.getLayer(layerId)) return;
    try {
      map.setPaintProperty(layerId, 'line-color', resolvedColor);
      map.setPaintProperty(layerId, 'line-width', resolvedWidth);
      map.setPaintProperty(layerId, 'line-opacity', resolvedOpacity);
      if (resolvedDashArray) {
        map.setPaintProperty(layerId, 'line-dasharray', resolvedDashArray);
      }
    } catch (_) {}
  }, [isLoaded, map, layerId, resolvedColor, resolvedWidth, resolvedOpacity, resolvedDashArray]);

  // Click interaction
  useEffect(() => {
    if (!isLoaded || !map || !interactive) return;
    const handleClick = () => onClick?.();
    map.on('click', layerId, handleClick);
    return () => {
      map.off('click', layerId, handleClick);
    };
  }, [isLoaded, map, layerId, onClick, interactive]);

  const contextValue = useMemo(
    () => ({
      id,
      ready,
      coordinates,
      traveled: [],
      progress,
      color: resolvedColor,
      width: resolvedWidth,
      opacity: resolvedOpacity,
      dashArray: resolvedDashArray,
      beforeId,
      pointAt,
      registerLayer
    }),
    [id, ready, coordinates, progress, resolvedColor, resolvedWidth, resolvedOpacity, resolvedDashArray, beforeId, pointAt, registerLayer]
  );

  return (
    <RouteContext.Provider value={contextValue}>
      {children}
    </RouteContext.Provider>
  );
};

export interface RouteProgressProps {
  color?: string;
  width?: number;
  opacity?: number;
  dashArray?: [number, number];
}

export const RouteProgress: React.FC<RouteProgressProps> = ({ color, width, opacity, dashArray }) => {
  const { map } = useMap();
  const route = useMapRoute();
  const sourceId = `mapcn-prog-src-${route.id}`;
  const layerId = `mapcn-prog-lyr-${route.id}`;

  const resolvedColor = color || route.color;
  const resolvedWidth = width || route.width;
  const resolvedOpacity = opacity || route.opacity;

  useEffect(() => {
    if (!route.ready || !map) return;

    try {
      if (!map.getSource(sourceId)) {
        map.addSource(sourceId, {
          type: 'geojson',
          data: {
            type: 'Feature',
            properties: {},
            geometry: { type: 'LineString', coordinates: route.traveled }
          }
        });
      }

      if (!map.getLayer(layerId)) {
        map.addLayer({
          id: layerId,
          type: 'line',
          source: sourceId,
          layout: { 'line-join': 'round', 'line-cap': 'round' },
          paint: {
            'line-color': resolvedColor,
            'line-width': resolvedWidth,
            'line-opacity': resolvedOpacity,
            ...(dashArray && { 'line-dasharray': dashArray })
          }
        });
      }
    } catch (_) {}

    return () => {
      try {
        if (map.getLayer(layerId)) map.removeLayer(layerId);
        if (map.getSource(sourceId)) map.removeSource(sourceId);
      } catch (_) {}
    };
  }, [route.ready, map]);

  return null;
};

export default MapRoute;
