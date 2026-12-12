import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MAP_CENTER, MAP_BOUNDS } from "../config/env";
import type { BusStop, LiveBusVehicle, MapStyle, TrafficSignalIntersection } from "../lib/types";
import { delayColor } from "../lib/core/time";
import { createDarkTileLayer } from "../lib/mapTiles";
import { MapStyleSwitcher } from "./MapStyleSwitcher";

interface MapViewProps {
  stops: BusStop[];
  vehicles: LiveBusVehicle[];
  mapStyle: MapStyle;
  showStops: boolean;
  showBuses: boolean;
  showSignals: boolean;
  selectedVehicleId: string | null;
  selectedStopId: string | null;
  routeCoords: Array<[number, number]>;
  waypoints: Array<[number, number]>;
  signals: TrafficSignalIntersection[];
  onSelectStop: (stop: BusStop) => void;
  onSelectVehicle: (vehicle: LiveBusVehicle) => void;
  onMapClick?: (lat: number, lon: number) => void;
  onMoveWaypoint?: (index: number, lat: number, lon: number) => void;
  onRemoveWaypoint?: (index: number) => void;
  mapRef: React.MutableRefObject<L.Map | null>;
}

const TILE_URLS: Record<MapStyle, string> = {
  // Ciemna = OSM przyciemnione przez createDarkTileLayer (jak stara aplikacja);
  // CARTO dark nie odpowiadało u użytkowników.
  dark: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  light: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  osm: "https://tile.openstreetmap.org/{z}/{x}/{y}.png",
  satellite:
    "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}",
};
const OSM_URL = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";

type TileMode = "primary" | "osm" | "local";

/** Lokalna siatka offline — rysowana na canvasie, gdy serwery kafli są nieosiągalne. */
class LocalGridLayer extends L.GridLayer {
  createTile(coords: L.Coords): HTMLCanvasElement {
    const tile = document.createElement("canvas");
    tile.width = 256;
    tile.height = 256;
    const ctx = tile.getContext("2d");
    if (ctx) {
      ctx.fillStyle = "#0e1626";
      ctx.fillRect(0, 0, 256, 256);
      ctx.strokeStyle = "rgba(148,163,184,0.16)";
      ctx.lineWidth = 1;
      ctx.strokeRect(0.5, 0.5, 255, 255);
      ctx.beginPath();
      ctx.moveTo(128, 0);
      ctx.lineTo(128, 256);
      ctx.moveTo(0, 128);
      ctx.lineTo(256, 128);
      ctx.stroke();
      ctx.fillStyle = "rgba(148,163,184,0.45)";
      ctx.font = "10px monospace";
      ctx.fillText(`z${coords.z} ${coords.x}/${coords.y}`, 6, 248);
    }
    return tile;
  }
}

function createLocalGridLayer(): L.GridLayer {
  return new LocalGridLayer({ attribution: "Mapa lokalna (offline)" });
}

