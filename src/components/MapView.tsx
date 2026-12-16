import { useCoursePlayback } from "../lib/stores/coursePlayback";
import { useEffect, useRef, useState } from "react";
import L from "leaflet";
import "leaflet/dist/leaflet.css";
import { MAP_CENTER } from "../config/env";
import type { BusStop, LiveBusVehicle, MapStyle, TrafficSignalIntersection } from "../lib/types";
import { delayColor } from "../lib/core/time";
import { createDarkTileLayer } from "../lib/mapTiles";
import { MapStyleSwitcher } from "./MapStyleSwitcher";
import { stopsVisibleAtZoom } from "../lib/stopVisibilityZoom";
import { cachedStopDirectionIndex, getStopBearing, stopMapLabel } from "../lib/stopMapInfo";
import { nearestSegmentIndex } from "../lib/core/geo";
import { nearestVertexOnPath } from "../lib/engine/routeEditorGeometry";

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
  /** Warianty trasy brygady (kursówki) — wszystkie shapes jej kursów. */
  brigadeOverlay: import("../lib/engine/gtfsStore").BrigadeShapeOverlay | null;
  /** Pozycja GPS użytkownika (nawigacja kierowcy; null = brak). */
  userPos: { lat: number; lon: number } | null;
  waypoints: Array<[number, number]>;
  signals: TrafficSignalIntersection[];
  onSelectStop: (stop: BusStop) => void;
  onSelectVehicle: (vehicle: LiveBusVehicle) => void;
  onMapClick?: (lat: number, lon: number) => void;
  onMoveWaypoint?: (index: number, lat: number, lon: number) => void;
  onRemoveWaypoint?: (index: number) => void;
  /** Sesja edycji przebiegu (LineFix) — tryby starego edytora + A→B + OSRM. */
  editSession: import("../lib/engine/routeEditorCore").ShapeEditSession | null;
  onMoveShapeVertex?: (index: number, lat: number, lon: number) => void;
  onRemoveShapeVertex?: (index: number) => void;
  onInsertShapeVertex?: (index: number, lat: number, lon: number) => void;
  /** Wybór wierzchołka w trybie Fragment A→B (klik w linię lub punkt). */
  onSegmentPickVertex?: (index: number) => void;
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

const STOP_SHOW_PAD = 0.12;
const STOP_KEEP_PAD = 0.5;
const STOP_ADD_PER_FRAME = 90;

const busGlyph = `<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><path d="M4 17V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v11"/><path d="M4 11h16"/><path d="M4 17h16"/><circle cx="7.5" cy="19.5" r="1.2" fill="currentColor" stroke="none"/><circle cx="16.5" cy="19.5" r="1.2" fill="currentColor" stroke="none"/></svg>`;

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#039;",
};
function escapeHtml(value: string): string {
  if (!value) return "";
  return value.replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch] ?? ch);
}
function coordKey(lat: number, lon: number, decimals = 5): string {
  return `${lat.toFixed(decimals)},${lon.toFixed(decimals)}`;
}

function computeStopVisualState(
  stop: BusStop,
  selectedStopId: string | null,
  nearRouteIds?: Set<string>,
  usedStopKeys?: Set<string>,
): string {
  return [
    stop.id === selectedStopId ? "on" : "",
    nearRouteIds?.has(stop.id) ? "route" : "",
    usedStopKeys?.has(coordKey(stop.lat, stop.lon, 5)) ? "used" : "",
    stop.source === "osm" ? "osm" : "",
  ].join("|");
}

