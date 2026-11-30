"use client";

import React, { useEffect, useRef } from "react";
import type LType from "leaflet";

export interface MapMarkerItem {
  id: string;
  lat: number;
  lng: number;
  label: string;
  tone?: "customer" | "worker" | "worker-off";
}

interface MapViewProps {
  center: [number, number];
  zoom?: number;
  markers?: MapMarkerItem[];
  selectable?: boolean;
  onSelectLocation?: (lat: number, lng: number) => void;
  heightClass?: string;
}

export function MapView({
  center,
  zoom = 14,
  markers = [],
  selectable = false,
  onSelectLocation,
  heightClass = "h-64",
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<LType.Map | null>(null);
  const layerGroupRef = useRef<LType.LayerGroup | null>(null);

  useEffect(() => {
    let mounted = true;

    async function initMap() {
      if (!containerRef.current || mapRef.current) return;
      const L = (await import("leaflet")).default;
      // Inject Leaflet CSS once via CDN/local stylesheet if not already loaded
      if (!document.getElementById("leaflet-css-link")) {
        const link = document.createElement("link");
        link.id = "leaflet-css-link";
        link.rel = "stylesheet";
        link.href = "https://unpkg.com/leaflet@1.9.4/dist/leaflet.css";
        document.head.appendChild(link);
      }

      if (!mounted || !containerRef.current) return;
      const map = L.map(containerRef.current, { zoomControl: true }).setView(center, zoom);
      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: "&copy; OpenStreetMap contributors",
        maxZoom: 19,
      }).addTo(map);

      const group = L.layerGroup().addTo(map);
      mapRef.current = map;
      layerGroupRef.current = group;

      if (selectable && onSelectLocation) {
        map.on("click", (e: LType.LeafletMouseEvent) => {
          onSelectLocation(
            Math.round(e.latlng.lat * 100000) / 100000,
            Math.round(e.latlng.lng * 100000) / 100000
          );
        });
      }
    }

    initMap();
    return () => {
      mounted = false;
      if (mapRef.current) {
        mapRef.current.remove();
        mapRef.current = null;
        layerGroupRef.current = null;
      }
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    async function syncMarkers() {
      if (!mapRef.current || !layerGroupRef.current) return;
      const L = (await import("leaflet")).default;
      const group = layerGroupRef.current;
      group.clearLayers();

      for (const m of markers) {
        const bg =
          m.tone === "customer"
            ? "#111827"
            : m.tone === "worker-off"
            ? "#64748B"
            : "#16A34A";
        const badge = m.tone === "customer" ? "🏠" : "🛠️";

        const icon = L.divIcon({
          className: "hunar-map-pin",
          html: `<div style="background:${bg};color:white;border:2px solid #FBBF24;border-radius:9999px;width:32px;height:32px;display:flex;align-items:center;justify-content:center;box-shadow:0 3px 10px rgba(0,0,0,0.3);font-size:15px;">${badge}</div>`,
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        });

        L.marker([m.lat, m.lng], { icon }).bindPopup(m.label).addTo(group);
      }
      mapRef.current.setView(center, mapRef.current.getZoom(), { animate: true });
    }
    syncMarkers();
  }, [center, markers]);

  return (
    <div className={`relative w-full ${heightClass} rounded-2xl overflow-hidden border border-slate-200 bg-slate-100`}>
      <div ref={containerRef} className="w-full h-full" />
      {selectable && (
        <div className="pointer-events-none absolute bottom-2 left-2 z-[400] rounded-lg bg-white/90 px-2.5 py-1 text-xs font-medium text-slate-700 shadow">
          Tap anywhere on map to adjust pin
        </div>
      )}
    </div>
  );
}
