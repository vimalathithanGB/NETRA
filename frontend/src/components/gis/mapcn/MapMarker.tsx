import React, {
  useMemo,
  useEffect,
  useRef,
  ReactNode
} from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import { useMap, MarkerContext, useMarkerContext } from './MapContext';
import { cn } from '../../../lib/utils';
import './mapcn.css';

export interface MapMarkerProps extends Omit<maplibregl.MarkerOptions, 'element'> {
  longitude: number;
  latitude: number;
  children: ReactNode;
  onClick?: (e: MouseEvent) => void;
  onMouseEnter?: (e: MouseEvent) => void;
  onMouseLeave?: (e: MouseEvent) => void;
  draggable?: boolean;
}

export const MapMarker: React.FC<MapMarkerProps> = ({
  longitude,
  latitude,
  children,
  onClick,
  onMouseEnter,
  onMouseLeave,
  draggable = false,
  ...markerOptions
}) => {
  const { map } = useMap();

  const callbacksRef = useRef({ onClick, onMouseEnter, onMouseLeave });
  callbacksRef.current = { onClick, onMouseEnter, onMouseLeave };

  const marker = useMemo(() => {
    const el = document.createElement('div');
    const markerInstance = new maplibregl.Marker({
      ...markerOptions,
      element: el,
      draggable
    }).setLngLat([longitude, latitude]);

    const handleClick = (e: MouseEvent) => callbacksRef.current.onClick?.(e);
    const handleMouseEnter = (e: MouseEvent) => callbacksRef.current.onMouseEnter?.(e);
    const handleMouseLeave = (e: MouseEvent) => callbacksRef.current.onMouseLeave?.(e);

    el.addEventListener('click', handleClick);
    el.addEventListener('mouseenter', handleMouseEnter);
    el.addEventListener('mouseleave', handleMouseLeave);

    return markerInstance;
  }, []);

  useEffect(() => {
    if (!map) return;
    marker.addTo(map);
    return () => {
      marker.remove();
    };
  }, [map]);

  useEffect(() => {
    const current = marker.getLngLat();
    if (current.lng !== longitude || current.lat !== latitude) {
      marker.setLngLat([longitude, latitude]);
    }
  }, [marker, longitude, latitude]);

  return (
    <MarkerContext.Provider value={{ marker, map }}>
      {children}
    </MarkerContext.Provider>
  );
};

export interface MarkerContentProps {
  children?: ReactNode;
  className?: string;
}

export const MarkerContent: React.FC<MarkerContentProps> = ({ children, className = '' }) => {
  const { marker } = useMarkerContext();

  return createPortal(
    <div className={cn('mapcn-marker-content', className)}>
      {children || <div style={{ width: 14, height: 14, borderRadius: '50%', backgroundColor: '#38bdf8', border: '2px solid #ffffff' }} />}
    </div>,
    marker.getElement()
  );
};

export interface MarkerTooltipProps {
  children: ReactNode;
  className?: string;
  offset?: number | [number, number];
}

export const MarkerTooltip: React.FC<MarkerTooltipProps> = ({ children, className = '', offset = 16 }) => {
  const { marker, map } = useMarkerContext();
  const container = useMemo(() => document.createElement('div'), []);

  const tooltip = useMemo(() => {
    return new maplibregl.Popup({
      offset: offset as any,
      closeOnClick: true,
      closeButton: false
    }).setMaxWidth('none');
  }, [offset]);

  useEffect(() => {
    if (!map) return;
    tooltip.setDOMContent(container);

    const onEnter = () => tooltip.setLngLat(marker.getLngLat()).addTo(map);
    const onLeave = () => tooltip.remove();

    marker.getElement()?.addEventListener('mouseenter', onEnter);
    marker.getElement()?.addEventListener('mouseleave', onLeave);

    return () => {
      marker.getElement()?.removeEventListener('mouseenter', onEnter);
      marker.getElement()?.removeEventListener('mouseleave', onLeave);
      tooltip.remove();
    };
  }, [map]);

  return createPortal(
    <div className={cn('mapcn-tooltip-card', className)}>
      {children}
    </div>,
    container
  );
};

export interface MarkerLabelProps {
  children: ReactNode;
  className?: string;
  position?: 'top' | 'bottom';
}

export const MarkerLabel: React.FC<MarkerLabelProps> = ({ children, className = '', position = 'top' }) => {
  const posStyle: React.CSSProperties = position === 'top'
    ? { position: 'absolute', bottom: '100%', left: '50%', transform: 'translateX(-50%)', marginBottom: 4 }
    : { position: 'absolute', top: '100%', left: '50%', transform: 'translateX(-50%)', marginTop: 4 };

  return (
    <div
      className={cn('mapcn-marker-label', className)}
      style={{
        ...posStyle,
        whiteSpace: 'nowrap',
        fontSize: '10.5px',
        fontWeight: 600,
        color: '#f8fafc',
        textShadow: '0 1px 3px rgba(0,0,0,0.8)'
      }}
    >
      {children}
    </div>
  );
};

export default MapMarker;
