import { Info } from "lucide-react";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import type L from "leaflet";
import { MapView } from "./components/MapView";
import { MapInfoSidebar } from "./components/MapInfoSidebar";
import { BusCard } from "./components/panels/BusCard";
import { StopCard } from "./components/panels/StopCard";
import { CourseNavHud } from "./components/CourseNavHud";
import { StaffLoginDialog } from "./components/StaffLoginDialog";
import { Toast, Pill } from "./components/UI";
import { useLiveFleetState } from "./lib/hooks/useLiveFleetState";
import { useBusStops } from "./lib/hooks/useBusStops";
import { useMapWorkspace } from "./lib/hooks/useMapWorkspace";
import { useRolePreferences } from "./lib/stores/rolePreferences";
import {
  useSidebarNavigation,
  navigateToView,
  viewFromPath,
  canAccessView,
  startViewForRole,
  type SidebarView,
} from "./lib/stores/sidebarNavigation";
import { useCoursePlayback } from "./lib/stores/coursePlayback";
import {
  ensureGtfsSeeded,
  getGtfsStore,
  getLineStopPoints,
  getLineVariantShapes,
  applyShapeEdits,
} from "./lib/engine/gtfsStore";
import { navStatus, type DriverNav } from "./lib/engine/driverNav";
import { fetchTrafficSignals } from "./lib/engine/overpass";
import { adoptOverridesFile, fetchRemoteOverridesFile } from "./lib/engine/routeEditorCore";
import { useShapeEditSession } from "./lib/hooks/useShapeEditSession";
import { loadPublishConfig } from "./lib/engine/githubPublish";
import { upsertHistoryRecords } from "./lib/core/storage";
import { warsawDateId, warsawHour, formatClock } from "./lib/core/time";
import { distanceM } from "./lib/core/geo";
import type { BusStop, LiveBusVehicle, StopDepartureItem, Journey } from "./lib/types";
import { LAYERS } from "./config/ui";

const CoursePanel = lazy(() =>
  import("./components/panels/CoursePanel").then((m) => ({ default: m.CoursePanel })),
);
const KursowkiPanel = lazy(() =>
  import("./components/panels/KursowkiPanel").then((m) => ({ default: m.KursowkiPanel })),
);
const FeedHistoryPanel = lazy(() =>
  import("./components/panels/FeedHistoryPanel").then((m) => ({ default: m.FeedHistoryPanel })),
);
const TripPlannerPanel = lazy(() =>
  import("./components/panels/TripPlannerPanel").then((m) => ({ default: m.TripPlannerPanel })),
);
const PlannerPanel = lazy(() =>
  import("./components/panels/PlannerPanel").then((m) => ({ default: m.PlannerPanel })),
);
const AnalyticsPanel = lazy(() =>
  import("./components/panels/AnalyticsPanel").then((m) => ({ default: m.AnalyticsPanel })),
);
const HistoryPanel = lazy(() =>
  import("./components/panels/HistoryPanel").then((m) => ({ default: m.HistoryPanel })),
);
const LinesPanel = lazy(() =>
  import("./components/panels/LinesPanel").then((m) => ({ default: m.LinesPanel })),
);
const LineFixPanel = lazy(() =>
  import("./components/panels/LineFixPanel").then((m) => ({ default: m.LineFixPanel })),
);
const NewRoutesPanel = lazy(() =>
  import("./components/panels/NewRoutesPanel").then((m) => ({ default: m.NewRoutesPanel })),
);
const MileagePanel = lazy(() =>
  import("./components/panels/MileagePanel").then((m) => ({ default: m.MileagePanel })),
);
const SettingsPanel = lazy(() =>
  import("./components/panels/SettingsPanel").then((m) => ({ default: m.SettingsPanel })),
);
const FavoritesPanel = lazy(() =>
  import("./components/panels/FavoritesPanel").then((m) => ({ default: m.FavoritesPanel })),
);

/**
 * Rozjaśnienie koloru w stronę bieli: t=0 → pełny kolor (trasa główna),
 * t→1 → coraz bardziej wyblakły (rzadziej uczęszczane warianty trasy).
 */
