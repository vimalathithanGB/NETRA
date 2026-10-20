import React, { createContext, useContext } from 'react';
import type * as maplibregl from 'maplibre-gl';

export type Theme = 'light' | 'dark';

export type MapContextValue = {
  map: maplibregl.Map | null;
  isLoaded: boolean;
  resolvedTheme: Theme;
  projectionType: 'globe' | 'mercator';
  setProjectionType: (proj: 'globe' | 'mercator') => void;
};

export const MapContext = createContext<MapContextValue | null>(null);

export function useMap(): MapContextValue {
  const context = useContext(MapContext);
  if (!context) {
    throw new Error('useMap must be used within a Map component');
  }
  return context;
}

export type MarkerContextValue = {
  marker: maplibregl.Marker;
  map: maplibregl.Map | null;
};

export const MarkerContext = createContext<MarkerContextValue | null>(null);

export function useMarkerContext(): MarkerContextValue {
  const context = useContext(MarkerContext);
  if (!context) {
    throw new Error('Marker components must be used within MapMarker');
  }
  return context;
}

export type RouteAnchor = 'start' | 'end' | 'progress' | number;

export type RouteContextValue = {
  id: string;
  ready: boolean;
  coordinates: [number, number][];
  traveled: [number, number][];
  progress: number | undefined;
  color: string;
  width: number;
  opacity: number;
  dashArray: [number, number] | undefined;
  beforeId: string | undefined;
  pointAt: (at: RouteAnchor) => [number, number] | null;
  registerLayer: (layerId: string) => () => void;
};

export const RouteContext = createContext<RouteContextValue | null>(null);

export function useMapRoute(): RouteContextValue {
  const context = useContext(RouteContext);
  if (!context) {
    throw new Error('Route components must be used within MapRoute');
  }
  return context;
}