export function MapView({
  stops,
  vehicles,
  mapStyle,
  showStops,
  showBuses,
  showSignals,
  selectedVehicleId,
  selectedStopId,
  routeCoords,
  waypoints,
  signals,
  onSelectStop,
  onSelectVehicle,
  onMapClick,
  onMoveWaypoint,
  onRemoveWaypoint,
  mapRef,
}: MapViewProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const tileRef = useRef<L.TileLayer | null>(null);
  const makeTileLayerRef = useRef<(() => L.TileLayer) | null>(null);
  const localLayerRef = useRef<L.GridLayer | null>(null);
  const tileModeRef = useRef<TileMode>("primary");
  const tileErrorsRef = useRef(0);
  const styleRef = useRef<MapStyle>(mapStyle);
  const retryTilesRef = useRef<() => void>(() => {});
  const [tileMode, setTileMode] = useState<TileMode>("primary");
  styleRef.current = mapStyle;
  const stopsLayerRef = useRef<L.LayerGroup | null>(null);
  const vehiclesLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const waypointLayerRef = useRef<L.LayerGroup | null>(null);
  const signalLayerRef = useRef<L.LayerGroup | null>(null);
  const callbacksRef = useRef({
    onSelectStop,
    onSelectVehicle,
    onMapClick,
    onMoveWaypoint,
    onRemoveWaypoint,
  });
  callbacksRef.current = {
    onSelectStop,
    onSelectVehicle,
    onMapClick,
    onMoveWaypoint,
    onRemoveWaypoint,
  };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    tileModeRef.current = "primary";
    tileErrorsRef.current = 0;
    setTileMode("primary");
    const map = L.map(containerRef.current, { preferCanvas: true, zoomControl: false }).setView(
      MAP_CENTER,
      14,
    );
    map.fitBounds(MAP_BOUNDS, { padding: [10, 10] });
    L.control.zoom({ position: "bottomright" }).addTo(map);

    const switchToLocal = () => {
      tileRef.current?.remove();
      tileRef.current = null;
      if (!localLayerRef.current) localLayerRef.current = createLocalGridLayer();
      localLayerRef.current.addTo(map);
      tileModeRef.current = "local";
      setTileMode("local");
    };
    const onTileError = () => {
      tileErrorsRef.current += 1;
      if (tileModeRef.current === "primary" && tileErrorsRef.current >= 4) {
        // Pierwszy dostawca niedostępny → próbujemy OSM.
        tileModeRef.current = "osm";
        tileErrorsRef.current = 0;
        tileRef.current?.setUrl(OSM_URL);
      } else if (tileModeRef.current === "osm" && tileErrorsRef.current >= 4) {
        // Oba dostawcy nieosiągalni → mapa lokalna (siatka), żeby mapa była widoczna.
        switchToLocal();
      }
    };
    const makeTileLayer = () => {
      const style = styleRef.current;
      const url = tileModeRef.current === "osm" ? OSM_URL : TILE_URLS[style];
      const layer =
        style === "dark" && tileModeRef.current !== "osm"
          ? createDarkTileLayer(url, { attribution: "© OpenStreetMap" })
          : L.tileLayer(url, { attribution: "© OpenStreetMap, © CARTO" });
      layer.on("tileerror", onTileError);
      return layer;
    };
    makeTileLayerRef.current = makeTileLayer;
    tileRef.current = makeTileLayer().addTo(map);
    retryTilesRef.current = () => {
      tileErrorsRef.current = 0;
      localLayerRef.current?.remove();
      localLayerRef.current = null;
      tileRef.current?.remove();
      tileRef.current = makeTileLayer().addTo(map);
      tileModeRef.current = "primary";
      setTileMode("primary");
    };
    stopsLayerRef.current = L.layerGroup().addTo(map);
    vehiclesLayerRef.current = L.layerGroup().addTo(map);
    waypointLayerRef.current = L.layerGroup().addTo(map);
    signalLayerRef.current = L.layerGroup().addTo(map);
    map.on("click", (e: L.LeafletMouseEvent) => {
      callbacksRef.current.onMapClick?.(e.latlng.lat, e.latlng.lng);
    });
    mapRef.current = map;
    return () => {
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const prevStyleRef = useRef<MapStyle | null>(null);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || tileModeRef.current === "local") return;
    if (prevStyleRef.current === null) {
      prevStyleRef.current = mapStyle; // pierwszy montaż — warstwa już jest
      return;
    }
    if (prevStyleRef.current === mapStyle) return;
    prevStyleRef.current = mapStyle;
    const build = makeTileLayerRef.current;
    if (!build) return;
    tileRef.current?.remove();
    tileErrorsRef.current = 0;
    tileRef.current = build().addTo(map);
  }, [mapStyle, mapRef]);

  useEffect(() => {
    const map = mapRef.current;
    const layer = stopsLayerRef.current;
    if (!map || !layer) return;
    layer.clearLayers();
    if (!showStops) return;
    const bounds = map.getBounds();
    const pad = 0.12;
    const visible = stops
      .filter(
        (s) =>
          s.lat >= bounds.getSouth() - pad &&
          s.lat <= bounds.getNorth() + pad &&
          s.lon >= bounds.getWest() - pad &&
          s.lon <= bounds.getEast() + pad,
      )
      .slice(0, 300);
    visible.forEach((s) => {
      const marker = L.circleMarker([s.lat, s.lon], {
        radius: s.id === selectedStopId ? 8 : 5,
        color: s.id === selectedStopId ? "#f59e0b" : "#94a3b8",
        weight: 2,
        fillColor: "#0b1220",
        fillOpacity: 0.9,
      });
      marker.bindTooltip(s.name, { direction: "top", offset: [0, -6] });
      marker.on("click", () => callbacksRef.current.onSelectStop(s));
      marker.addTo(layer);
    });
  }, [stops, showStops, selectedStopId, mapRef]);

  useEffect(() => {
    const layer = vehiclesLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showBuses) return;
    vehicles.forEach((v) => {
      const color = v.delayKnown ? delayColor(v.delaySeconds) : "#94a3b8";
      const selected = v.vehicleId === selectedVehicleId;
      const dash = v.simulated ? ";border-style:dashed" : "";
      const speedChip =
        v.speedKmh != null
          ? `<span style="color:#94a3b8;font-weight:500">${Math.round(v.speedKmh)} km/h</span>`
          : "";
      const icon = L.divIcon({
        className: "bus-marker",
        html: `<div style="display:flex;align-items:center;gap:2px;background:#0b1220;border:2px solid ${selected ? "#f59e0b" : color};${dash}border-radius:8px;padding:2px 6px;color:#fff;font:600 11px system-ui;white-space:nowrap;box-shadow:0 2px 8px rgba(0,0,0,.5)"><span style="background:${v.routeColor};border-radius:4px;padding:0 4px">${v.routeName || "?"}</span><span>${v.vehicleId}</span>${speedChip}</div>`,
        iconSize: undefined,
        iconAnchor: [20, 14],
      });
      const marker = L.marker([v.lat, v.lon], { icon });
      if (v.simulated) {
        marker.bindTooltip("Pozycja wg rozkładu (tryb offline)", {
          direction: "top",
          offset: [0, -14],
        });
      }
      marker.on("click", () => callbacksRef.current.onSelectVehicle(v));
      marker.addTo(layer);
    });
  }, [vehicles, showBuses, selectedVehicleId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (routeLayerRef.current) {
      routeLayerRef.current.remove();
      routeLayerRef.current = null;
    }
    if (routeCoords.length > 1) {
      routeLayerRef.current = L.polyline(routeCoords, {
        color: "#10b981",
        weight: 5,
        opacity: 0.9,
      }).addTo(map);
      map.fitBounds(routeLayerRef.current.getBounds(), { padding: [30, 30] });
    }
  }, [routeCoords, mapRef]);

  // Waypointy edytora tras (przeciągalne, numerowane).
  useEffect(() => {
    const layer = waypointLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    waypoints.forEach(([lat, lon], i) => {
      const icon = L.divIcon({
        className: "",
        html: `<div style="width:16px;height:16px;border-radius:50%;background:#0b1220;border:3px solid #f59e0b;box-shadow:0 0 0 2px rgba(245,158,11,.35);display:flex;align-items:center;justify-content:center;color:#f59e0b;font:700 9px system-ui;">${i + 1}</div>`,
        iconSize: [16, 16],
        iconAnchor: [8, 8],
      });
      const marker = L.marker([lat, lon], { icon, draggable: true });
      marker.on("dragend", () => {
        const p = marker.getLatLng();
        callbacksRef.current.onMoveWaypoint?.(i, p.lat, p.lng);
      });
      marker.on("contextmenu", () => {
        callbacksRef.current.onRemoveWaypoint?.(i);
      });
      marker.addTo(layer);
    });
  }, [waypoints]);

  // Sygnalizacja świetlna (Overpass) — subtelne kropki pod trasą.
  useEffect(() => {
    const layer = signalLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    if (!showSignals) return;
    signals.forEach((s) => {
      L.circleMarker([s.lat, s.lon], {
        radius: 3,
        color: "#f97316",
        weight: 1,
        fillColor: "#f97316",
        fillOpacity: 0.7,
      })
        .bindTooltip("Sygnalizacja", { direction: "top", offset: [0, -4] })
        .addTo(layer);
    });
  }, [signals, showSignals]);

  return (
    <>
      <div
        ref={containerRef}
        className="absolute inset-0"
        style={{ background: "#0b1220" }}
        role="application"
        aria-label="Mapa Wałbrzycha — autobusy na żywo"
      />
      <MapStyleSwitcher />
      {tileMode === "local" && (
        <div className="absolute bottom-20 left-14 z-[560] flex items-center gap-2 rounded-[8px] border border-white/10 bg-[#0b1220]/95 px-2.5 py-1 text-tiny text-slate-300 shadow-card">
          <span>Kafle niedostępne — mapa lokalna (siatka).</span>
          <button
            type="button"
            onClick={() => retryTilesRef.current()}
            className="rounded border border-white/20 px-1.5 py-0.5 text-slate-200 hover:bg-white/10"
          >
            Wznów
          </button>
        </div>
      )}
    </>
  );
}
