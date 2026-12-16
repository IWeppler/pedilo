"use client";

import "leaflet/dist/leaflet.css";

import type { MapPoint } from "@pedilo/web-utils";
import L from "leaflet";
import { useEffect, useRef } from "react";

/** Se puede cambiar de proveedor sin tocar el código (lo pide la política de OpenStreetMap). */
const TILES = process.env.NEXT_PUBLIC_MAP_TILES_URL || "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
/** Menos que esto no es mover el mapa: es el redondeo al acercar o alejar. */
const MOVED_PX = 3;

export interface MapView {
  center: MapPoint;
  zoom: number;
}

/**
 * Mapa de OpenStreetMap (ADR 0081). `view` lo lleva a un lugar cada vez que cambia; `onMove` avisa
 * solo cuando lo mueve la persona. Con `interactive` en false queda quieto: se puede desplazar la
 * página por encima sin mover nada. Usa `window`, así que se carga con `ssr: false`.
 */
export default function MapCanvas({
  view,
  interactive,
  onMove,
  onFail,
}: {
  view: MapView;
  interactive: boolean;
  onMove: (center: MapPoint) => void;
  onFail: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<L.Map | null>(null);
  /** Último centro conocido, puesto por código o ya avisado. */
  const last = useRef<MapPoint>(view.center);
  const handlers = useRef({ onMove, onFail });
  useEffect(() => {
    handlers.current = { onMove, onFail };
  });

  useEffect(() => {
    // Acercar siempre hacia el centro: ahí está el pin y no se tiene que correr.
    const m = L.map(box.current!, { zoomControl: false, scrollWheelZoom: "center", touchZoom: "center", doubleClickZoom: "center", boxZoom: false });
    m.attributionControl.setPrefix(false);
    L.tileLayer(TILES, {
      maxZoom: 19,
      attribution: '© <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>',
    })
      .on("tileerror", () => handlers.current.onFail())
      .addTo(m);
    m.on("moveend", () => {
      if (m.latLngToContainerPoint(last.current).distanceTo(m.getSize().divideBy(2)) < MOVED_PX) return;
      const { lat, lng } = m.getCenter();
      last.current = { lat, lng };
      handlers.current.onMove(last.current);
    });
    map.current = m;
    const resize = new ResizeObserver(() => m.invalidateSize({ pan: false }));
    resize.observe(box.current!);
    return () => {
      resize.disconnect();
      m.remove();
      map.current = null;
    };
  }, []);

  useEffect(() => {
    last.current = view.center;
    map.current?.setView(view.center, view.zoom, { animate: false });
  }, [view]);

  useEffect(() => {
    const m = map.current;
    if (!m || !interactive) return;
    const zoom = L.control.zoom({ zoomInTitle: "Acercar", zoomOutTitle: "Alejar" }).addTo(m);
    return () => void zoom.remove();
  }, [interactive]);

  useEffect(() => {
    const m = map.current;
    if (!m) return;
    for (const h of [m.dragging, m.scrollWheelZoom, m.touchZoom, m.doubleClickZoom, m.keyboard]) {
      if (interactive) h.enable();
      else h.disable();
    }
  }, [interactive]);

  return (
    <div
      ref={box}
      className="size-full"
      role="group"
      aria-label={interactive ? "Mapa: movelo con las flechas hasta que el pin quede en tu puerta" : "Mapa con la ubicación del local"}
    />
  );
}