function createStopDivIcon(id: string, state: string, bearing: number | null = null): L.DivIcon {
  return L.divIcon({
    className: "pin-wrap",
    html: `<span class="bus-stop${state.includes("on") ? " bus-stop--on" : ""}${state.includes("route") ? " bus-stop--route" : ""}${state.includes("used") ? " bus-stop--used" : ""}${state.includes("osm") ? " bus-stop--osm" : ""}" data-stop-id="${escapeHtml(id)}" aria-hidden="true">${busGlyph}${bearing === null ? "" : `<span class="bus-stop-direction" style="--stop-bearing:${bearing}deg"></span>`}</span>`,
    iconSize: [22, 22],
    iconAnchor: [11, 11],
  });
}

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
  brigadeOverlay,
  userPos,
  waypoints,
  signals,
  onSelectStop,
  onSelectVehicle,
  onMapClick,
  onMoveWaypoint,
  onRemoveWaypoint,
  editSession,
  onMoveShapeVertex,
  onRemoveShapeVertex,
  onInsertShapeVertex,
  onSegmentPickVertex,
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
  const stopMarkersRef = useRef<Map<string, L.Marker>>(new Map());
  const stopBearingsRef = useRef<Map<string, number>>(new Map());
  const stopStateRef = useRef<Map<string, string>>(new Map());
  const vehiclesLayerRef = useRef<L.LayerGroup | null>(null);
  const routeLayerRef = useRef<L.Polyline | null>(null);
  const brigadeLayerRef = useRef<L.LayerGroup | null>(null);
  const runMarkerRef = useRef<L.CircleMarker | null>(null);
  const userPosRef = useRef<L.CircleMarker | null>(null);
  const waypointLayerRef = useRef<L.LayerGroup | null>(null);
  const signalLayerRef = useRef<L.LayerGroup | null>(null);
  const shapeEditLayerRef = useRef<L.LayerGroup | null>(null);
  const callbacksRef = useRef({
    onSelectStop,
    onSelectVehicle,
    onMapClick,
    onMoveWaypoint,
    onRemoveWaypoint,
    onMoveShapeVertex,
    onRemoveShapeVertex,
    onInsertShapeVertex,
    onSegmentPickVertex,
  });
  callbacksRef.current = {
    onSelectStop,
    onSelectVehicle,
    onMapClick,
    onMoveWaypoint,
    onRemoveWaypoint,
    onMoveShapeVertex,
    onRemoveShapeVertex,
    onInsertShapeVertex,
    onSegmentPickVertex,
  };
  const stopVisualRef = useRef({ selectedStopId });
  stopVisualRef.current = { selectedStopId };

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;
    const container = containerRef.current;
    tileModeRef.current = "primary";
    tileErrorsRef.current = 0;
    setTileMode("primary");
    const map = L.map(containerRef.current, {
      preferCanvas: true,
      zoomControl: false,
      attributionControl: false,
      zoomSnap: 0.5,
    }).setView(MAP_CENTER, 14);
    // Start jak stara wersja (2f961fc): środek miasta na z14. Wcześniejsze
    // fitBounds na całe MAP_BOUNDS przesuwało widok 2,5 km na południowy
    // zachód od przystanków — po przybliżeniu ikony nigdy nie wchodziły na ekran.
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
    shapeEditLayerRef.current = L.layerGroup().addTo(map);
    // Osobna pane dla ikon przystanków (540): nad linią trasy, pod pojazdami.
    map.createPane("stops").style.zIndex = "540";
    // W trakcie ruchu mapy wstrzymujemy animacje markerów (map-busy
    // w globals.css) — i tak są wtedy niewidoczne, a kosztują klatki.
    const setBusy = (busy: boolean) => () => container.classList.toggle("map-busy", busy);
    const syncZoomTier = () => {
      const z = map.getZoom();
      container.dataset.zoomTier = z < 12.5 ? "far" : z < 14.5 ? "city" : "close";
    };
    syncZoomTier();
    map.on("movestart zoomstart", setBusy(true));
    map.on("moveend zoomend", setBusy(false));
    map.on("zoomend", syncZoomTier);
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

  // Warstwa przystanków jak w starej wersji (2f961fc): ikony DivIcon z glifem
  // autobusu, strzałką kierunku i etykietami nazw; pełny zestaw dopiero od
  // zoomu 14.5, nazwy od 16 (maks. 80 najbliższych środkowi widoku).
  useEffect(() => {
    const layer = stopsLayerRef.current;
    const map = mapRef.current;
    if (!layer || !map) return;

    // Nazwy przystanków to najdroższa część warstwy: każdy otwarty tooltip to
    // osobny element DOM pozycjonowany przy każdym ruchu mapy. Dlatego trzymamy
    // ograniczoną listę etykiet (najbliżej środka widoku) i aktualizujemy tylko
    // te, które faktycznie zmieniły stan.
    const MAX_STOP_LABELS = 80;
    const labelled = new Set<string>();
    const tabbable = new Set<string>();

    layer.clearLayers();
    stopMarkersRef.current.clear();
    stopStateRef.current.clear();
    if (!showStops || !stops.length) return;

    const byId = new Map<string, BusStop>(stops.map((stop) => [stop.id, stop] as const));

    const labelState = new WeakMap<L.Marker, boolean>();
    const openStopLabel = (marker: L.Marker | undefined) => {
      if (!marker || labelState.get(marker)) return;
      marker.openTooltip();
      labelState.set(marker, true);
    };
    const closeStopLabel = (marker: L.Marker | undefined) => {
      if (!marker || !labelState.get(marker)) return;
      marker.closeTooltip();
      labelState.set(marker, false);
    };

    const refreshLabels = () => {
      const showNames = map.getZoom() >= 16;
      const area = map.getBounds().pad(0.05);
      const center = map.getCenter();

      // Tylko widoczne przystanki są w porządku tabulacji (atrybut zapisujemy
      // wyłącznie przy zmianie stanu — 500 zapisów na ruch mapy to za dużo).
      stopMarkersRef.current.forEach((marker, id) => {
        const inView = area.contains(marker.getLatLng());
        if (tabbable.has(id) === inView) return;
        marker.getElement()?.setAttribute("tabindex", inView ? "0" : "-1");
        if (inView) tabbable.add(id);
        else tabbable.delete(id);
      });

      if (!showNames) {
        if (labelled.size) {
          labelled.forEach((id) => closeStopLabel(stopMarkersRef.current.get(id)));
          labelled.clear();
        }
        return;
      }

      const candidates: Array<{ id: string; marker: L.Marker; distance: number }> = [];
      stopMarkersRef.current.forEach((marker, id) => {
        const latLng = marker.getLatLng();
        if (!area.contains(latLng)) return;
        candidates.push({ id, marker, distance: latLng.distanceTo(center) });
      });

      if (candidates.length > MAX_STOP_LABELS) {
        candidates.sort((a, b) => a.distance - b.distance);
        candidates.length = MAX_STOP_LABELS;
      }

      const wanted = new Set(candidates.map((item) => item.id));
      labelled.forEach((id) => {
        if (wanted.has(id)) return;
        closeStopLabel(stopMarkersRef.current.get(id));
        labelled.delete(id);
      });
      for (const item of candidates) {
        if (labelled.has(item.id)) continue;
        openStopLabel(item.marker);
        labelled.add(item.id);
      }
    };

    let cancelled = false;
    stopBearingsRef.current = new Map();
    for (const stop of stops) {
      const explicit = getStopBearing(stop, new Map());
      if (explicit !== null) stopBearingsRef.current.set(stop.id, explicit);
    }
    // Geometria kierunku to tylko orientacyjny wektor do następnego przystanku
    // GTFS. Gdy linie odjeżdżają w różne strony lub nie można bezpiecznie
    // dopasować ID, nie pokazujemy strzałki zamiast zgadywać.
    void import("../lib/engine/gtfsStore")
      .then(({ ensureGtfsSeeded }) => ensureGtfsSeeded())
      .then((store) => {
        if (cancelled || !store) return;
        const index = cachedStopDirectionIndex(store);
        for (const stop of stops) {
          const angle = getStopBearing(stop, index, store.stops);
          if (angle === null) continue;
          stopBearingsRef.current.set(stop.id, angle);
          const marker = stopMarkersRef.current.get(stop.id);
          if (marker)
            marker.setIcon(
              createStopDivIcon(stop.id, stopStateRef.current.get(stop.id) ?? "", angle),
            );
        }
      })
      .catch(() => {
        /* brak GTFS — nazwa i identyfikator nadal działają */
      });

    let labelFrame = 0;
    let addFrame = 0;
    const queue: BusStop[] = [];

    // moveend + zoomend potrafią przyjść w jednej klatce — etykiety liczymy raz.
    const scheduleLabels = () => {
      if (labelFrame) return;
      labelFrame = requestAnimationFrame(() => {
        labelFrame = 0;
        refreshLabels();
      });
    };

    const createStopMarker = (stop: BusStop) => {
      const visual = stopVisualRef.current;
      const state = computeStopVisualState(stop, visual.selectedStopId);
      const marker = L.marker([stop.lat, stop.lon], {
        icon: createStopDivIcon(stop.id, state, stopBearingsRef.current.get(stop.id) ?? null),
        pane: "stops",
        title: `Przystanek ${stopMapLabel(stop)}`,
        keyboard: true,
        riseOnHover: true,
        zIndexOffset: state.includes("on") ? 900 : state.includes("used") ? 400 : 0,
      });
      marker.bindTooltip(escapeHtml(stopMapLabel(stop)), {
        direction: "right",
        offset: [14, 0],
        className: "stop-name-label",
        opacity: 1,
      });
      marker.on("click", (event: L.LeafletMouseEvent) => {
        L.DomEvent.stopPropagation(event.originalEvent);
        callbacksRef.current.onSelectStop(stop);
      });
      marker.on("keydown", (event: L.LeafletKeyboardEvent) => {
        const key = event.originalEvent;
        if ((key.key === "Enter" || key.key === " ") && !key.repeat) {
          L.DomEvent.stop(key);
          callbacksRef.current.onSelectStop(stop);
        }
      });
      marker.addTo(layer);
      marker.getElement()?.setAttribute("aria-label", `Przystanek ${stopMapLabel(stop)}`);
      stopMarkersRef.current.set(stop.id, marker);
      stopStateRef.current.set(stop.id, state);
    };

    const addChunk = () => {
      addFrame = 0;
      if (cancelled || !stopsVisibleAtZoom(map.getZoom())) return;
      const slice = queue.splice(0, STOP_ADD_PER_FRAME);
      for (const stop of slice) {
        if (stopMarkersRef.current.has(stop.id)) continue;
        createStopMarker(stop);
      }
      if (queue.length) addFrame = requestAnimationFrame(addChunk);
      else scheduleLabels();
    };

    const syncStops = () => {
      if (cancelled) return;
      const showBounds = map.getBounds().pad(STOP_SHOW_PAD);
      const keepBounds = map.getBounds().pad(STOP_KEEP_PAD);
      const selectedId = stopVisualRef.current.selectedStopId;

      // Usuń markery, które wypadły daleko poza widok.
      for (const [id, marker] of [...stopMarkersRef.current]) {
        if (id === selectedId) continue;
        if (keepBounds.contains(marker.getLatLng())) continue;
        layer.removeLayer(marker);
        labelState.delete(marker);
        stopMarkersRef.current.delete(id);
        stopStateRef.current.delete(id);
        labelled.delete(id);
        tabbable.delete(id);
      }

      // Dołóż brakujące przystanki z widoku (z zapasem na przesunięcie mapy).
      queue.length = 0;
      for (const stop of byId.values()) {
        if (stopMarkersRef.current.has(stop.id)) continue;
        if (!showBounds.contains(L.latLng(stop.lat, stop.lon))) continue;
        queue.push(stop);
      }
      if (queue.length && !addFrame) addFrame = requestAnimationFrame(addChunk);
      scheduleLabels();
    };

    // Pełne ikony dopiero od 14.5. Poniżej nie tworzymy też niewidocznych
    // markerów, tooltipów ani punktów przechwytujących dotyk i klawiaturę.
    const renderStops = () => {
      if (!stopsVisibleAtZoom(map.getZoom())) {
        if (addFrame) cancelAnimationFrame(addFrame);
        addFrame = 0;
        queue.length = 0;
        layer.clearLayers();
        stopMarkersRef.current.clear();
        stopStateRef.current.clear();
        labelled.clear();
        tabbable.clear();
        return;
      }
      syncStops();
    };

    let syncFrame = 0;
    const scheduleSync = () => {
      if (syncFrame) return;
      syncFrame = requestAnimationFrame(() => {
        syncFrame = 0;
        renderStops();
      });
    };

    map.on("moveend zoomend", scheduleSync);
    renderStops();

    return () => {
      cancelled = true;
      if (labelFrame) cancelAnimationFrame(labelFrame);
      if (addFrame) cancelAnimationFrame(addFrame);
      if (syncFrame) cancelAnimationFrame(syncFrame);
      map.off("moveend zoomend", scheduleSync);
    };
  }, [stops, showStops, mapRef]);

  // Stan ikon (zaznaczenie) aktualizujemy bez przebudowy warstwy.
  useEffect(() => {
    if (!showStops) return;
    for (const stop of stops) {
      const marker = stopMarkersRef.current.get(stop.id);
      if (!marker) continue;
      const state = computeStopVisualState(stop, selectedStopId);
      if (stopStateRef.current.get(stop.id) === state) continue;
      stopStateRef.current.set(stop.id, state);
      marker.setIcon(
        createStopDivIcon(stop.id, state, stopBearingsRef.current.get(stop.id) ?? null),
      );
      marker.setZIndexOffset(state.includes("on") ? 900 : state.includes("used") ? 400 : 0);
    }
  }, [selectedStopId, stops, showStops]);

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

  // Overlay brygady: wszystkie warianty trasy + przystanki (jak stary
  // KursowkaShapeOverlay — po kliknięciu „Na mapie” w kursówkach).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (brigadeLayerRef.current) {
      brigadeLayerRef.current.remove();
      brigadeLayerRef.current = null;
    }
    if (!brigadeOverlay || !brigadeOverlay.polylines.length) return;
    const layer = L.layerGroup();
    const color = brigadeOverlay.color || "#10b981";
    let first: L.Polyline | null = null;
    for (let i = 0; i < brigadeOverlay.polylines.length; i++) {
      const path = brigadeOverlay.polylines[i];
      if (path.length < 2) continue;
      // Kolor per wariant (np. trasa linii: główna ciemna, rzadkie wyblakłe).
      const line = L.polyline(path, {
        color: brigadeOverlay.polylineColors?.[i] ?? color,
        weight: 5,
        opacity: 0.85,
      });
      if (!first) first = line;
      line.addTo(layer);
    }
    first?.bindTooltip(brigadeOverlay.title, { sticky: true, direction: "top" });
    // Przystanki trasy: pierwszy = START (zielony), ostatni = KONIEC
    // (czerwony) — zawsze widoczne etykiety, żeby było wiadomo, gdzie kurs
    // się zaczyna i kończy (na telefonie bez hovera). Reszta jak dotąd.
    const routeStops = brigadeOverlay.stops;
    for (let i = 0; i < routeStops.length; i++) {
      const st = routeStops[i];
      const isStart = i === 0;
      const isEnd = i === routeStops.length - 1;
      const marker = L.circleMarker([st.lat, st.lon], {
        radius: isStart || isEnd ? 7 : 4,
        color: "#0b1220",
        weight: isStart || isEnd ? 2 : 1,
        fillColor: isStart ? "#22c55e" : isEnd ? "#ef4444" : color,
        fillOpacity: 0.95,
      });
      if (isStart || isEnd) {
        marker.bindTooltip(`${isStart ? "Start" : "Koniec"}: ${st.name}`, {
          permanent: true,
          direction: isStart ? "bottom" : "top",
          className: "endpoint-label",
          offset: [0, isStart ? 8 : -8],
        });
      } else {
        marker.bindTooltip(st.name, { direction: "top", offset: [0, -4] });
      }
      marker.addTo(layer);
    }
    layer.addTo(map);
    brigadeLayerRef.current = layer;
    if (first) map.fitBounds(first.getBounds(), { padding: [36, 36] });
  }, [brigadeOverlay, mapRef]);

  // Marker „jazdy po kursie” — przesuwa się po przystankach bez ponownego
  // dopasowania widoku (mapa zostaje tam, gdzie trasa została pokazana).
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const sync = () => {
      const { index, stops, meta } = useCoursePlayback.getState();
      const point = stops[index];
      if (point?.lat == null || point.lon == null) {
        runMarkerRef.current?.remove();
        runMarkerRef.current = null;
        return;
      }
      const pos = L.latLng(point.lat, point.lon);
      const fillColor = meta?.color || "#10b981";
      if (runMarkerRef.current) runMarkerRef.current.setLatLng(pos).setStyle({ fillColor });
      else
        runMarkerRef.current = L.circleMarker(pos, {
          radius: 9,
          color: "#0b1220",
          weight: 3,
          fillColor,
          fillOpacity: 1,
        })
          .bindTooltip("Symulacja kursu")
          .addTo(map);
      if (!map.getBounds().pad(-0.12).contains(pos))
        map.panTo(pos, { animate: true, duration: 0.4 });
    };
    sync();
    const unsubscribe = useCoursePlayback.subscribe((state, prev) => {
      if (state.index !== prev.index || state.stops !== prev.stops) sync();
    });
    return () => {
      unsubscribe();
      runMarkerRef.current?.remove();
      runMarkerRef.current = null;
    };
  }, [mapRef]);

  // Pozycja GPS użytkownika (nawigacja kierowcy) — bez dopasowania widoku.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (userPosRef.current) {
      userPosRef.current.remove();
      userPosRef.current = null;
    }
    if (!userPos) return;
    const marker = L.circleMarker([userPos.lat, userPos.lon], {
      radius: 8,
      color: "#ffffff",
      weight: 2,
      fillColor: "#3b82f6",
      fillOpacity: 1,
    })
      .bindTooltip("Twoja pozycja", { direction: "top", offset: [0, -8] })
      .addTo(map);
    userPosRef.current = marker;
  }, [userPos, mapRef]);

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

  // Edycja przebiegu (LineFix) — pełny zestaw starego edytora (c276e5a):
  // oryginał GTFS w tle, linia z casingiem, podgląd A→B (amber + biały/zielony
  // + badge'i A/B + punkty pośrednie), wierzchołki wg trybu:
  //  - vertices: drag (podgląd na żywo na linii), PPM/Shift+klik = usuń,
  //    klik w linię = wstaw wierzchołek;
  //  - segment: klik = wybór A/B (najbliższy wierzchołek),
  //  - delete: klik = usuń wierzchołek,
  //  - draw: bez handlerów — klik propaguje się do mapy (dopisz punkt).
  useEffect(() => {
    const layer = shapeEditLayerRef.current;
    if (!layer) return;
    layer.clearLayers();
    const edit = editSession;
    if (!edit) return;
    const {
      path,
      mode,
      original,
      showOriginal,
      segmentStart,
      segmentEnd,
      segmentDraft,
      segmentPreview,
    } = edit;

    // 1. Oryginał GTFS w tle.
    if (showOriginal && original.length >= 2) {
      L.polyline(original, {
        color: "#64748b",
        weight: 5,
        opacity: 0.36,
        interactive: false,
      }).addTo(layer);
    }

    // 2. Linia robocza: casing biały + wierzchołek #34d399.
    let casingLine: L.Polyline | null = null;
    let mainLine: L.Polyline | null = null;
    if (path.length >= 2) {
      casingLine = L.polyline(path, {
        color: "#ffffff",
        weight: 10,
        opacity: 0.85,
        interactive: false,
      }).addTo(layer);
      mainLine = L.polyline(path, { color: "#34d399", weight: 5, opacity: 0.95 });
      if (mode === "vertices") {
        mainLine.on("click", (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e.originalEvent);
          const seg = nearestSegmentIndex(path, e.latlng.lat, e.latlng.lng);
          callbacksRef.current.onInsertShapeVertex?.(seg + 1, e.latlng.lat, e.latlng.lng);
        });
      } else if (mode === "segment") {
        mainLine.on("click", (e: L.LeafletMouseEvent) => {
          L.DomEvent.stopPropagation(e.originalEvent);
          const idx = nearestVertexOnPath(path, [e.latlng.lat, e.latlng.lng]);
          if (idx !== null) callbacksRef.current.onSegmentPickVertex?.(idx);
        });
      }
      mainLine.addTo(layer);
    }

    // 3. Tryb Fragment A→B: amber slice + podgląd + badge'i A/B + punkty pośrednie.
    const hasSelection =
      mode === "segment" &&
      segmentStart !== null &&
      segmentEnd !== null &&
      segmentStart !== segmentEnd &&
      segmentStart < path.length &&
      segmentEnd < path.length;
    if (hasSelection && segmentStart !== null && segmentEnd !== null) {
      const lo = Math.min(segmentStart, segmentEnd);
      const hi = Math.max(segmentStart, segmentEnd);
      const slice = path.slice(lo, hi + 1);
      if (slice.length >= 2) {
        L.polyline(slice, { color: "#f59e0b", weight: 9, opacity: 0.52, interactive: false }).addTo(
          layer,
        );
      }
      if (segmentPreview.length >= 2) {
        L.polyline(segmentPreview, {
          color: "#ffffff",
          weight: 9,
          opacity: 0.9,
          interactive: false,
        }).addTo(layer);
        L.polyline(segmentPreview, {
          color: "#10b981",
          weight: 5,
          opacity: 0.95,
          interactive: false,
        }).addTo(layer);
      }
      const badge = (pt: [number, number], label: string, bg: string) => {
        L.marker(pt, {
          icon: L.divIcon({
            className: "segment-badge",
            html: `<div style="width:22px;height:22px;border-radius:9999px;background:${bg};color:#fff;font:bold 11px/22px system-ui;text-align:center;box-shadow:0 1px 4px rgba(0,0,0,.45);">${label}</div>`,
            iconSize: [22, 22],
            iconAnchor: [11, 11],
          }),
          interactive: false,
          keyboard: false,
        }).addTo(layer);
      };
      badge(path[segmentStart], "A", "#0891b2");
      badge(path[segmentEnd], "B", "#e11d48");
      segmentDraft.forEach((pt, i) => {
        L.marker(pt, {
          icon: L.divIcon({
            className: "segment-via",
            html: `<div style="width:20px;height:20px;border-radius:9999px;background:#f59e0b;color:#111;font:bold 10px/20px system-ui;text-align:center;border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45);">${i + 1}</div>`,
            iconSize: [20, 20],
            iconAnchor: [10, 10],
          }),
          interactive: false,
          keyboard: false,
        }).addTo(layer);
      });
    }

    // 4. Wierzchołki (jak stary syncHandles): cieniowanie przy gęstej trasie
    //    (>140 pkt i zoom<15 → co step-ty punkt), cap 500, styl wg trybu.
    if (path.length > 0) {
      const map = mapRef.current;
      const zoom = map ? map.getZoom() : 15;
      const dense = path.length > 140 && zoom < 15;
      const step = dense ? Math.ceil(path.length / 90) : 1;
      const bounds = map ? map.getBounds() : null;
      const shown = Math.min(path.length, 500);
      for (let i = 0; i < shown; i++) {
        const isStart = i === 0;
        const isEnd = i === path.length - 1;
        if (!isStart && !isEnd) {
          if (i % step !== 0) continue;
          if (bounds && !bounds.contains([path[i][0], path[i][1]])) continue;
        }
        const [lat, lon] = path[i];
        const size = isStart || isEnd ? 16 : mode === "delete" ? 13 : 12;
        const fill =
          mode === "delete" ? "#ef4444" : isStart ? "#0891b2" : isEnd ? "#e11d48" : "#ffffff";
        const border = mode === "delete" || isStart || isEnd ? "#ffffff" : "#34d399";
        const cursor =
          mode === "vertices"
            ? "grab"
            : mode === "delete" || mode === "segment"
              ? "pointer"
              : "default";
        const icon = L.divIcon({
          className: "shape-vertex",
          html: `<div style="width:${size}px;height:${size}px;border-radius:50%;background:${fill};border:2.5px solid ${border};box-shadow:0 1px 4px rgba(0,0,0,.42);cursor:${cursor};"></div>`,
          iconSize: [size, size],
          iconAnchor: [size / 2, size / 2],
        });
        const marker = L.marker([lat, lon], {
          icon,
          draggable: mode === "vertices",
          keyboard: false,
        });
        if (mode === "vertices") {
          marker.on("drag", () => {
            const p = marker.getLatLng();
            const next = [...path];
            next[i] = [p.lat, p.lng];
            casingLine?.setLatLngs(next);
            mainLine?.setLatLngs(next);
          });
          marker.on("dragend", () => {
            const p = marker.getLatLng();
            callbacksRef.current.onMoveShapeVertex?.(i, p.lat, p.lng);
          });
          marker.on("contextmenu", (e: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(e.originalEvent);
            callbacksRef.current.onRemoveShapeVertex?.(i);
          });
          marker.on("click", (e: L.LeafletMouseEvent) => {
            if (e.originalEvent instanceof MouseEvent && e.originalEvent.shiftKey) {
              L.DomEvent.stopPropagation(e.originalEvent);
              callbacksRef.current.onRemoveShapeVertex?.(i);
            }
          });
        } else if (mode === "delete") {
          marker.on("click", (e: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(e.originalEvent);
            callbacksRef.current.onRemoveShapeVertex?.(i);
          });
          marker.on("contextmenu", (e: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(e.originalEvent);
            callbacksRef.current.onRemoveShapeVertex?.(i);
          });
        } else if (mode === "segment") {
          marker.on("click", (e: L.LeafletMouseEvent) => {
            L.DomEvent.stopPropagation(e.originalEvent);
            callbacksRef.current.onSegmentPickVertex?.(i);
          });
        }
        marker.addTo(layer);
      }
    }
  }, [editSession, mapRef]);

  // Kursor krzyżowy: tryb rysowania oraz gotowość wyboru fragmentu A→B
  // (jak stary panel — `map.getContainer().style.cursor`).
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const want =
      editSession &&
      (editSession.mode === "draw" ||
        (editSession.mode === "segment" &&
          editSession.segmentStart !== null &&
          editSession.segmentEnd !== null));
    container.style.cursor = want ? "crosshair" : "";
    return () => {
      container.style.cursor = "";
    };
  }, [editSession]);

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
