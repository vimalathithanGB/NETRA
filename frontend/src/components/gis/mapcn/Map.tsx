import React, {
  forwardRef,
  useImperativeHandle,
  useRef,
  useState,
  useEffect,
  useMemo,
  useCallback,
  ReactNode
} from 'react';
import * as maplibregl from 'maplibre-gl';
import 'maplibre-gl/dist/maplibre-gl.css';
import './mapcn.css';
import { MapContext, Theme } from './MapContext';
import { cn } from '../../../lib/utils';

// Explicitly register local high-performance Web Worker in Vite
if (typeof window !== 'undefined') {
  if (typeof (maplibregl as any).setWorkerUrl === 'function') {
    (maplibregl as any).setWorkerUrl('/maplibre-gl-worker.mjs');
  } else if ((maplibregl as any).config) {
    (maplibregl as any).config.WORKER_URL = '/maplibre-gl-worker.mjs';
  }
}

/**
 * Free Google Maps-style Basemaps powered by OpenFreeMap & OpenStreetMap
 * Liberty: Official street map with highways, residential streets, cities, towns, villages, and POIs.
 */
export const OPENFREEMAP_STYLES = {
  liberty: 'https://tiles.openfreemap.org/styles/liberty',
  bright: 'https://tiles.openfreemap.org/styles/bright',
  positron: 'https://tiles.openfreemap.org/styles/positron'
};

export type MapStyleOption = string | maplibregl.StyleSpecification;

export type MapViewport = {
  center: [number, number]; // [lng, lat]
  zoom: number;
  bearing: number;
  pitch: number;
};

export type MapRef = maplibregl.Map;

export interface MapProps extends Omit<maplibregl.MapOptions, 'container' | 'style'> {
  children?: ReactNode;
  className?: string;
  theme?: Theme;
  styleUrl?: string;
  styles?: {
    light?: MapStyleOption;
    dark?: MapStyleOption;
  };
  /** Projection specification. Supports { type: 'globe' } or { type: 'mercator' } */
  projection?: maplibregl.ProjectionSpecification;
  viewport?: Partial<MapViewport>;
  onViewportChange?: (viewport: MapViewport) => void;
  loading?: boolean;
  onMapClick?: (coords: { lat: number; lng: number }) => void;
}

function DefaultLoader() {
  return (
    <div className="mapcn-loader">
      <div className="mapcn-loader-dots">
        <span className="mapcn-loader-dot" />
        <span className="mapcn-loader-dot" />
        <span className="mapcn-loader-dot" />
      </div>
      <span>NETRA TACTICAL MAP INITIALIZING</span>
    </div>
  );
}

function getViewport(map: maplibregl.Map): MapViewport {
  const c = map.getCenter();
  return {
    center: [c.lng, c.lat],
    zoom: map.getZoom(),
    bearing: map.getBearing(),
    pitch: map.getPitch()
  };
}