function fadeColor(hex: string, t: number): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex.trim());
  if (!m) return hex;
  const v = parseInt(m[1], 16);
  const k = Math.max(0, Math.min(1, t));
  const mix = (c: number) => Math.round(c + (255 - c) * k);
  const r = mix((v >> 16) & 255);
  const g = mix((v >> 8) & 255);
  const b = mix(v & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

export function App() {
  const mapRef = useRef<L.Map | null>(null);
  const [selectedVehicle, setSelectedVehicle] = useState<LiveBusVehicle | null>(null);
  const [selectedStop, setSelectedStop] = useState<BusStop | null>(null);
  const [selectedDeparture, setSelectedDeparture] = useState<StopDepartureItem | null>(null);
  // Skąd otwarto przebieg kursu — po „Zamknij” wracamy tam, nie na ekran startowy.
  const [courseFrom, setCourseFrom] = useState<SidebarView>("kursowki");
  const [toast, setToast] = useState<string | null>(null);
  const [staffLoginOpen, setStaffLoginOpen] = useState(false);
  const [brigadeOverlay, setBrigadeOverlay] = useState<
    import("./lib/engine/gtfsStore").BrigadeShapeOverlay | null
  >(null);
  // Krótka legenda kierunków trasy linii (kolor → headsign).
  const [lineLegend, setLineLegend] = useState<Array<{ color: string; label: string }> | null>(
    null,
  );
  // Pozycja markera „jazdy po kursie” (CoursePanel → MapView).
  // Nawigacja kierowcy: aktywna trasa kursu + pozycja GPS użytkownika.
  const [driverNav, setDriverNav] = useState<DriverNav | null>(null);
  const [userPos, setUserPos] = useState<{ lat: number; lon: number } | null>(null);
  const [online, setOnline] = useState(() => navigator.onLine);
  const workspace = useMapWorkspace();

  const role = useRolePreferences((s) => s.role);
  const setRole = useRolePreferences((s) => s.setRole);
  const mapStyle = useRolePreferences((s) => s.mapStyle);
  const visibility = useRolePreferences((s) => s.visibility);
  const view = useSidebarNavigation((s) => s.view);
  const setView = useSidebarNavigation((s) => s.setView);
  const setOpen = useSidebarNavigation((s) => s.setOpen);
  const open = useSidebarNavigation((s) => s.open);

  const {
    vehicles,
    summary,
    loading: fleetLoading,
    error: fleetError,
    lastFetchAt,
    mybus,
    refresh,
  } = useLiveFleetState(selectedVehicle?.vehicleId ?? null);
  const { stops } = useBusStops();

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 5000);
  }, []);

  // Sesja pełnej edycji przebiegu (tryby + historia + OSRM) — patrz hook.
  const shapeEditor = useShapeEditSession(showToast);

  // Bezpośredni link ?planista=1 lub ?dyspozytor=1 / ?dyspo=1 otwiera
  // logowanie służbowe bez eksponowania go w UI pasażera (wzór 2f961fc).
  useEffect(() => {
    const url = new URL(window.location.href);
    const wantPlanner = url.searchParams.get("planista") === "1";
    const wantDispatcher =
      url.searchParams.get("dyspozytor") === "1" || url.searchParams.get("dyspo") === "1";
    if (!wantPlanner && !wantDispatcher) return;
    url.searchParams.delete("planista");
    url.searchParams.delete("dyspozytor");
    url.searchParams.delete("dyspo");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
    const current = useRolePreferences.getState().role;
    if (wantPlanner && current !== "planner") setStaffLoginOpen(true);
    else if (wantDispatcher && current !== "dispatcher") setStaffLoginOpen(true);
  }, []);

  // Routing: deep linki przy starcie + back/forward
  useEffect(() => {
    const fromPath = viewFromPath(location.pathname);
    if (fromPath) {
      if (canAccessView(fromPath, role)) {
        setView(fromPath);
        setOpen(true);
      } else {
        setView(startViewForRole(role));
      }
    } else {
      setView(startViewForRole(role));
      setOpen(role !== "traveler" && window.innerWidth >= 1024);
    }
    const onPop = () => {
      const v = viewFromPath(location.pathname);
      if (v && canAccessView(v, role)) {
        setView(v);
        setOpen(true);
      } else {
        setView("home");
        setOpen(false);
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const onOnline = () => setOnline(true);
    const onOffline = () => setOnline(false);
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    return () => {
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
    };
  }, []);

  // Historia lokalna: tylko confirmed (klucz 4.3)
  useEffect(() => {
    if (vehicles.length === 0) return;
    const now = Date.now();
    const records = vehicles
      .filter((v) => v.dutyStatus === "confirmed" && v.dutyCode && v.tripId)
      .map((v) => {
        const dateId = warsawDateId(now);
        const tripKey = v.tripId as string;
        return {
          id: `${dateId}|${v.vehicleId}|${tripKey}`,
          dateId,
          hour: warsawHour(now),
          line: v.routeName,
          brigade: v.dutyCode as string,
          vehicleId: v.vehicleId,
          destination: v.headsign || "",
          firstStop: "",
          lastStop: "",
          scheduledStartMs: v.tripStartMs ?? null,
          actualStartMs: now,
          scheduledEndMs: null,
          actualEndMs: now,
          firstDelayMin: v.delayKnown ? Math.round(v.delaySeconds / 60) : null,
          lastDelayMin: v.delayKnown ? Math.round(v.delaySeconds / 60) : null,
          maxDelayMin: v.delayKnown ? Math.round(v.delaySeconds / 60) : null,
          firstSeenMs: now,
          lastSeenMs: now,
        };
      });
    if (records.length) void upsertHistoryRecords(records);
  }, [vehicles]);

  const handleStaffLoginSuccess = useCallback(
    (matchedRole: "planner" | "dispatcher") => {
      setStaffLoginOpen(false);
      setRole(matchedRole);
      showToast(
        matchedRole === "planner"
          ? "Zalogowano jako Planista: pełny planer tras, kalkulator km kursówek, PDF, raporty i flota."
          : "Zalogowano jako Dyspozytor: kursówki, kalkulator kilometrów w przedziale godzin i nadzór GPS.",
      );
    },
    [setRole, showToast],
  );

  const handleStaffLogout = useCallback(() => {
    setRole("traveler");
    showToast(
      "Wylogowano. Widok użytkownika: mapa, GPS, rozkład oraz wybór startu i celu prawym na mapie.",
    );
  }, [setRole, showToast]);

  const handleNavigate = useCallback(
    (v: SidebarView) => {
      if (!canAccessView(v, role)) {
        showToast(
          v === "mileage"
            ? "Kalkulator km dostępny dla dyspozytora i planisty."
            : "Ten panel dostępny tylko dla planisty.",
        );
        return;
      }
      // Kliknięcie aktywnej ikony z otwartym panelem zamyka panel (toggle) —
      // nie trzeba sięgać po przycisk ‹ w rogu.
      if (view === v && open) {
        setOpen(false);
        return;
      }
      setView(v);
      setOpen(true);
      navigateToView(v);
    },
    [role, view, open, setView, setOpen, showToast],
  );

  const handleSelectVehicle = useCallback(
    (v: LiveBusVehicle) => {
      setSelectedVehicle(v);
      setSelectedStop(null);
      setSelectedDeparture(null);
      setView("bus");
      setOpen(true);
    },
    [setView, setOpen],
  );

  const handleSelectStop = useCallback(
    (s: BusStop) => {
      // Tryb wyboru (Start/Cel w planerze dojazdu): klik w przystanek ustawia
      // punkt — jak stara wersja („kliknij na mapie lub na przystanku”).
      if (workspace.pickTarget) {
        workspace.setPicked({
          target: workspace.pickTarget,
          lat: s.lat,
          lon: s.lon,
          label: s.name,
        });
        workspace.setPickTarget(null);
        showToast(`Wybrano przystanek: ${s.name}`);
        return;
      }
      setSelectedStop(s);
      setSelectedVehicle(null);
      setSelectedDeparture(null);
      setView("stop");
      setOpen(true);
    },
    [workspace, showToast, setView, setOpen],
  );

  const handleMapClick = useCallback(
    (lat: number, lon: number) => {
      // Edycja przebiegu: mapa należy do edytora (klik = dopisz w trybie rysowania
      // lub punkt pośredni A→B) — nie mieszamy wyboru/punktów trasy.
      if (shapeEditor.session) {
        shapeEditor.mapClick(lat, lon);
        return;
      }
      if (workspace.routePick) {
        const ok = workspace.addWaypoint(lat, lon);
        showToast(
          ok
            ? `Dodano punkt ${workspace.waypoints.length + 1} (kliknij dalej lub zakończ)`
            : "Osiągnięto limit 50 punktów trasy.",
        );
        return;
      }
      if (workspace.pickTarget) {
        workspace.setPicked({ target: workspace.pickTarget, lat, lon });
        workspace.setPickTarget(null);
        showToast(`Wybrano punkt: ${lat.toFixed(5)}, ${lon.toFixed(5)}`);
      }
    },
    [workspace, showToast, shapeEditor],
  );

  // Esc: najpierw czyści wybór A→B w edytorze, potem anuluje edycję /
  // wybór na mapie / tryb dodawania punktów.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      if (shapeEditor.session) {
        if (shapeEditor.handleEscape()) return;
        shapeEditor.cancel();
        showToast("Anulowano edycję przebiegu.");
      } else if (workspace.pickTarget) {
        workspace.setPickTarget(null);
        showToast("Anulowano wybór punktu.");
      } else if (workspace.routePick) {
        workspace.setRoutePick(false);
        showToast("Zakończono dodawanie punktów trasy.");
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [workspace, showToast, shapeEditor]);

  // Sygnalizacja (Overpass) dla włączonej warstwy — cache 7 dni.
  const routeCoords = workspace.routeCoords;
  const setSignals = workspace.setSignals;
  useEffect(() => {
    if (!visibility.signals) {
      setSignals([]);
      return;
    }
    if (routeCoords.length < 2) return;
    let cancelled = false;
    const lats = routeCoords.map((c) => c[0]);
    const lons = routeCoords.map((c) => c[1]);
    const pad = 0.005;
    void fetchTrafficSignals({
      minLat: Math.min(...lats) - pad,
      maxLat: Math.max(...lats) + pad,
      minLon: Math.min(...lons) - pad,
      maxLon: Math.max(...lons) + pad,
    }).then((s) => {
      if (!cancelled) setSignals(s);
    });
    return () => {
      cancelled = true;
    };
  }, [visibility.signals, routeCoords, setSignals]);

  /** Budowa overlayu trasy linii (kolory kierunków, przystanki, legenda). */
  const buildLineOverlay = useCallback(
    async (line: string) => {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store) {
        showToast("Brak rozkładu GTFS.");
        return null;
      }
      const variants = getLineVariantShapes(store, line);
      if (!variants.length) {
        showToast(`Brak geometrii linii ${line} w GTFS.`);
        return null;
      }

      // Kierunki (dominujący headsign shape'a) — każdy kierunek własnym
      // RAŻĄCYM kolorem: w jedną stronę pomarańcz, w drugą jasny niebieski.
      const dirOrder: string[] = [];
      const dirTrips = new Map<string, number>();
      for (const v of variants) {
        if (!dirTrips.has(v.headsign)) dirOrder.push(v.headsign);
        dirTrips.set(v.headsign, (dirTrips.get(v.headsign) ?? 0) + v.trips);
      }
      dirOrder.sort((a, b) => (dirTrips.get(b) ?? 0) - (dirTrips.get(a) ?? 0));
      const DIR_COLORS = ["#f97316", "#38bdf8"];
      const dirColor = (sign: string) => {
        const i = dirOrder.indexOf(sign);
        return DIR_COLORS[i >= 0 && i < DIR_COLORS.length ? i : DIR_COLORS.length - 1];
      };

      // Warianty w kierunku: najczęstszy pełny kolorem kierunku,
      // kolejne rozjaśnione maks. o30% (subtelna różnica częstości).
      const dirSeen = new Map<string, number>();
      const dirTotal = new Map<string, number>();
      for (const v of variants) dirTotal.set(v.headsign, (dirTotal.get(v.headsign) ?? 0) + 1);
      const polylineColors = variants.map((v) => {
        const n = dirTotal.get(v.headsign) ?? 1;
        const i = dirSeen.get(v.headsign) ?? 0;
        dirSeen.set(v.headsign, i + 1);
        const c = dirColor(v.headsign);
        return n > 1 ? fadeColor(c, (i / (n - 1)) * 0.3) : c;
      });

      return {
        overlay: {
          title: `Linia ${line}`,
          color: DIR_COLORS[0],
          polylines: variants.map((v) => v.coords),
          polylineColors,
          stops: getLineStopPoints(store, line),
        },
        legend: dirOrder.slice(0, 2).map((sign) => ({
          color: dirColor(sign),
          label: sign || "(kierunek bez nazwy)",
        })),
      };
    },
    [showToast],
  );

  const handleShowLine = useCallback(
    async (line: string, force = false) => {
      const built = await buildLineOverlay(line);
      if (!built) return;
      const alreadyShown = !force && brigadeOverlay?.title === built.overlay.title;
      setBrigadeOverlay(alreadyShown ? null : built.overlay);
      // Krótka legenda: kolor kierunku → nazwa (headsign).
      setLineLegend(alreadyShown ? null : built.legend);
      // Na telefonie chowamy panel — trasa linii widoczna na mapie.
      if (window.innerWidth < 1024) useSidebarNavigation.getState().setOpen(false);
    },
    [brigadeOverlay, buildLineOverlay],
  );

  // Poprawa trasy: podgląd wariantu (jedna ścieżka, pomarańczowa).
  const handlePreviewShape = useCallback((coords: Array<[number, number]>, title: string) => {
    setBrigadeOverlay({
      title,
      color: "#f59e0b",
      polylines: [coords],
      polylineColors: ["#f59e0b"],
      stops: [],
    });
  }, []);

  // Poprawa trasy: po akceptacji przerysowujemy trasę linii (z override).
  const handleLineFixed = useCallback(
    (line: string) => {
      void handleShowLine(line, true);
    },
    [handleShowLine],
  );

  // Edycja przebiegu: operacje na wierzchołkach — obsługuje hook
  // useShapeEditSession (historia + OSRM), tutaj tylko przekaźniki.

  // Synchronizacja nadpisań z opublikowanego pliku w repo (GitHub) —
  // dzięki temu zmiany „Poprawy trasy” i nadpisania geometrii widać
  // u wszystkich użytkowników (bez konfiguracji po ich stronie).
  // Gdy użytkownik nie ustawił własnego repo — używamy domyślnego
  // repozytorium aplikacji (tam publikuje planista).
  const DEFAULT_PUBLISH = {
    owner: "Drytcha",
    repo: "Mapa2",
    branch: "main",
    path: "routes/overrides.json",
  } as const;
  useEffect(() => {
    const cfg = loadPublishConfig() ?? DEFAULT_PUBLISH;
    void (async () => {
      const remote = await fetchRemoteOverridesFile(cfg);
      if (!remote) return;
      const changed = adoptOverridesFile(remote);
      // Przyjęte edycje przebiegów → do store (jeśli GTFS już wczytany).
      if (changed) {
        const store = getGtfsStore();
        if (store) applyShapeEdits(store);
      }
    })();
  }, []);

  // Legenda kierunków istnieje tylko przy aktywnej trasie linii
  // (przy brygadach/kursach overlay zmieniany z innych miejsc).
  useEffect(() => {
    if (!brigadeOverlay || !brigadeOverlay.title.startsWith("Linia ")) setLineLegend(null);
  }, [brigadeOverlay]);

  const handleShowJourney = useCallback(
    (j: Journey) => {
      const busLeg = j.legs.find((l) => l.type === "bus") as { line: string } | undefined;
      if (busLeg) void handleShowLine(busLeg.line);
      showToast(`Połączenie: ${formatClock(j.departMs)} → ${formatClock(j.arriveMs)}`);
    },
    [handleShowLine, showToast],
  );

  // Overlay trasy kursu (CoursePanel): ten sam przełącznik „Na mapie / Zdejmij”
  // co w kursówkach — drugi klik na ten sam kurs zdejmuje.
  const handleShowCourseOverlay = useCallback(
    (overlay: import("./lib/engine/gtfsStore").BrigadeShapeOverlay) => {
      setBrigadeOverlay((prev) => (prev?.title === overlay.title ? null : overlay));
    },
    [],
  );

  // Geolokacja z automatu przy starcie (jak stara wersja — useUserLocation
  // autoStart): pytamy o zgodę bez klikania i śledzimy pozycję na bieżąco —
  // niebieska kropka na mapie oraz auto-start w planerze dojazdu. Drobne
  // drgania GPS pomijamy (emit dopiero przy ruchu ≥1,5 m), żeby każdy odczyt
  // nie przerysowywał aplikacji. Odmowa milczy — jawne próby (nawigacja,
  // przycisk „Moja lokalizacja”) mają własne komunikaty.
  const lastGeoEmitRef = useRef<{ lat: number; lon: number } | null>(null);
  useEffect(() => {
    if (!navigator.geolocation) return;
    const watchId = navigator.geolocation.watchPosition(
      (p) => {
        const lat = p.coords.latitude;
        const lon = p.coords.longitude;
        const prev = lastGeoEmitRef.current;
        if (prev && distanceM([prev.lat, prev.lon], [lat, lon]) < 1.5) return;
        lastGeoEmitRef.current = { lat, lon };
        setUserPos({ lat, lon });
      },
      () => undefined,
      { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, []);

  // Auto-centrowanie raz przy pierwszej pozycji (jak stara wersja): tylko
  // gdy GPS jest blisko przystanku (≤350 m) — nie porzucamy Wałbrzycha.
  const autoCenteredGeoRef = useRef(false);
  useEffect(() => {
    if (!userPos || autoCenteredGeoRef.current) return;
    autoCenteredGeoRef.current = true;
    const nearStop = stops.some(
      (s) => distanceM([userPos.lat, userPos.lon], [s.lat, s.lon]) <= 350,
    );
    if (!nearStop) return;
    const map = mapRef.current;
    // Zoom ≥15: dopiero od 14.5 renderują się klikalne przystanki
    // (MIN_STOP_ZOOM) — bez tego „koniec na przystanku” byłby nieosiągalny.
    if (map)
      map.flyTo([userPos.lat, userPos.lon], Math.max(map.getZoom(), 15), {
        duration: 0.8,
      });
  }, [userPos, stops]);

  // Geolokacja przy aktywnej nawigacji (przycisk „Nawiguj”) — wyższa
  // dokładność; po zakończeniu nawigacji ostatnia pozycja zostaje
  // (kropka na mapie + planer dojazdu).
  useEffect(() => {
    if (!driverNav) return;
    if (!navigator.geolocation) {
      showToast("Ta przeglądarka nie udostępnia lokalizacji — nawigacja nie działa.");
      return;
    }
    const watchId = navigator.geolocation.watchPosition(
      (p) => setUserPos({ lat: p.coords.latitude, lon: p.coords.longitude }),
      () => showToast("Brak zgody na lokalizację — włącz GPS i zgodę dla tej strony."),
      { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 },
    );
    return () => navigator.geolocation.clearWatch(watchId);
  }, [driverNav, showToast]);

  // Na telefonie panel zakrywa całą mapę — po pokazaniu trasy / starcie jazdy
  // zwijamy panel, żeby było widać mapę; jazda i nawigacja trwają dalej
  // (panel jest tylko ukryty, nie odmontowany).
  const hidePanelOnMobile = useCallback(() => {
    if (window.innerWidth < 1024) useSidebarNavigation.getState().setOpen(false);
  }, []);

  const handleStartNav = useCallback(
    (nav: DriverNav) => {
      setDriverNav(nav);
      hidePanelOnMobile();
    },
    [hidePanelOnMobile],
  );

  // Status nawigacji dla karty na mapie (przeliczany przy każdym renderze —
  // pozycja GPS odświeża się co kilka sekund).
  const navNow =
    driverNav && userPos ? navStatus(driverNav, userPos.lat, userPos.lon, Date.now()) : null;

  // Widok z raila ma pierwszeństwo nad selekcją na mapie (przystanek/pojazd/
  // odjazd) — wybór w panelu bocznym nie może blokować innych paneli.
  const panelView: SidebarView = view;

  // Edycja przebiegu żyje w panelach Poprawa trasy i Nowe trasy.
  useEffect(() => {
    if (panelView !== "lineFix" && panelView !== "newRoutes") shapeEditor.cancel();
  }, [panelView, shapeEditor]);

  // Gdy na mapie leży trasa (overlay linii/kursu), na mapie zostają tylko
  // przystanki leżące na niej — inne w okolicy kolidują z wyborem trasy
  // i łatwo o pomylenie. Podgląd wariantu (bez listy przystanków) nie filtruje.
  const mapStops = useMemo(() => {
    const routeStops = brigadeOverlay?.stops;
    if (!routeStops || routeStops.length === 0) return stops;
    // Ten sam przystanek = ta sama nazwa ALBO lokalizacja (≤30 m). Nazwa
    // ratuje okno, w którym lista bazowa jest jeszcze migawką (seed), a
    // overlay już z GTFS — wtedy koordynaty obu źródeł mogą się różnić.
    const onRoute = (s: { name: string; lat: number; lon: number }) =>
      routeStops.some(
        (r) =>
          distanceM([s.lat, s.lon], [r.lat, r.lon]) <= 30 ||
          s.name.trim().toLowerCase() === r.name.trim().toLowerCase(),
      );
    return stops.filter(onRoute);
  }, [stops, brigadeOverlay]);

  return (
    <div className="relative h-screen w-full overflow-hidden bg-[#0b1220] text-slate-100">
      <MapView
        onSegmentPickVertex={shapeEditor.pickSegmentVertex}
        stops={mapStops}
        vehicles={vehicles}
        mapStyle={mapStyle}
        showStops={visibility.stops}
        showBuses={visibility.buses}
        selectedVehicleId={selectedVehicle?.vehicleId ?? null}
        selectedStopId={selectedStop?.id ?? null}
        routeCoords={workspace.routeCoords}
        brigadeOverlay={brigadeOverlay}
        userPos={userPos}
        waypoints={workspace.waypoints}
        signals={workspace.signals}
        showSignals={visibility.signals}
        onSelectStop={handleSelectStop}
        onSelectVehicle={handleSelectVehicle}
        onMapClick={handleMapClick}
        onMoveWaypoint={workspace.moveWaypoint}
        onRemoveWaypoint={workspace.removeWaypoint}
        editSession={shapeEditor.session}
        onMoveShapeVertex={shapeEditor.moveVertex}
        onRemoveShapeVertex={shapeEditor.removeVertex}
        onInsertShapeVertex={shapeEditor.insertVertexAt}
        mapRef={mapRef}
      />

      {/* Krótka legenda kierunków trasy linii (prawa strona, nad zoomem). */}
      {lineLegend && lineLegend.length > 0 && (
        <div
          data-testid="line-legend"
          className="pointer-events-none fixed bottom-32 right-3 z-[1050] rounded-[8px] border border-white/15 bg-[#0b1220]/90 px-2 py-1.5 backdrop-blur"
        >
          <p className="mb-1 text-2xs font-bold uppercase tracking-wide text-slate-400">
            Kierunki linii
          </p>
          <div className="flex flex-col gap-1">
            {lineLegend.map((e) => (
              <div key={e.color + e.label} className="flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="h-2.5 w-5 shrink-0 rounded-sm"
                  style={{ background: e.color }}
                />
                <span className="max-w-[190px] truncate text-mini text-slate-200">{e.label}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* HUD nawigacji kursu — jazda po kursie przy zwiniętym panelu
          (na telefonie to główny interfejs podczas przejazdu). */}
      {!driverNav && <CourseNavHud />}

      {/* Nawigacja kierowcy — karta nad mapą (działa także przy zwiniętym panelu). */}
      {driverNav && (
        <div
          data-testid="driver-nav-card"
          className="fixed bottom-14 left-14 right-3 z-[1200] rounded-[12px] border border-emerald-500/40 bg-[#0b1220]/95 p-2.5 shadow-[0_8px_30px_rgba(0,0,0,0.5)] backdrop-blur sm:left-auto sm:right-3 sm:w-[330px]"
        >
          <div className="flex items-start justify-between gap-2">
            <p className="text-mini font-bold text-emerald-300">🧭 {driverNav.title}</p>
            <button
              type="button"
              aria-label="Zakończ nawigację"
              onClick={() => setDriverNav(null)}
              className="rounded px-1.5 text-slate-400 hover:bg-white/10"
            >
              ✕
            </button>
          </div>
          {navNow ? (
            <div className="mt-1 flex flex-col gap-0.5 text-2xs text-slate-200">
              <span>
                <span className="text-slate-400">Kolejny przystanek:</span>{" "}
                <strong>{navNow.nextStopName}</strong>{" "}
                <span className="text-slate-400">
                  (
                  {navNow.distToNextM >= 1000
                    ? `${(navNow.distToNextM / 1000).toFixed(1)} km`
                    : `${Math.round(navNow.distToNextM)} m`}
                  )
                </span>
              </span>
              <span>
                <span className="text-slate-400">Do końca:</span>{" "}
                {(navNow.remainingM / 1000).toFixed(1)} km ·{" "}
                <span className="text-slate-400">ETA</span>{" "}
                <strong className="font-mono">{formatClock(navNow.etaMs)}</strong>
              </span>
              <span>
                <span className="text-slate-400">Opóźnienie względem rozkładu:</span>{" "}
                <strong className={navNow.delayMin > 0 ? "text-amber-300" : "text-emerald-300"}>
                  {navNow.delayMin > 0 ? `+${navNow.delayMin}` : navNow.delayMin} min
                </strong>
              </span>
            </div>
          ) : (
            <p className="mt-1 text-2xs text-slate-400">
              Ustalam pozycję GPS… (potrzebna zgoda na lokalizację)
            </p>
          )}
        </div>
      )}

      <details
        className="fixed right-3 top-3"
        style={{ zIndex: LAYERS.mapHud }}
        onKeyDown={(e) => {
          if (e.key === "Escape") e.currentTarget.open = false;
        }}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) e.currentTarget.open = false;
        }}
      >
        <summary
          aria-label="Informacje o mapie i pojazdach"
          title="Informacje"
          className="ml-auto flex h-10 w-10 cursor-pointer list-none items-center justify-center rounded-full border border-white/20 bg-[#0b1220] text-white shadow-lg"
        >
          <Info size={22} />
        </summary>
        <div
          tabIndex={-1}
          className="mt-2 flex max-h-[65dvh] w-[min(290px,calc(100vw-4.5rem))] flex-col gap-2 overflow-auto rounded-xl border border-white/15 bg-[#0b1220] p-3 text-white shadow-lg"
        >
          <strong>Informacje o mapie</strong>
          <Pill>{fleetLoading ? "Pobieranie GPS…" : `GPS: ${vehicles.length} wozów`}</Pill>
          <Pill>
            Mybus:{" "}
            {mybus.status === "ok"
              ? `połączono · ${mybus.vehicles.length} pojazdów`
              : mybus.status === "error"
                ? "błąd połączenia"
                : "łączę…"}
          </Pill>
          {summary && (
            <Pill>
              Śr. opóźnienie: {Math.round(summary.avgDelaySeconds / 60)} min · korki:{" "}
              {summary.congestionLevel}
            </Pill>
          )}
          {lastFetchAt && <Pill>Ostatnia kopia: {formatClock(lastFetchAt)}</Pill>}
          {!online && <Pill>Dane z ostatniej kopii (nieaktualne) — brak sieci</Pill>}
          {fleetError && (
            <div className="rounded-[10px] border border-red-500/40 bg-red-500/10 px-3 py-2 text-mini">
              {fleetError}{" "}
              <button type="button" onClick={() => void refresh()} className="underline">
                Spróbuj ponownie
              </button>
            </div>
          )}
          <div className="border-t border-white/15 pt-2 text-mini">
            <a className="underline" href="https://leafletjs.com/" target="_blank" rel="noreferrer">
              Leaflet
            </a>{" "}
            ·{" "}
            <a
              className="underline"
              href="https://www.openstreetmap.org/copyright"
              target="_blank"
              rel="noreferrer"
            >
              © OpenStreetMap contributors
            </a>
            {mapStyle === "satellite" && (
              <a
                className="block underline"
                href="https://www.arcgis.com/home/item.html?id=10df2279f9684e4a9f6a7f08febac2a9"
                target="_blank"
                rel="noreferrer"
              >
                Esri World Imagery
              </a>
            )}
          </div>
        </div>
      </details>

      <MapInfoSidebar
        onNavigate={handleNavigate}
        isStaff={role === "planner" || role === "dispatcher"}
        staffLabel={role === "dispatcher" ? "Dyspozytor" : "Planista"}
        onOpenStaffLogin={() => setStaffLoginOpen(true)}
        onLogout={handleStaffLogout}
      >
        <Suspense
          fallback={
            <p className="p-3" role="status">
              Wczytywanie panelu…
            </p>
          }
        >
          {panelView === "planner" && (
            <PlannerPanel
              stops={stops}
              setWaypoints={workspace.setWaypoints}
              onRoute={workspace.showRoute}
              waypoints={workspace.waypoints}
              pickActive={workspace.routePick}
              onTogglePick={() => workspace.setRoutePick(!workspace.routePick)}
              onClear={() => {
                workspace.clearWaypoints();
                workspace.clearRoute();
                workspace.setSignals([]);
              }}
              signals={workspace.signals}
            />
          )}
          {panelView === "trip" && (
            <TripPlannerPanel
              onPickOnMap={(target) => {
                workspace.setPickTarget(target);
                showToast("Kliknij na mapie lub na przystanek, aby wybrać punkt (Esc anuluje).");
              }}
              onShowJourney={handleShowJourney}
              userPos={userPos}
              pickedFromMap={workspace.picked}
              onPickedApplied={() => workspace.setPicked(null)}
            />
          )}
          {panelView === "mileage" && <MileagePanel />}
          {panelView === "kursowki" && (
            <KursowkiPanel
              onPreviewCourse={(departure) => {
                setSelectedDeparture(departure);
                setCourseFrom("kursowki");
                setView("course");
              }}
              onShowBrigadeOverlay={(overlay) =>
                setBrigadeOverlay((prev) => (prev?.title === overlay.title ? null : overlay))
              }
              activeBrigadeOverlayTitle={brigadeOverlay?.title ?? null}
            />
          )}
          {panelView === "feedHistory" && role === "planner" && <FeedHistoryPanel />}
          {panelView === "analytics" && <AnalyticsPanel summary={summary} />}
          {panelView === "history" && <HistoryPanel />}
          {panelView === "lines" && <LinesPanel onShowLine={handleShowLine} />}
          {panelView === "lineFix" && (
            <LineFixPanel
              onPreviewShape={handlePreviewShape}
              onAccept={handleLineFixed}
              editor={shapeEditor}
            />
          )}
          {panelView === "newRoutes" && (
            <NewRoutesPanel editor={shapeEditor} onPreviewShape={handlePreviewShape} />
          )}
          {panelView === "favorites" && <FavoritesPanel />}
          {panelView === "settings" && <SettingsPanel onRoleChange={(_r, msg) => showToast(msg)} />}
          {panelView === "bus" && selectedVehicle && (
            <BusCard
              vehicle={
                vehicles.find((v) => v.vehicleId === selectedVehicle.vehicleId) ?? selectedVehicle
              }
              onClose={() => {
                setSelectedVehicle(null);
                setView("home");
                setOpen(false);
                navigateToView(null);
              }}
              onShowCourse={() => {
                setSelectedDeparture(undefined as never);
                setView("course");
              }}
            />
          )}
          {panelView === "bus" && !selectedVehicle && (
            <p className="p-3 text-mini text-slate-400">Wybierz autobus na mapie.</p>
          )}
          {panelView === "stop" && selectedStop && (
            <StopCard
              stop={selectedStop}
              onClose={() => {
                setSelectedStop(null);
                setView("home");
                setOpen(false);
                navigateToView(null);
              }}
              onPreviewCourse={(item) => {
                setSelectedDeparture(item);
                // Zostawiamy selectedStop — po zamknięciu przebiegu wracamy do tego przystanku.
                setCourseFrom("stop");
                setView("course");
              }}
            />
          )}
          {panelView === "stop" && !selectedStop && (
            <p className="p-3 text-mini text-slate-400">Wybierz przystanek na mapie.</p>
          )}
          {panelView === "course" && (
            <CoursePanel
              vehicle={selectedVehicle ?? undefined}
              departure={selectedDeparture ?? undefined}
              onClose={() => {
                setSelectedDeparture(null);
                // Wyjście z kursu kończy odtwarzanie (HUD znika); zwinięcie
                // panelu (bez zamykania) jazdy nie przerywa.
                useCoursePlayback.getState().stop();
                // Po wyjściu z przebiegu kursu wracamy tam, skąd przyszliśmy
                // (Kursówki lub karta przystanku) — nie na ekran startowy „home”.
                setView(selectedVehicle ? "bus" : courseFrom);
              }}
              activeOverlayTitle={brigadeOverlay?.title ?? null}
              onShowOverlay={handleShowCourseOverlay}
              onStartNav={handleStartNav}
              onHidePanel={hidePanelOnMobile}
            />
          )}
        </Suspense>
      </MapInfoSidebar>

      <StaffLoginDialog
        open={staffLoginOpen}
        onClose={() => setStaffLoginOpen(false)}
        onSuccess={handleStaffLoginSuccess}
      />
      {toast && <Toast message={toast} onClose={() => setToast(null)} />}
    </div>
  );
}
