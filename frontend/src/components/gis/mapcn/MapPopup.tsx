import React, { useMemo, useEffect, useRef, ReactNode } from 'react';
import { createPortal } from 'react-dom';
import * as maplibregl from 'maplibre-gl';
import { useMap } from './MapContext';
import { cn } from '../../../lib/utils';
import './mapcn.css';

export interface MapPopupProps {
  longitude: number;
  latitude: number;
  children: ReactNode;
  className?: string;
  closeButton?: boolean;
  onClose?: () => void;
  offset?: number | [number, number];
}

export const MapPopup: React.FC<MapPopupProps> = ({
  longitude,
  latitude,
  children,
  className = '',
  closeButton = true,
  onClose,
  offset = 16
}) => {
  const { map } = useMap();
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  const container = useMemo(() => document.createElement('div'), []);

  const popup = useMemo(() => {
    return new maplibregl.Popup({
      offset: offset as any,
      closeButton: false,
      closeOnClick: false
    })
      .setMaxWidth('none')
      .setLngLat([longitude, latitude]);
  }, []);

  useEffect(() => {
    if (!map) return;
    const handleClose = () => onCloseRef.current?.();
    popup.on('close', handleClose);
    popup.setDOMContent(container);
    popup.addTo(map);

    return () => {
      popup.off('close', handleClose);
      if (popup.isOpen()) {
        popup.remove();
      }
    };
  }, [map]);

  useEffect(() => {
    const current = popup.getLngLat();
    if (!current || current.lng !== longitude || current.lat !== latitude) {
      popup.setLngLat([longitude, latitude]);
    }
  }, [popup, longitude, latitude]);

  const handleManualClose = () => {
    popup.remove();
    onClose?.();
  };

  return createPortal(
    <div className={cn('mapcn-popup-card', className)}>
      {closeButton && (
        <button
          type="button"
          className="mapcn-popup-close"
          onClick={handleManualClose}
          aria-label="Close popup"
        >
          ✕
        </button>
      )}
      {children}
    </div>,
    container
  );
};

export default MapPopup;