export const Map = forwardRef<MapRef, MapProps>(function Map(
  {
    children,
    className = '',
    theme = 'dark',
    styleUrl = OPENFREEMAP_STYLES.liberty,
    styles,
    projection = { type: 'globe' as any },
    viewport,
    onViewportChange,
    loading = false,
    onMapClick,
    center = [76.9580, 11.0183], // [lng, lat] default Coimbatore, India
    zoom = 13,
    ...props
  },
  ref
) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [mapInstance, setMapInstance] = useState<maplibregl.Map | null>(null);
  const [isLoaded, setIsLoaded] = useState(false);
  const [isStyleLoaded, setIsStyleLoaded] = useState(false);
  const [currentProjection, setCurrentProjection] = useState<'globe' | 'mercator'>(
    projection?.type === 'mercator' ? 'mercator' : 'globe'
  );

  const onViewportChangeRef = useRef(onViewportChange);
  onViewportChangeRef.current = onViewportChange;

  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;

  const currentProjectionRef = useRef<'globe' | 'mercator'>(currentProjection);
  currentProjectionRef.current = currentProjection;

  const prevStyleRef = useRef<MapStyleOption | undefined>(undefined);

  const resolvedStyle = useMemo(() => {
    if (styles) {
      return theme === 'dark' ? (styles.dark || styles.light) : styles.light;
    }
    return styleUrl;
  }, [styles, theme, styleUrl]);

  // Expose map instance to parent via ref
  useImperativeHandle(ref, () => mapInstance as maplibregl.Map, [mapInstance]);

  // Toggle or set projection
  const handleSetProjection = useCallback((proj: 'globe' | 'mercator') => {
    setCurrentProjection(proj);
    if (mapInstance && typeof (mapInstance as any).setProjection === 'function') {
      try {
        (mapInstance as any).setProjection({ type: proj });
      } catch (err) {
        console.warn('Failed to set MapLibre projection:', err);
      }
    }
  }, [mapInstance]);

  // Initialize MapLibre
  useEffect(() => {
    if (!containerRef.current) return;

    const initialCenter = viewport?.center || (Array.isArray(center) ? center : [76.9580, 11.0183]);
    const initialZoom = viewport?.zoom !== undefined ? viewport.zoom : zoom;

    const mapOptions: maplibregl.MapOptions = {
      container: containerRef.current,
      style: resolvedStyle,
      center: initialCenter as [number, number],
      zoom: initialZoom,
      bearing: viewport?.bearing || 0,
      pitch: viewport?.pitch || 0,
      renderWorldCopies: false,
      attributionControl: {
        compact: true
      },
      ...props
    };

    // Apply globe projection if supported
    if (currentProjection === 'globe') {
      (mapOptions as any).projection = { type: 'globe' };
    }

    const map = new maplibregl.Map(mapOptions);

    const onStyleLoad = () => {
      setIsStyleLoaded(true);
      // Ensure projection is preserved after style loads
      if (typeof (map as any).setProjection === 'function') {
        try {
          (map as any).setProjection({ type: currentProjectionRef.current });
        } catch (_) {}
      }
    };

    const onLoad = () => {
      setIsLoaded(true);
      map.resize();
    };

    const onMove = () => {
      if (onViewportChangeRef.current) {
        onViewportChangeRef.current(getViewport(map));
      }
    };

    const onClick = (e: maplibregl.MapMouseEvent) => {
      if (onMapClickRef.current) {
        onMapClickRef.current({ lat: e.lngLat.lat, lng: e.lngLat.lng });
      }
    };

    map.on('style.load', onStyleLoad);
    map.on('load', onLoad);
    map.on('move', onMove);
    map.on('click', onClick);

    setMapInstance(map);

    // Responsive ResizeObserver to ensure map canvas updates when layout or sidebar changes
    const resizeObserver = new ResizeObserver(() => {
      if (map) {
        map.resize();
      }
    });
    if (containerRef.current) {
      resizeObserver.observe(containerRef.current);
    }

    return () => {
      resizeObserver.disconnect();
      map.off('style.load', onStyleLoad);
      map.off('load', onLoad);
      map.off('move', onMove);
      map.off('click', onClick);
      map.remove();
      setIsLoaded(false);
      setIsStyleLoaded(false);
      setMapInstance(null);
    };
  }, []);

  // Update style if resolvedStyle changes after mount (avoid redundant initial setStyle
  // and reset isStyleLoaded so MapRoute re-attaches layers after the new style loads).
  useEffect(() => {
    if (!mapInstance || !resolvedStyle) return;
    if (prevStyleRef.current === undefined) {
      prevStyleRef.current = resolvedStyle;
      return;
    }
    if (prevStyleRef.current === resolvedStyle) return;
    prevStyleRef.current = resolvedStyle;
    try {
      setIsStyleLoaded(false);
      mapInstance.setStyle(resolvedStyle, { diff: false });
    } catch (e) {
      console.warn('Error updating map style:', e);
    }
  }, [mapInstance, resolvedStyle]);

  const contextValue = useMemo(
    () => ({
      map: mapInstance,
      isLoaded: isLoaded && isStyleLoaded,
      resolvedTheme: theme,
      projectionType: currentProjection,
      setProjectionType: handleSetProjection
    }),
    [mapInstance, isLoaded, isStyleLoaded, theme, currentProjection, handleSetProjection]
  );

  return (
    <MapContext.Provider value={contextValue}>
      <div
        ref={containerRef}
        className={cn('mapcn-container', className)}
        data-theme={theme}
      >
        {(!isLoaded || loading) && <DefaultLoader />}
        {mapInstance && children}
      </div>
    </MapContext.Provider>
  );
});

export default Map;
