import ManualDutyEditor from "./ManualDutyEditor";
import { getStoredStaffSession } from "@/lib/auth";
import BrigadeOperatorOverrideEditor from "./BrigadeOperatorOverrideEditor";
import {
  applyManualAssignments,
  loadManualAssignments,
  manualDutyStorage,
  saveManualAssignments,
  type ManualDutyAssignment,
} from "@/lib/engine/manualDutyAssignments";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowLeftRight,
  Building2,
  BusFront,
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Crosshair,
  FileDown,
  Info,
  Loader2,
  Map as MapIcon,
  Navigation,
  Radio,
  RefreshCw,
  Search,
  X,
} from "lucide-react";
import { loadAllHistoryRecords, type HistoricalTripRecord } from "@/lib/analyticsHistoryStore";
import { observationsForBrigadeTrip } from "@/lib/brigadeObservations";
import { delayTone } from "@/lib/delayTone";
import type { ParsedArchiveBase } from "@/lib/engine/gtfsArchiveParser";
import {
  formatKilometres,
  formatKilometresExact,
  formatServiceHours,
  isTechnicalLine,
  summariseBrigade,
  summariseFleetByOperator,
} from "@/lib/brigadeMetrics";
import {
  formatWarsawClock,
  parseWarsawDateId,
  readStorageText,
  shiftWarsawDayStart,
  warsawDayKey,
  writeStorageText,
} from "@/lib/core/time";
import { onRuntimeEvent, subscribeSharedClock, useSharedClock } from "@/lib/core/runtimeHub";
import {
  dayTypeForDateKey,
  dayTypeForServiceId,
  describeBrigadeOperatorDefault,
  normalizeOverrideDateKey,
  pushBrigadeOperatorOverrideRemovalToServer,
  pushBrigadeOperatorOverrideToServer,
  removeBrigadeOperatorOverride,
  resolveBrigadeOperatorOverride,
  setBrigadeOperatorOverride,
  type BrigadeDayType,
  type BrigadeOverrideScope,
} from "@/lib/engine/brigadeOperatorOverrides";
import { dedupeLines, isPlannerOnlyLine } from "@/lib/core/text";
import {
  DEPOTS,
  depotById,
  depotForOperator,
  estimateDepotLegs,
  type DepotId,
} from "@/lib/depotLegs";
import {
  brigadeMatchesVehicle,
  buildBrigadesCsv,
  computeWorkSpans,
  describeServiceIds,
  formatBrigadeClock,
  formatBrigadeDate,
  getActiveDates,
  loadBrigades,
  loadBrigadeTrips,
  resolveBrigadeReference,
  shiftDateId,
  type BrigadeItem,
  type BrigadesResult,
  type BrigadeTripView,
} from "@/lib/engine/brigades";
import {
  ensureGtfsSeeded,
  getBrigadeShapeOverlay,
  getTripStopWaypoints,
  type GtfsLineItem,
} from "@/lib/engine/gtfsStore";
import {
  closestTimetableDate,
  timetableBlockForDate,
  timetableDayChoices,
  type TimetableDayChoices,
  type TimetableDayKind,
} from "@/lib/engine/dutyPdfDays";
import { OPERATOR_STYLES } from "@/lib/transit";
import {
  MAX_WAYPOINTS,
  type LiveBusVehicle,
  type WalbrzychOperatorKey,
  type Waypoint,
} from "@/lib/types";
import { cn } from "@/utils/cn";
import LineRestrictions from "./LineRestrictions";
import DutyMileageCalculator from "./DutyMileageCalculator";
import type { KursowkaShapeOverlay } from "./MapView";

interface Props {
  routes: GtfsLineItem[];
  liveVehicles: LiveBusVehicle[];
  onSelectBus: (bus: LiveBusVehicle) => void;
  onShowShapeOverlay?: (overlay: KursowkaShapeOverlay) => void;
  onSimulate?: (ids: string[], dateId: string) => void;
  onPreviewCourse?: (tripId: string, dateId: string) => Promise<boolean>;
  onLoadTripToPlanner: (payload: {
    line: string;
    duty: string;
    waypoints: Waypoint[];
    departureTime?: string;
    headsign?: string;
  }) => void;
  initialKursowkaId?: string | null;
  initialKursowkaCode?: string | null;
  canLoadToPlanner?: boolean;
  /** Pełne metryki planisty (km, godziny, zmiany, rozliczenie firm i linii). */
  showTechnicalNotes?: boolean;
  /**
   * Wybór zajezdni i wyliczenia dojazdu (WY) / zjazdu (ZJ) dla brygady.
   * Włączane wyłącznie dla roli planisty — zwykły użytkownik nie widzi
   * ani wyboru, ani wyników, nawet gdy prześle mu się panel służbowy.
   */
  showDepotLegs?: boolean;
  /**
   * Katalog brygad policzony w tle przez preload kursówek (`loadBrigades`
   * dla linii `all` i bieżącego dnia). Użyty raz, tylko gdy bieżący widok
   * startowy jest dokładnie tym katalogiem — inaczej panel ładuje sam.
   */
  preloadedResult?: { dateId: string; result: BrigadesResult } | null;
  /** Wąski widok osadzony w lewym sidebarze — wymusza układy jednowierszowe/dwukolumnowe bez łamania po szerokości okna. */
  compact?: boolean;
}

const DEFAULT_LINE = "all";

/**
 * Linia z linku `#/walbrzych/brigades/<linia>`. Parametr `?date=` bywa jeszcze
 * w starych zakładkach/linkach, ale celowo jest ignorowany: panel zawsze
 * startuje od dzisiejszego dnia i nigdzie nie zapisuje wybranej daty
 * (ani w adresie URL, ani w storage przeglądarki), żeby po ponownym otwarciu
 * — także następnego dnia — nie wracać do stale wybranego dnia.
 */
function parseHashLineId(): string | null {
  if (typeof window === "undefined") return null;
  const match = window.location.hash.match(/#\/walbrzych\/brigades\/([^?]+)/);
  return match ? decodeURIComponent(match[1]) : null;
}

function OperatorBadge({
  operatorKey,
  compact = false,
}: {
  operatorKey: WalbrzychOperatorKey;
  compact?: boolean;
}) {
  const style = OPERATOR_STYLES[operatorKey];
  return (
    <span
      className={cn(
        // `ctl-h-*` rośnie ze skalą: 10-pikselowa etykieta „MZUK” wydostawała
        // się z 20-pikselowego pudełka przy „A+”.
        "inline-flex shrink-0 items-center justify-center rounded font-extrabold tracking-[0.03em]",
        compact ? "ctl-h-4 items-center px-1 text-tiny" : "ctl-h-5 items-center px-1.5 text-tiny",
      )}
      style={{ backgroundColor: style.bg, color: style.fg }}
    >
      {style.label}
    </span>
  );
}

function CourseObservations({
  records,
  ready,
}: {
  records: HistoricalTripRecord[];
  ready: boolean;
}) {
  if (!ready) return <span className="text-tiny text-mute">Ładowanie GPS.</span>;
  if (!records.length)
    return <span className="text-tiny text-mute">Brak dopasowanej obserwacji GPS</span>;
  return (
    <div className="flex flex-col gap-1" data-testid="brigade-trip-observations">
      {records.map((record) => (
        <span key={record.id} className="text-tiny text-ink-soft">
          GPS #{record.vehicleId} · {formatBrigadeClock(record.firstSeenMs)}–
          {formatBrigadeClock(record.lastSeenMs)} · ostatni zapis:{" "}
          <strong className={delayTone(record.lastDelayMin)}>
            {record.lastDelayMin == null
              ? "brak pomiaru opóźnienia"
              : record.lastDelayMin > 0
                ? `opóźnienie ${record.lastDelayMin} min`
                : record.lastDelayMin < 0
                  ? `przyspieszenie ${Math.abs(record.lastDelayMin)} min`
                  : "0 min"}
          </strong>
        </span>
      ))}
    </div>
  );
}

export default function BrigadesPanel({
  routes,
  liveVehicles,
  onSelectBus,
  onShowShapeOverlay,
  onSimulate,
  onPreviewCourse,
  onLoadTripToPlanner,
  initialKursowkaId,
  initialKursowkaCode,
  canLoadToPlanner = true,
  showTechnicalNotes = false,
  showDepotLegs = false,
  preloadedResult = null,
  compact = false,
}: Props) {
  const initialLineId = useMemo(() => parseHashLineId(), []);
  const requested = useMemo(
    () => resolveBrigadeReference(initialKursowkaId, initialKursowkaCode),
    [initialKursowkaId, initialKursowkaCode],
  );
  /**
   * Kontrolki zapisu oznaczeń „brygada → firma" są **tylko dla służby**
   * (planista/dyspozytor). Zwykły użytkownik widzi wyłącznie skutek: firmę
   * brygady na plakietce i pigułkę obowiązującej reguły. Dzięki temu nie ma
   * konfliktu — użytkownik nie ma własnych ustawień, które przykrywałyby
   * wspólne oznaczenia z serwera.
   */
  const isStaff = Boolean(getStoredStaffSession());
  /**
   * Klucz zawartości `routes` (a nie referencji tablicy z propsa).
   *
   * Rodzic przekazuje nową tablicę przy każdym odświeżeniu GTFS, więc efekt
   * ładujący katalog brygad odpalał się od nowa, mimo że zestaw linii się nie
   * zmienił — a to pełne przeładowanie listy, utrata zaznaczenia i nowe
   * zapytania. Klucz zmienia się tylko wtedy, gdy zmieni się naprawdę coś,
   * co wpływa na wynik.
   */
  // `routes` czytane „na teraz” w efekcie ładującym: zależnością jest
  // `routesKey` (zawartość), a nie referencja tablicy z propsa.
  const routesRef = useRef(routes);
  routesRef.current = routes;
  const routesKey = useMemo(
    () =>
      routes
        .map((route) => `${route.id ?? route.shortName}|${route.shortName}`)
        .sort()
        .join(","),
    [routes],
  );
  const [lineId, setLineId] = useState(requested.lineId ?? initialLineId ?? DEFAULT_LINE);
  const [operatorFilter, setOperatorFilter] = useState<"all" | "mzuk" | "ska">(() => {
    const saved = readStorageText("mapa2.dutyOperator");
    return saved === "mzuk" || saved === "ska" ? saved : "all";
  });
  useEffect(() => {
    writeStorageText("mapa2.dutyOperator", operatorFilter);
  }, [operatorFilter]);
  // Wybrana przez planistę zajezdnia do liczenia dojazdu/zjazdu. Puste =
  // „dobierz wg przewoźnika wybranej brygady” (MZUK → Beethovena,
  // ŚKA → Ludowa). Zapis w storage tylko wtedy, gdy planista sam wybierze.
  const [depotChoice, setDepotChoice] = useState<DepotId | "">(() => {
    const saved = readStorageText("mapa2.dutyDepot");
    return saved === "mzuk" || saved === "ska" ? saved : "";
  });
  useEffect(() => {
    writeStorageText("mapa2.dutyDepot", depotChoice);
  }, [depotChoice]);
  const clock = useSharedClock(30000, true);
  // Zawsze dzisiejszy dzień przy otwarciu panelu. Wybrana w trakcie sesji data
  // żyje tylko w tym stanie komponentu — nie zapisujemy jej ani w adresie URL
  // (`?date=`), ani w cookies/localStorage, więc ponowne otwarcie, odświeżenie
  // strony i kolejny dzień zaczynają od „Dziś”, a nie od ostatnio wybranego dnia.
  const [dateId, setDateId] = useState(() => getActiveDates()[1].id);
  const [pendingBrigade, setPendingBrigade] = useState<string | null>(
    requested.brigadeNumber ?? null,
  );
  // Wartość „na teraz” dla efektu ładującego katalog: efekt nie ma prawa
  // zależeć od `pendingBrigade` (to by przeładowywało całą listę brygad po
  // każdym kliknięciu „pokaż brygadę”), ale musi wiedzieć, czy użytkownik
  // przyszedł tu z konkretną brygadą, żeby nie nadpisać wyboru pierwszą
  // pozycją listy.
  const pendingBrigadeRef = useRef(pendingBrigade);
  pendingBrigadeRef.current = pendingBrigade;
  // Przeładowanie katalogu z zachowaniem otwartej brygady (np. po zmianie
  // jej firmy w szczegółach) — `applyResult` przywraca wybór z tego refa.
  const restoreSelectionRef = useRef<string | null>(null);
  const [missingBrigade, setMissingBrigade] = useState<string | null>(null);
  // Katalog z preloadu kursówek pasuje do widoku startowego tylko dla
  // listy „wszystkie linie” (planista zawsze ładuje `all`, pasażer — gdy nie
  // przyszedł z konkretną linią) i dzisiejszego dnia. Wtedy lista jest od
  // pierwszej klatki i efekt ładujący nie musi nic pobierać.
  const preloadedForStart =
    preloadedResult &&
    preloadedResult.dateId === dateId &&
    (showTechnicalNotes || lineId.trim().toUpperCase() === "ALL")
      ? preloadedResult.result
      : null;
  const preloadedConsumedRef = useRef(false);
  // Wartości „na teraz” dla efektu ładującego: efekt zużywa preload tylko raz
  // przy pierwszym przebiegu i nie może od nich zależeć (zmiana daty/wyniku
  // odświeża się normalną ścieżką `loadBrigades`).
  const preloadedSnapRef = useRef(preloadedResult);
  preloadedSnapRef.current = preloadedResult;
  const preloadedForStartRef = useRef(preloadedForStart);
  preloadedForStartRef.current = preloadedForStart;
  const [result, setResult] = useState<BrigadesResult | null>(() => preloadedForStart);
  const [manualEditorOpen, setManualEditorOpen] = useState(false);
  const [manualByDate, setManualByDate] = useState<Record<string, ManualDutyAssignment[]>>({});
  const manualAssignments = useMemo(
    () =>
      showTechnicalNotes
        ? (manualByDate[dateId] ?? loadManualAssignments(manualDutyStorage(), dateId))
        : [],
    [dateId, manualByDate, showTechnicalNotes],
  );
  const plannerItems = useMemo(() => {
    if (!result) return [];
    const items =
      showTechnicalNotes && manualAssignments.length
        ? applyManualAssignments(result.items, manualAssignments).items
        : result.items;
    const line = lineId.trim().toUpperCase();
    return showTechnicalNotes && line !== "ALL"
      ? items.filter(
          (item) => item.unassigned || item.lineIds.includes(line) || item.primaryLine === line,
        )
      : items;
  }, [result, manualAssignments, lineId, showTechnicalNotes]);
  const [resultKey, setResultKey] = useState(() =>
    preloadedForStart ? `${lineId}|${dateId}` : "",
  );
  const resultKeyRef = useRef(resultKey);
  resultKeyRef.current = resultKey;
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const [detail, setDetail] = useState<BrigadeTripView[] | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [detailError, setDetailError] = useState("");
  const [shapeLoading, setShapeLoading] = useState(false);
  const [loadingTripId, setLoadingTripId] = useState<string | null>(null);
  const [previewingTripId, setPreviewingTripId] = useState<string | null>(null);
  const detailPane = useRef<HTMLElement>(null);
  const [mobileView, setMobileView] = useState<"list" | "detail">("list");
  useEffect(() => {
    if (mobileView !== "detail" || !selectedBlockId) return;
    const pane = detailPane.current;
    pane?.scrollIntoView?.({ block: "nearest" });
    const scroll = pane?.querySelector(".duty-trips-scroll");
    if (scroll) scroll.scrollTop = 0;
  }, [mobileView, selectedBlockId]);
  const [listLimit, setListLimit] = useState(100);
  const [reload, setReload] = useState(0);
  // Wybrany przez użytkownika zakres dni kontrolki „Firma" w szczegółach
  // brygady, kluczowany parą (brygada, dzień panelu); bez wyboru domyślnym
  // zakresem jest typ dnia tej brygady (z sufiksu usługi albo z daty).
  const [dutyScopeChoice, setDutyScopeChoice] = useState<{
    key: string;
    scope: BrigadeOverrideScope;
  } | null>(null);
  const [historyData, setHistoryData] = useState<{
    dateId: string;
    records: HistoricalTripRecord[];
    base: ParsedArchiveBase;
  } | null>(null);
  useEffect(() => {
    let cancelled = false;
    const dayMs = parseWarsawDateId(dateId);
    setHistoryData(null);
    if (!Number.isFinite(dayMs)) return;
    const refresh = () => {
      void Promise.all([
        loadAllHistoryRecords({
          fromDate: warsawDayKey(dayMs),
          toDate: warsawDayKey(shiftWarsawDayStart(dayMs, 1)),
        }),
        ensureGtfsSeeded(),
      ])
        .then(([records, store]) => {
          if (!cancelled) setHistoryData({ dateId, records, base: store.base });
        })
        .catch(() => {
          if (!cancelled) setHistoryData(null);
        });
    };
    refresh();
    // Wspólny zegar: pomija ticki w tle i współdzieli jeden timer z innymi panelami.
    const unsubscribe = subscribeSharedClock(120_000, refresh);
    return () => {
      cancelled = true;
      unsubscribe();
    };
  }, [dateId, reload]);

  const [pdfScope, setPdfScope] = useState<"duty" | "line" | "mzuk" | "ska" | "other">("duty");
  const [pdfDayKind, setPdfDayKind] = useState<"current" | TimetableDayKind>("current");
  const [pdfPickedDate, setPdfPickedDate] = useState("");
  const [pdfDates, setPdfDates] = useState<TimetableDayChoices | null>(null);
  const [pdfBusy, setPdfBusy] = useState(false);
  const [pdfError, setPdfError] = useState("");
  const originalHash = useRef<string | null>(null);
  const pdfDateChoices = pdfDayKind === "current" ? [] : (pdfDates?.[pdfDayKind] ?? []);
  const pdfExportDate =
    pdfDayKind === "current"
      ? dateId
      : pdfDateChoices.some((choice) => choice.dateId === pdfPickedDate)
        ? pdfPickedDate
        : closestTimetableDate(pdfDateChoices, dateId);

  useEffect(() => {
    if (!showTechnicalNotes) return;
    let cancelled = false;
    setPdfDates(null);
    void ensureGtfsSeeded()
      .then(({ base }) => {
        if (!cancelled)
          setPdfDates(
            timetableDayChoices(base.serviceIdsByDate, base.feedStartDate, base.feedEndDate),
          );
      })
      .catch(() => {
        if (!cancelled) setPdfDates({ weekday: [], saturday: [], sunday: [], tradingSunday: [] });
      });
    return () => {
      cancelled = true;
    };
  }, [showTechnicalNotes, reload]);

  useEffect(() => {
    originalHash.current = window.location.hash || "";
    return () => {
      const restore = originalHash.current;
      if (restore === null) return;
      // Przywracany adres też nie niesie daty: stary link mógł mieć `?date=…`
      // na końcu — po zamknięciu panelu nie zostawiamy go w pasku adresu.
      const cleaned = restore.replace(/([?&])date=\d{8}$/, "");
      window.history.replaceState(
        null,
        "",
        `${window.location.pathname}${window.location.search}${cleaned}`,
      );
    };
  }, []);

  useEffect(() => {
    return onRuntimeEvent("gtfs:updated", () => {
      setReload((v) => v + 1);
    });
  }, []);

  // Oznaczenia brygad i reguła „reszta brygad od dnia" zmieniają firmy brygad,
  // więc po ich zapisie (także z panelu nad listą albo z innego urządzenia)
  // katalog jest przeładowywany — badge, liczniki i CSV liczą się od nowa.
  useEffect(() => {
    return onRuntimeEvent("brigades:operator-overrides-updated", () => {
      setReload((v) => v + 1);
    });
  }, []);

  // W adresie zapisujemy tylko linię (żeby dało się linkować do brygad linii).
  // Daty celowo tu nie ma: zapisana w URL wracałaby po odświeżeniu strony,
  // przywróceniu sesji i następnego dnia jako „ostatnio wybrany dzień”
  // zamiast dzisiejszego. Pierwszy przebieg efektu usuwa też ewentualne
  // `?date=…` ze starego linku/zakładki.
  useEffect(() => {
    window.history.replaceState(
      null,
      "",
      `${window.location.pathname}${window.location.search}#/walbrzych/brigades/${encodeURIComponent(lineId)}`,
    );
  }, [lineId]);

  useEffect(() => {
    if (!routes.length || lineId === "all") return;
    if (!routes.some((route) => route.shortName.toUpperCase() === lineId.toUpperCase())) {
      setLineId("all");
    }
  }, [routes, lineId]);

  // Travellers never see planner-only "S" lines: hide their brigades and strip them from mixed ones.
  //
  // UWAGA (React #185): ten `useMemo` **nie może** tworzyć nowych obiektów.
  // Wcześniej zwracał `{ ...item, trips, lineIds, tripCount }`, więc każde
  // wywołanie dawało świeże referencje. Efekt niżej robi `setDetail(item.trips)`,
  // co wymusza render → memo liczy się od nowa → nowe referencje → efekt →
  // `setDetail` … i React po ~50 iteracjach przerywa „Maximum update depth
  // exceeded”, czyli #185. Lista pozycji jest tylko do wyświetlania, więc
  // filtrujemy płytko (bez kopiowania) i zachowujemy tożsamość elementów.
  const visibleItems = useMemo(() => {
    const items = plannerItems;
    if (showTechnicalNotes)
      return canLoadToPlanner ? items : items.filter((item) => !item.unassigned);
    return items.filter(
      (item) =>
        !item.unassigned &&
        (item.trips.some((trip) => !isPlannerOnlyLine(trip.lineId)) ||
          item.lineIds.some((line) => !isPlannerOnlyLine(line))),
    );
  }, [plannerItems, showTechnicalNotes, canLoadToPlanner]);

  useEffect(() => {
    const routes = routesRef.current;
    if (!routes.length) return;
    let cancelled = false;
    const applyResult = (data: BrigadesResult) => {
      setResult(data);
      setResultKey(`${lineId}|${dateId}`);
      const firstVisible = showTechnicalNotes
        ? data.items.find(
            (item) =>
              (canLoadToPlanner || !item.unassigned) &&
              (lineId === "all" ||
                item.unassigned ||
                item.lineIds.includes(lineId.toUpperCase()) ||
                item.primaryLine === lineId.toUpperCase()),
          )
        : data.items.find(
            (item) =>
              !item.unassigned &&
              (!isPlannerOnlyLine(item.primaryLine) ||
                item.lineIds.some((line) => !isPlannerOnlyLine(line))),
          );
      const restoreId = restoreSelectionRef.current;
      restoreSelectionRef.current = null;
      if (restoreId && data.items.some((item) => item.blockId === restoreId)) {
        setSelectedBlockId(restoreId);
      } else if (firstVisible && !pendingBrigadeRef.current) {
        setSelectedBlockId(firstVisible.blockId);
      }
    };
    // Preload kursówek policzył już katalog dla widoku startowego
    // (initializer powyżej). Zużywamy go raz i synchronicznie — bez
    // spinnera i bez ponownego liczenia `loadBrigades`.
    const preloadedSnap = preloadedSnapRef.current;
    const preloadedStart = preloadedForStartRef.current;
    if (
      !preloadedConsumedRef.current &&
      preloadedSnap &&
      preloadedStart &&
      preloadedSnap.dateId === dateId &&
      (showTechnicalNotes || lineId.trim().toUpperCase() === "ALL") &&
      resultKeyRef.current === `${lineId}|${dateId}`
    ) {
      preloadedConsumedRef.current = true;
      applyResult(preloadedStart);
      return () => {
        cancelled = true;
      };
    }
    setLoading(true);
    setError("");
    setMissingBrigade(null);
    setResult(null);
    setResultKey("");
    if (!restoreSelectionRef.current) {
      setSelectedBlockId(null);
      setMobileView("list");
    }
    setDetail(null);
    setListLimit(100);
    loadBrigades(routes, showTechnicalNotes ? "all" : lineId, dateId)
      .then((data) => {
        if (!cancelled) applyResult(data);
      })
      .catch((cause) => {
        if (!cancelled) {
          restoreSelectionRef.current = null;
          setError(
            cause instanceof Error ? cause.message : "Nie udało się wczytać katalogu brygad.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
    // `routes` to tablica z propsa — porównujemy zawartość, nie referencję.
  }, [routesKey, lineId, dateId, reload, canLoadToPlanner, showTechnicalNotes]);

  useEffect(() => {
    const item = visibleItems.find((entry) => entry.blockId === selectedBlockId);
    if (!item) {
      setDetail(null);
      setDetailLoading(false);
      return;
    }
    if (item.trips.length > 0) {
      setDetail(item.trips);
      setDetailLoading(false);
      setDetailError("");
      return;
    }
    let cancelled = false;
    setDetailLoading(true);
    setDetailError("");
    setDetail(null);
    loadBrigadeTrips(item)
      .then((trips) => {
        if (!cancelled) setDetail(trips);
      })
      .catch((cause) => {
        if (!cancelled) {
          setDetailError(
            cause instanceof Error ? cause.message : "Nie udało się wczytać kursów brygady.",
          );
        }
      })
      .finally(() => {
        if (!cancelled) setDetailLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [visibleItems, selectedBlockId]);

  const uniqueRoutes = useMemo(() => {
    const map = new Map<string, GtfsLineItem>();
    for (const route of routes) {
      const key = route.shortName.trim().toUpperCase();
      if (!key) continue;
      if (!showTechnicalNotes && isPlannerOnlyLine(key)) continue;
      if (!map.has(key)) map.set(key, route);
    }
    return [...map.values()];
  }, [routes, showTechnicalNotes]);

  const routeByShort = useMemo(
    () =>
      new Map(uniqueRoutes.map((route) => [route.shortName.trim().toUpperCase(), route] as const)),
    [uniqueRoutes],
  );
  // Daty Wczoraj/Dziś/Jutro liczymy ze współdzielonego zegara (tyknięcie co
  // 30 s), żeby przycisk „Dziś” nie wskazywał wczoraj, gdy panel zostaje
  // otwarty przez północną granicę dnia rozkładowego. `reload` niczego tu
  // nie zmienia, więc przeliczenie co najwyżej raz na 30 s nie szkodzi.
  const dates = useMemo(() => getActiveDates(clock), [clock]);

  const vehicleFor = (item: BrigadeItem) =>
    liveVehicles.find(
      (bus) =>
        (bus.tripServiceDate || dates[1].id) === dateId &&
        bus.dutyStatus === "confirmed" &&
        Boolean(bus.dutyCode) &&
        brigadeMatchesVehicle(item.number, bus.dutyCode ?? ""),
    );

  useEffect(() => {
    if (!pendingBrigade || !result || loading || resultKey !== `${lineId}|${dateId}`) {
      return;
    }
    const wanted = pendingBrigade.toUpperCase();
    const direct = visibleItems.find((item) => item.number.toUpperCase() === wanted);
    if (direct) {
      setSelectedBlockId(direct.blockId);
      setMobileView("detail");
      setPendingBrigade(null);
      return;
    }
    const [linePart, numberPart] = wanted.split("-");
    if (linePart && numberPart && lineId !== "all" && lineId.toUpperCase() !== linePart) {
      const hasLine = routes.some((route) => route.shortName.toUpperCase() === linePart);
      if (hasLine) {
        setLineId(linePart);
        return;
      }
    }
    setMissingBrigade(pendingBrigade);
    setPendingBrigade(null);
  }, [pendingBrigade, result, resultKey, loading, routes, lineId, dateId, visibleItems]);

  // Fleet summary across ALL brigades of current line/date (before operator & text search)
  const operatorCounts = useMemo(() => {
    const all = visibleItems;
    let mzuk = 0;
    let ska = 0;
    for (const item of all) {
      if (item.unassigned) continue;
      if (item.operatorKey === "mzuk") mzuk += 1;
      else if (item.operatorKey === "ska") ska += 1;
    }
    return { mzuk, ska, total: mzuk + ska };
  }, [visibleItems]);

  /**
   * Obowiązująca reguła domyślna „reszta brygad od dnia" dla dnia panelu —
   * pokazujemy ją jako pigułkę przy filtrach, żeby było widać, dlaczego
   * brygady bez własnego oznaczenia liczą się jako ŚKA (albo MZUK). Liczone
   * bez memo (kilka zakresów), więc po zapisie reguły i przeładowaniu listy
   * pigułka odświeża się sama, bez dokładania `reload` do zależności.
   */
  const defaultRule = describeBrigadeOperatorDefault(dateId);

  const filtered = useMemo(() => {
    const items = visibleItems;
    const byOp =
      operatorFilter === "all"
        ? items
        : items.filter((item) => item.operatorKey === operatorFilter);
    const rawTerm = query.trim();
    if (!rawTerm) return byOp;
    const upper = rawTerm.toUpperCase().replace(/\//g, "-");
    const lowerFold = rawTerm
      .toLowerCase()
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "");
    return byOp.filter(
      (item) =>
        item.number.toUpperCase().includes(upper) ||
        item.lineIds.some((line) => line.toUpperCase() === upper || line.includes(upper)) ||
        item.operatorLabel.toLowerCase().includes(lowerFold) ||
        (lowerFold === "ska" && item.operatorKey === "ska") ||
        item.trips.some(
          (t) =>
            t.destination.toUpperCase().includes(upper) ||
            t.firstStop.name.toUpperCase().includes(upper) ||
            t.lastStop.name.toUpperCase().includes(upper),
        ),
    );
  }, [visibleItems, operatorFilter, query]);

  const fleetSummary = useMemo(() => summariseFleetByOperator(filtered), [filtered]);

  const shown = useMemo(() => filtered.slice(0, listLimit), [filtered, listLimit]);
  const selected = visibleItems.find((entry) => entry.blockId === selectedBlockId) ?? null;

  const totalTrips = useMemo(
    () => filtered.reduce((sum, item) => sum + item.tripCount, 0),
    [filtered],
  );
  const gpsCount = useMemo(
    () => filtered.filter((item) => Boolean(vehicleFor(item))).length,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [filtered, liveVehicles],
  );

  const allowedTrips =
    detail?.filter((t) => showTechnicalNotes || !isPlannerOnlyLine(t.lineId)) ?? [];
  const shownDetail = allowedTrips.slice(0, 140);
  const historyByTrip = useMemo(() => {
    const indexed = new Map<string, HistoricalTripRecord[]>();
    for (const record of historyData?.records ?? []) {
      const prefix = `${record.dateId}|${record.vehicleId}|`;
      if (!record.id.startsWith(prefix)) continue;
      const id = record.id.slice(prefix.length);
      const values = indexed.get(id) ?? [];
      values.push(record);
      indexed.set(id, values);
    }
    return indexed;
  }, [historyData]);
  const selectedMetrics = useMemo(
    () =>
      selected?.metrics && detail === selected.trips
        ? selected.metrics
        : summariseBrigade(detail?.length ? detail : (selected?.trips ?? [])),
    [selected, detail],
  );
  const selectedLines = useMemo(
    () =>
      dedupeLines([
        ...(selected?.lineIds ?? []),
        ...(detail ?? []).map((trip) => trip.lineId).filter((line) => !isTechnicalLine(line)),
      ]),
    [selected, detail],
  );
  const selectedWorkSpans = useMemo(
    () =>
      detail?.length
        ? computeWorkSpans(detail.map((trip) => [trip.startMs, trip.endMs]))
        : (selected?.workSpans ?? []),
    [selected, detail],
  );

  // Dojazd/zjazd z zajezdni: tylko planista (`showTechnicalNotes &&
  // showDepotLegs`). Zwykły widok pasażera nie dostaje ani wyboru
  // zajezdni, ani tych wyliczeń — blok w ogóle nie powstaje w DOM.
  const depotLegsEnabled = showTechnicalNotes && showDepotLegs;
  const selectedDepot = depotById(depotChoice) ?? depotForOperator(selected?.operatorKey) ?? null;
  const depotLegs = useMemo(
    () =>
      depotLegsEnabled && selected && !selected.unassigned && selectedDepot
        ? estimateDepotLegs(selectedDepot, detail?.length ? detail : selected.trips)
        : null,
    [depotLegsEnabled, selected, selectedDepot, detail],
  );

  const displayDuty = (value: string) => value.replace(/-([0-9]+)$/, "/$1");

  const badgeStyle = (item: BrigadeItem) => {
    const route = routeByShort.get((item.primaryLine || item.lineIds[0] || lineId).toUpperCase());
    return {
      backgroundColor: route?.color ?? "#0d4f3b",
      color: route?.textColor ?? "#ffffff",
    };
  };

  const lineBadge = (line: string, small = false) => {
    const route = routeByShort.get(line.toUpperCase());
    return (
      <span
        className={cn(
          "metric inline-flex shrink-0 items-center justify-center rounded font-extrabold",
          small
            ? "ctl-h-5 items-center min-w-[22px] px-1 text-mini"
            : "ctl-h-6 items-center min-w-[26px] px-1 text-2sm",
        )}
        style={{
          backgroundColor: route?.color ?? "#0d4f3b",
          color: route?.textColor ?? "#ffffff",
        }}
      >
        {line}
      </span>
    );
  };

  const loadBrigadeTerminalsToPlanner = (item: BrigadeItem) => {
    if (!detail?.length) return;
    const points: Waypoint[] = [];
    const seen = new Set<string>();
    for (const trip of detail) {
      for (const stop of [trip.firstStop, trip.lastStop]) {
        if (stop.lat === undefined || stop.lon === undefined) continue;
        const key = `${stop.lat.toFixed(6)},${stop.lon.toFixed(6)}`;
        if (seen.has(key)) continue;
        seen.add(key);
        points.push({
          id: `brigade-${item.blockId}-${points.length}`,
          label: `${stop.name}, Polska`,
          short: stop.name.slice(0, 46),
          lat: stop.lat,
          lon: stop.lon,
        });
        if (points.length >= MAX_WAYPOINTS) break;
      }
      if (points.length >= MAX_WAYPOINTS) break;
    }
    if (points.length < 2) {
      setDetailError("Brak współrzędnych przystanków dla tej brygady.");
      return;
    }
    const firstClock = formatWarsawClock(detail[0].startMs);
    onLoadTripToPlanner({
      line: item.primaryLine || item.lineIds[0] || "2",
      duty: item.unassigned ? "" : displayDuty(item.number),
      waypoints: points,
      departureTime: firstClock,
      headsign: `${item.operatorLabel} · ${detail.length} kursów`,
    });
  };

  const loadSingleTripToPlanner = async (item: BrigadeItem, trip: BrigadeTripView) => {
    setLoadingTripId(trip.id);
    try {
      const stops = await getTripStopWaypoints(trip.id);
      let sampled = stops;
      if (sampled.length > MAX_WAYPOINTS) {
        // Always preserve first & last stop and evenly sample intermediate stops
        const innerCount = MAX_WAYPOINTS - 2;
        const step = (sampled.length - 2) / innerCount;
        const middle = Array.from({ length: innerCount }, (_, idx) => {
          return sampled[1 + Math.floor(idx * step)];
        });
        sampled = [sampled[0], ...middle, sampled[sampled.length - 1]];
      }
      const waypoints: Waypoint[] =
        sampled.length >= 2
          ? sampled.map((s, idx) => ({
              id: `trip-${trip.id}-${idx}`,
              label: `Przystanek autobusowy ${s.name}, Polska`,
              short: s.name.slice(0, 46),
              lat: s.lat,
              lon: s.lon,
            }))
          : [trip.firstStop, trip.lastStop]
              .filter((s) => s.lat !== undefined && s.lon !== undefined)
              .map((s, idx) => ({
                id: `trip-${trip.id}-${idx}`,
                label: `${s.name}, Polska`,
                short: s.name.slice(0, 46),
                lat: s.lat!,
                lon: s.lon!,
              }));

      if (waypoints.length < 2) {
        setDetailError("Brak współrzędnych przystanków tego kursu.");
        return;
      }

      onLoadTripToPlanner({
        line: trip.lineId,
        duty: item.unassigned ? "" : displayDuty(item.number),
        waypoints,
        departureTime: formatBrigadeClock(trip.startMs),
        headsign: `${trip.firstStop.name} → ${trip.lastStop.name}`,
      });
    } finally {
      setLoadingTripId(null);
    }
  };

  /** Domyślny zakres dni otwartej brygady: z sufiksu jej usług, ostatecznie z dnia panelu. */
  const derivedDutyScope: BrigadeDayType =
    (selected && !selected.unassigned
      ? selected.serviceIds.map((sid) => dayTypeForServiceId(sid)).find((t) => t !== null)
      : null) ??
    dayTypeForDateKey(normalizeOverrideDateKey(dateId)) ??
    "RS";
  const dutyScopeKey = `${selectedBlockId ?? ""}|${dateId}`;
  const dutyScope: BrigadeOverrideScope =
    dutyScopeChoice?.key === dutyScopeKey ? dutyScopeChoice.scope : derivedDutyScope;

  /**
   * Zmiana firmy otwartej brygady jedną kontrolką (select albo guzik
   * w nagłówku szczegółów, tylko dla służby): zapisuje oznaczenie od dnia
   * panelu dla wybranego zakresu dni (domyślnie typu dnia tej brygady) —
   * lokalnie od razu i na serwerze, żeby widzieli je wszyscy — a katalog
   * przeładowuje subskrypcja `brigades:operator-overrides-updated`
   * (badge, liczenie i CSV liczą się od nowa).
   */
  const applyDutyOperatorOverride = async (value: string) => {
    if (!selected || selected.unassigned) return;
    const dateKey = normalizeOverrideDateKey(dateId);
    if (!dateKey) return;
    restoreSelectionRef.current = selectedBlockId;
    if (value === "ska" || value === "mzuk") {
      setBrigadeOperatorOverride(selected.number, value, dateKey, dutyScope);
      void pushBrigadeOperatorOverrideToServer({
        brigade: selected.number,
        fromDate: dateKey,
        operator: value,
        dayType: dutyScope,
      });
    } else {
      removeBrigadeOperatorOverride(selected.number, dateKey, dutyScope);
      void pushBrigadeOperatorOverrideRemovalToServer(selected.number, dateKey, dutyScope);
    }
    // Przeładowanie katalogu robi subskrypcja `brigades:operator-overrides-updated`
    // (oba zapisy emitują to zdarzenie) — bez podwójnego pobierania brygad.
  };

  /**
   * Jedno kliknięcie zmienia firmę otwartej kursówki na „tę drugą" (MZUK ↔ ŚKA).
   * Korzysta z tej samej ścieżki zapisu co select „Firma" — oznaczenie od dnia
   * panelu, lokalnie od razu i na serwerze po zalogowaniu jako planista — więc
   * guzik działa także dla brygad, którym automat GTFS przypisał inną firmę.
   */
  const toggleDutyOperator = async () => {
    if (!selected || selected.unassigned) return;
    const target: "ska" | "mzuk" = selected.operatorKey === "mzuk" ? "ska" : "mzuk";
    await applyDutyOperatorOverride(target);
  };

  const handlePreviewShapeOnMap = async (item: BrigadeItem, unique = false) => {
    if (!onShowShapeOverlay || !detail?.length) return;
    setShapeLoading(true);
    try {
      const route = routeByShort.get((item.primaryLine || item.lineIds[0] || "").toUpperCase());
      const overlay = await getBrigadeShapeOverlay(
        `Brygada ${displayDuty(item.number)} (${item.operatorLabel})`,
        route?.color ?? "#0d4f3b",
        (unique
          ? [...new Map(allowedTrips.map((t) => [t.shapeId || t.id, t])).values()]
          : allowedTrips
        ).map((t) => t.id),
      );
      if (overlay) {
        onShowShapeOverlay(overlay);
      } else {
        setDetailError("Brak geometrii shapes.txt dla tej brygady.");
      }
    } finally {
      setShapeLoading(false);
    }
  };

  const handlePreviewCourse = async (tripId: string) => {
    if (!onPreviewCourse || previewingTripId) return;
    setPreviewingTripId(tripId);
    try {
      await onPreviewCourse(tripId, dateId);
    } finally {
      setPreviewingTripId(null);
    }
  };

  const handleExportCsv = () => {
    if (!filtered.length) return;
    const csv = buildBrigadesCsv(filtered, dateId);
    const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    const opSuffix = operatorFilter === "all" ? "wszystkie" : operatorFilter;
    const lineSuffix = lineId === "all" ? "linie" : `linia-${lineId}`;
    a.download = `brygady-walbrzych-${dateId}-${opSuffix}-${lineSuffix}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleExportTimetablePdf = async () => {
    if (pdfBusy || loading || resultKey !== `${lineId}|${dateId}`) return;
    setPdfError("");
    if (pdfScope === "duty" && !selected) {
      setPdfError("Wybierz kursówkę z listy.");
      return;
    }
    if (pdfScope === "line" && lineId === "all") {
      setPdfError("Wybierz konkretną linię w pasku linii.");
      return;
    }
    if (!pdfExportDate) {
      setPdfError("Brak dat tego rodzaju dnia w aktualnym GTFS.");
      return;
    }
    setPdfBusy(true);
    try {
      const { collectTimetablePdfData, createTimetablePdf, timetablePdfFilename } =
        await import("@/lib/engine/dutyTimetablePdf");
      const targetBlockId = selected
        ? timetableBlockForDate(selected, dateId, pdfExportDate)
        : undefined;
      const scope =
        pdfScope === "duty"
          ? { kind: "duty" as const, blockId: targetBlockId! }
          : pdfScope === "line"
            ? { kind: "line" as const, line: lineId }
            : { kind: "company" as const, company: pdfScope };
      const data = await collectTimetablePdfData(routes, pdfExportDate, scope);
      const doc = await createTimetablePdf(data);
      doc.save(timetablePdfFilename(pdfExportDate, scope));
    } catch (cause) {
      setPdfError(cause instanceof Error ? cause.message : "Nie udało się przygotować PDF.");
    } finally {
      setPdfBusy(false);
    }
  };

  const minutesLabel = (minutes: number) => (minutes <= 0 ? "0 min" : formatServiceHours(minutes));
  const shortHours = (minutes: number) => {
    if (minutes <= 0) return "0m";
    const hours = Math.floor(minutes / 60);
    const rest = Math.round(minutes % 60);
    return hours ? `${hours}h ${String(rest).padStart(2, "0")}m` : `${rest}m`;
  };

  /*
   * Kolumny w `em`, nie w `px` (2026-12).
   *
   * Przy „A+” nagłówki tabeli (BRYG. / FIRMA / KURS / LINIE) rosły, a kolumny
   * zostawały na 48/36/26 px — litery nachodziły na siebie („FIRMAKURS”).
   * `em` liczy się od rozmiaru tekstu nagłówka i wierszy, więc kolumny rosną
   * razem z literami. Nagłówek jest o stopień mniejszy (`text-2xs` = 8 px)
   * niż wiersze (`text-2sm` = 12 px), stąd przelicznik 1,5×.
   */
  const listColumns = showTechnicalNotes
    ? compact
      ? "grid-cols-[5.5em_4.25em_3.25em_minmax(0,1fr)_6em_5.25em]"
      : "grid-cols-[6em_4.5em_3.25em_minmax(0,1fr)_6.5em_5.75em]"
    : "grid-cols-[6em_4.5em_3.25em_minmax(0,1fr)]";

  const tripColumns = compact
    ? showTechnicalNotes
      ? "grid-cols-[3.5em_9.5em_minmax(0,1fr)_auto]"
      : onPreviewCourse
        ? "grid-cols-[3.5em_9.5em_minmax(0,1fr)_auto]"
        : "grid-cols-[3.5em_9.5em_minmax(0,1fr)]"
    : showTechnicalNotes
      ? canLoadToPlanner
        ? "grid-cols-[3.5em_9em_1fr_1fr] sm:grid-cols-[3.5em_9em_minmax(0,1fr)_5.5em_5.5em_5.25em_6.75em]"
        : "grid-cols-[3.5em_9em_1fr_1fr] sm:grid-cols-[3.5em_9em_minmax(0,1fr)_5.75em_5.75em_5.25em]"
      : onPreviewCourse
        ? "grid-cols-[3.5em_9em_1fr_8.5em] sm:grid-cols-[3.5em_9em_minmax(0,1fr)_6em_8.5em]"
        : "grid-cols-[3.5em_9em_1fr] sm:grid-cols-[3.5em_9em_minmax(0,1fr)_6em]";

  return (
    <div
      className={cn(
        "duty-panel flex min-w-0 flex-col gap-1.5",
        compact ? "min-h-full" : "h-full min-h-0",
      )}
    >
      {/* ── Pasek narzędzi: data, filtr firm MZUK/ŚKA, wyszukiwarka ─────── */}
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="flex ctl-h-7 items-center rounded-md border border-line bg-raised p-0.5">
          <button
            type="button"
            onClick={() => setDateId(shiftDateId(dateId, -1))}
            aria-label="Poprzedni dzień"
            className="grid ctl-h-6 min-w-6 place-items-center rounded text-mute hover:bg-surface hover:text-ink"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          {dates.map((date) => (
            <button
              key={date.id}
              type="button"
              onClick={() => setDateId(date.id)}
              aria-pressed={date.id === dateId}
              title={date.shortDate}
              className={cn(
                "ctl-h-6 items-center rounded px-2 text-2sm font-bold transition-colors",
                date.id === dateId
                  ? "bg-brand text-on-brand shadow-sm"
                  : "text-mute hover:bg-surface hover:text-ink",
              )}
            >
              {date.label}
              {!compact && (
                <span className="ml-1 hidden text-tiny font-semibold opacity-80 sm:inline">
                  {date.shortDate}
                </span>
              )}
            </button>
          ))}
          <button
            type="button"
            onClick={() => setDateId(shiftDateId(dateId, 1))}
            aria-label="Następny dzień"
            className="grid ctl-h-6 min-w-6 place-items-center rounded text-mute hover:bg-surface hover:text-ink"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
        </div>

        <label className="flex ctl-h-7 items-center gap-1 rounded-md border border-line bg-raised px-1.5">
          <CalendarDays className="h-3 w-3 shrink-0 text-mute" />
          <input
            type="date"
            aria-label="Wybierz datę rozkładu"
            min={
              result?.feedFrom
                ? warsawDayKey(parseWarsawDateId(String(result.feedFrom)))
                : undefined
            }
            max={
              result?.feedTo ? warsawDayKey(parseWarsawDateId(String(result.feedTo))) : undefined
            }
            value={warsawDayKey(parseWarsawDateId(dateId))}
            onChange={(event) => {
              const parsedMs = parseWarsawDateId(event.target.value.replace(/-/g, ""));
              if (Number.isFinite(parsedMs)) setDateId(event.target.value.replace(/-/g, ""));
            }}
            /*
             * Szerokość w `em`, nie w `px`: data `12/09/2026` przy „A+”
             * (18 px) nie mieściła się w 104 px i ostatnia cyfra wychodziła
             * za pudełko. `8.7em` = 104 px przy 12 px, czyli bez zmian przy
             * stopniu standardowym.
             */
            className="w-[8.7em] bg-transparent text-2sm font-bold text-ink outline-none"
          />
        </label>

        {/* Filtr przewoźnika / firmy: Wszystkie | MZUK | ŚKA */}
        <div
          role="group"
          aria-label="Filtr przewoźnika (firmy)"
          className="flex ctl-h-7 items-center gap-0.5 rounded-md border border-line bg-raised p-0.5"
        >
          <button
            type="button"
            aria-pressed={operatorFilter === "all"}
            onClick={() => setOperatorFilter("all")}
            className={cn(
              "flex ctl-h-6 items-center gap-1 rounded px-2 text-2sm font-extrabold transition-colors",
              operatorFilter === "all"
                ? "bg-surface text-ink shadow-xs"
                : "text-mute hover:text-ink",
            )}
          >
            <Building2 className="h-2.5 w-2.5" />
            Wszystkie
            <span className="metric text-tiny opacity-75">({operatorCounts.total})</span>
          </button>
          <button
            type="button"
            aria-pressed={operatorFilter === "mzuk"}
            onClick={() => setOperatorFilter((cur) => (cur === "mzuk" ? "all" : "mzuk"))}
            className={cn(
              "flex ctl-h-6 items-center gap-1 rounded px-2 text-2sm font-extrabold transition-colors",
              operatorFilter === "mzuk"
                ? "bg-raised text-ink shadow-xs"
                : "text-mute hover:text-ink",
            )}
          >
            <span className="h-2 w-2 rounded-full bg-[#94a3b8]" />
            MZUK
            <span className="metric text-tiny text-ink-soft">({operatorCounts.mzuk})</span>
          </button>
          <button
            type="button"
            aria-pressed={operatorFilter === "ska"}
            onClick={() => setOperatorFilter((cur) => (cur === "ska" ? "all" : "ska"))}
            className={cn(
              "flex ctl-h-6 items-center gap-1 rounded px-2 text-2sm font-extrabold transition-colors",
              operatorFilter === "ska"
                ? "bg-raised text-ink shadow-xs"
                : "text-mute hover:text-ink",
            )}
          >
            <span className="h-2 w-2 rounded-full bg-[#94a3b8]" />
            ŚKA
            <span className="metric text-tiny text-ink-soft">({operatorCounts.ska})</span>
          </button>
        </div>

        {defaultRule && (
          <span
            data-testid="duty-default-rule"
            title={`Reguła „reszta brygad od dnia": od ${defaultRule.fromDate} każda brygada bez własnego oznaczenia liczy się jako ${OPERATOR_STYLES[defaultRule.operator].label}. Zmienisz ją w panelu „Firma brygady od dnia" (planista).`}
            className="hidden ctl-h-7 items-center gap-1 rounded-md border border-brand/30 bg-brand-soft px-2 text-tiny font-bold text-brand-ink sm:inline-flex"
          >
            Reszta brygad: {OPERATOR_STYLES[defaultRule.operator].label} od {defaultRule.fromDate}
          </span>
        )}

        <div className="flex ctl-h-7 min-w-[140px] flex-1 items-center gap-1.5 rounded-md border border-line bg-raised px-2 focus-within:border-brand/60">
          <Search className="h-3 w-3 shrink-0 text-mute" />
          <input
            data-search-field
            value={query}
            onChange={(event) => {
              setQuery(event.target.value);
              setListLimit(100);
            }}
            placeholder="Brygada, linia, kraniec lub firma (np. 5/02, 30, MZUK)"
            aria-label="Filtruj brygady"
            className="min-w-0 flex-1 bg-transparent text-2sm font-semibold text-ink outline-none placeholder:font-medium placeholder:text-mute"
            autoComplete="off"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Wyczyść filtr brygad"
              className="grid h-5 w-5 place-items-center rounded text-mute hover:text-ink"
            >
              <X className="h-3 w-3" />
            </button>
          )}
        </div>

        {result?.serviceLabel && (
          <span
            className="hidden ctl-h-7 items-center rounded-md border border-line bg-raised px-2 text-tiny font-bold text-ink-soft lg:inline-flex"
            title={`Aktywne rozkłady GTFS: ${(result.serviceIds ?? []).join(", ")}`}
          >
            {result.serviceLabel}
          </span>
        )}

        {showTechnicalNotes && filtered.length > 0 && (
          <button
            type="button"
            onClick={handleExportCsv}
            title="Pobierz rozliczenie CSV brygad (firmy, km, godziny, podział linii)"
            className="flex ctl-h-7 items-center gap-1 rounded-md border border-line bg-raised px-2 text-mini font-extrabold text-ink-soft transition-colors hover:border-brand/50 hover:text-brand-ink"
          >
            <FileDown className="h-3 w-3" />
            <span className="hidden sm:inline">CSV</span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setReload((value) => value + 1)}
          disabled={loading}
          aria-label="Odśwież brygady"
          title="Odśwież brygady"
          className="grid h-7 w-7 place-items-center rounded-md border border-line bg-raised text-mute transition-colors hover:text-brand-ink disabled:opacity-40"
        >
          <RefreshCw className={cn("h-3 w-3", loading && "animate-spin")} />
        </button>
      </div>

      {isStaff && (
        <BrigadeOperatorOverrideEditor
          dateId={dateId}
          brigadeCodes={visibleItems.map((item) => item.number)}
        />
      )}

      {showTechnicalNotes && canLoadToPlanner && (
        <div className="shrink-0">
          <button
            type="button"
            onClick={() => setManualEditorOpen((open) => !open)}
            aria-expanded={manualEditorOpen}
            data-testid="manual-duty-toggle"
            className="rounded-md border border-brand/30 bg-brand-soft px-3 py-1.5 text-2sm font-bold text-brand-ink"
          >
            {manualEditorOpen ? "Zamknij przypisywanie kursów" : "Przypisz kursy do brygad"}
          </button>
          {manualEditorOpen && result && resultKey === `${lineId}|${dateId}` && (
            <ManualDutyEditor
              key={dateId}
              items={result.items}
              assignments={manualAssignments}
              onSave={(next) => {
                if (!saveManualAssignments(manualDutyStorage(), dateId, next)) return false;
                setManualByDate((previous) => ({ ...previous, [dateId]: next }));
                return true;
              }}
            />
          )}
        </div>
      )}

      {/* ── Pasek wyboru linii (wszystkie 22 linie z gtfs.walbrzych.eu) ──── */}
      <div
        className="flex min-w-0 items-center gap-1 overflow-x-auto pb-0.5"
        aria-label="Wybierz linię"
      >
        <button
          type="button"
          aria-pressed={lineId === "all"}
          onClick={() => setLineId("all")}
          className={cn(
            "ctl-h-6 items-center shrink-0 rounded-md border px-2 text-2sm font-bold",
            lineId === "all"
              ? "border-brand bg-brand-soft text-brand-ink"
              : "border-line bg-raised text-ink-soft hover:text-ink",
          )}
        >
          Wszystkie linie
        </button>
        {uniqueRoutes.map((route) => {
          const key = route.shortName.trim().toUpperCase();
          const active = lineId.toUpperCase() === key;
          return (
            <button
              key={key}
              type="button"
              aria-label={`Linia ${route.shortName}`}
              aria-pressed={active}
              onClick={() => setLineId(key)}
              title={`${route.shortName}: ${route.longName}`}
              className={cn(
                "metric grid ctl-h-6 min-w-7 shrink-0 place-items-center rounded-md px-1 text-2sm font-extrabold transition",
                active
                  ? "ring-2 ring-brand ring-offset-1 ring-offset-surface"
                  : "opacity-80 hover:opacity-100",
              )}
              style={{ background: route.color, color: route.textColor }}
            >
              {route.shortName}
            </button>
          );
        })}
      </div>

      {showTechnicalNotes && (
        <div
          className={cn(
            "shrink-0 rounded-lg border border-line bg-raised/60 px-2.5 py-2",
            compact ? "flex flex-col gap-1.5" : "flex flex-wrap items-center gap-2 py-1.5",
          )}
          aria-label="Pobieranie rozkładów PDF"
        >
          <div className={cn("flex flex-wrap items-center gap-1.5", compact && "w-full")}>
            <label htmlFor="duty-pdf-scope" className="text-2sm font-extrabold text-ink">
              Rozkład PDF
            </label>
            <select
              id="duty-pdf-scope"
              value={pdfScope}
              onChange={(event) => {
                setPdfScope(event.target.value as typeof pdfScope);
                setPdfError("");
              }}
              className={cn(
                "ctl-h-7 items-center max-w-full rounded-md border border-line bg-surface px-2 text-2sm font-semibold text-ink",
                compact && "min-w-0 flex-1",
              )}
            >
              <option value="duty">
                Wybrana kursówka
                {selected
                  ? `: ${selected.unassigned ? "bez przypisania" : displayDuty(selected.number)}`
                  : ""}
              </option>
              <option value="line">
                Wybrana linia{lineId === "all" ? " (wybierz linię)" : `: ${lineId}`}
              </option>
              <option value="mzuk">Firma: MZUK · wszystkie linie</option>
              <option value="ska">Firma: ŚKA · wszystkie linie</option>
              <option value="other">Firma: inna / nieprzypisana</option>
            </select>
          </div>
          <div className={cn("flex flex-wrap items-center gap-1.5", compact && "w-full")}>
            <label htmlFor="duty-pdf-day" className="text-2sm font-extrabold text-ink">
              Rodzaj dnia
            </label>
            <select
              id="duty-pdf-day"
              value={pdfDayKind}
              onChange={(event) => {
                setPdfDayKind(event.target.value as "current" | TimetableDayKind);
                setPdfPickedDate("");
                setPdfError("");
              }}
              className={cn(
                "ctl-h-7 items-center max-w-full rounded-md border border-line bg-surface px-2 text-2sm font-semibold text-ink",
                compact && "min-w-0 flex-1",
              )}
            >
              <option value="current">Dzień wybrany w widoku</option>
              <option value="weekday">Roboczy</option>
              <option value="saturday">Sobota</option>
              <option value="sunday">Niedziela / święto</option>
              <option value="tradingSunday">Niedziela handlowa</option>
            </select>
            {pdfDayKind !== "current" && (
              <>
                <label htmlFor="duty-pdf-date" className="text-2sm font-extrabold text-ink">
                  Data PDF
                </label>
                <select
                  id="duty-pdf-date"
                  value={pdfExportDate}
                  onChange={(event) => {
                    setPdfPickedDate(event.target.value);
                    setPdfError("");
                  }}
                  disabled={!pdfDateChoices.length}
                  className={cn(
                    "ctl-h-7 items-center max-w-full rounded-md border border-line bg-surface px-2 text-2sm font-semibold text-ink",
                    compact && "min-w-0 flex-1",
                  )}
                >
                  {!pdfDateChoices.length && (
                    <option value="">{pdfDates ? "Brak dat w GTFS" : "Ładowanie dat…"}</option>
                  )}
                  {pdfDateChoices.map((choice) => (
                    <option key={choice.dateId} value={choice.dateId}>
                      {formatBrigadeDate(choice.dateId)} · {describeServiceIds(choice.serviceIds)}
                    </option>
                  ))}
                </select>
              </>
            )}
            <button
              type="button"
              onClick={() => void handleExportTimetablePdf()}
              disabled={
                pdfBusy ||
                loading ||
                !result ||
                resultKey !== `${lineId}|${dateId}` ||
                !pdfExportDate ||
                (pdfScope === "duty" && !selected) ||
                (pdfScope === "line" && lineId === "all")
              }
              className="flex ctl-h-7 shrink-0 items-center gap-1 rounded-md bg-brand px-2.5 text-2sm font-extrabold text-on-brand hover:opacity-90 disabled:opacity-40"
            >
              {pdfBusy ? (
                <Loader2 className="h-3 w-3 animate-spin" />
              ) : (
                <FileDown className="h-3 w-3" />
              )}
              {pdfBusy ? "Przygotowuję PDF…" : "Pobierz PDF"}
            </button>
          </div>
          {!compact && <span className="text-mini text-mute">PDF: 1 kursówka / stronę.</span>}
          {pdfError && (
            <span role="alert" className="w-full text-2sm font-semibold text-warning">
              {pdfError}
            </span>
          )}
        </div>
      )}

      {/* ── Podsumowanie pracy przewozowej wg firm dla Planisty ─────────── */}
      {showTechnicalNotes &&
        result &&
        !loading &&
        filtered.length > 0 &&
        !(compact && mobileView === "detail") && (
          <div
            data-testid="planner-fleet-summary"
            className={cn(
              "grid shrink-0 grid-cols-1 gap-1.5 rounded-lg border border-line bg-raised/60 px-2.5 py-1.5",
              !compact && "sm:grid-cols-3",
            )}
          >
            {(
              [
                {
                  bucket: fleetSummary.mzuk,
                  dot: "bg-[#94a3b8]",
                  badgeBg: "#cbd5e1",
                  badgeFg: "#273449",
                  title: "MZUK Sp. z o.o.",
                },
                {
                  bucket: fleetSummary.ska,
                  dot: "bg-[#94a3b8]",
                  badgeBg: "#cbd5e1",
                  badgeFg: "#273449",
                  title: "ŚKA (Konsorcjum)",
                },
                {
                  bucket: fleetSummary.total,
                  dot: "bg-brand",
                  badgeBg: "var(--color-brand)",
                  badgeFg: "var(--color-on-brand)",
                  title: "Razem w widoku",
                },
              ] as const
            ).map(({ bucket, badgeBg, badgeFg, title }) => (
              <div
                key={bucket.label}
                className="flex items-start justify-between gap-2 rounded-md border border-line/70 bg-surface px-2.5 py-1.5 text-2sm"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span
                      className="rounded px-1.5 py-0.5 text-tiny font-extrabold"
                      style={{ backgroundColor: badgeBg, color: badgeFg }}
                    >
                      {bucket.label}
                    </span>
                    <span className="font-extrabold text-ink">
                      {bucket.brigades} bryg.
                      {bucket.splitBrigades > 0 && (
                        <span className="font-semibold text-mute">
                          {" "}
                          ({bucket.splitBrigades} przeryw.)
                        </span>
                      )}{" "}
                      · {bucket.trips} kurs.
                    </span>
                  </div>
                  <div className="mt-0.5 leading-snug text-mini text-mute" title={title}>
                    Praca:{" "}
                    <strong className="metric text-ink-soft">
                      {shortHours(bucket.workBlockMinutes)}
                    </strong>{" "}
                    (jazda <span className="metric">{shortHours(bucket.drivingMinutes)}</span>,
                    postoje <span className="metric">{shortHours(bucket.layoverMinutes)}</span>)
                    {bucket.commercialSpeedKmh > 0 && (
                      <> · śr. {bucket.commercialSpeedKmh.toLocaleString("pl-PL")} km/h</>
                    )}
                  </div>
                </div>
                <div className="shrink-0 text-right">
                  <div className="metric text-sm2 font-extrabold text-brand-ink">
                    {formatKilometresExact(bucket.revenueMeters)}
                  </div>
                  <div className="metric text-tiny font-semibold text-mute">
                    {bucket.deadheadMeters > 0
                      ? `+${formatKilometresExact(bucket.deadheadMeters)} przej.`
                      : "liniowe GTFS"}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

      {/* ── Komunikaty ─────────────────────────────────────────────────── */}
      {(missingBrigade || result?.error || (result?.notice && !result.error) || error) && (
        <div className="space-y-1">
          {missingBrigade && (
            <p
              role="status"
              className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-mini leading-snug text-warning"
            >
              <Info className="h-3 w-3 shrink-0" />
              <span className="min-w-0 flex-1">
                Brygada {missingBrigade} · {formatBrigadeDate(dateId)}.
              </span>
              <button
                type="button"
                onClick={() => setMissingBrigade(null)}
                aria-label="Ukryj komunikat o brygadzie"
                className="shrink-0 font-bold underline"
              >
                Ukryj
              </button>
            </p>
          )}
          {result?.error && (
            <p
              role="status"
              className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-mini leading-snug text-warning"
            >
              <Info className="h-3 w-3 shrink-0" />
              {result.error}
            </p>
          )}
          {result?.notice && !result.error && (
            <p
              role="status"
              className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-mini leading-snug text-warning"
            >
              <Info className="h-3 w-3 shrink-0" />
              {result.notice}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="flex items-center gap-1.5 rounded-md bg-warning-soft px-2 py-1 text-mini text-warning"
            >
              <Info className="h-3 w-3 shrink-0" />
              <span className="min-w-0 flex-1">{error}</span>
              <button
                type="button"
                onClick={() => setReload((value) => value + 1)}
                className="shrink-0 font-bold underline"
              >
                Spróbuj ponownie
              </button>
            </p>
          )}
        </div>
      )}

      {/* ── Lista brygad + szczegóły wybranej brygady ──────────────────── */}
      <div
        className={cn("duty-browser-grid gap-1.5", compact ? "shrink-0" : "min-h-0 flex-1")}
        data-mobile-view={mobileView}
      >
        <section
          className={cn(
            "duty-list-pane flex flex-col rounded-lg border border-line bg-surface",
            compact ? "overflow-visible" : "min-h-0 overflow-hidden",
          )}
          aria-label="Lista brygad"
        >
          <div className="flex shrink-0 items-center gap-1.5 border-b border-line px-2 py-1">
            <h3 className="text-2sm font-extrabold text-ink">
              {lineId === "all" ? "Wszystkie linie" : `Linia ${lineId}`}
            </h3>
            {result && !loading && (
              <span className="min-w-0 truncate text-tiny font-semibold text-mute">
                {filtered.length} bryg. · {totalTrips} kursów
                {gpsCount > 0 && ` · ${gpsCount} GPS`}
              </span>
            )}
            {result && !result.error && (
              <details className="relative ml-auto">
                <summary
                  className="grid h-5 w-5 cursor-pointer list-none place-items-center rounded text-mute hover:bg-raised hover:text-brand-ink [&::-webkit-details-marker]:hidden"
                  aria-label="Informacje o źródle brygad i firm"
                  title="Informacje o źródle brygad i firm"
                >
                  <Info className="h-3 w-3" />
                </summary>
                <div className="absolute right-0 top-6 z-20 w-[min(300px,calc(100vw-48px))] rounded-lg border border-line bg-surface p-2.5 text-2sm leading-snug text-ink-soft shadow-[0_12px_32px_rgba(9,35,23,0.22)]">
                  <p>
                    <b className="text-ink">GTFS</b> · {formatBrigadeDate(dateId)}
                  </p>
                  <p className="mt-1">MZUK · ŚKA</p>
                </div>
              </details>
            )}
          </div>

          <div
            className={cn(
              "grid shrink-0 items-center gap-1 border-b border-line bg-raised/60 px-2 py-0.5 text-2xs font-extrabold uppercase tracking-[0.08em] text-mute",
              listColumns,
            )}
            aria-hidden="true"
          >
            <span>Bryg.</span>
            <span>Firma</span>
            <span className="text-right">Kurs</span>
            <span>{showTechnicalNotes ? "Godziny / Linie" : "Linie"}</span>
            {showTechnicalNotes && <span className="text-right">Praca</span>}
            {showTechnicalNotes && <span className="text-right">Km</span>}
          </div>

          <div
            className={cn(
              "duty-list-scroll",
              compact ? "overflow-visible" : "min-h-0 flex-1 overflow-y-auto",
            )}
          >
            {loading ? (
              <div className="space-y-1 p-2" role="status" aria-label="Wczytywanie brygad">
                {[0, 1, 2, 3, 4, 5, 6].map((value) => (
                  <div key={value} className="stop-skeleton h-6 rounded" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-3 py-8 text-center">
                <BusFront className="mx-auto mb-1.5 h-5 w-5 text-mute" />
                <p className="text-2sm leading-relaxed text-mute">
                  {query || operatorFilter !== "all"
                    ? "Brak wyników."
                    : lineId === "30" && Number(dateId) < 20261201
                      ? "Linia 30: od 1 XII 2026."
                      : result?.error
                        ? "Brak rozkładu."
                        : "Brak brygad."}
                </p>
                {(query || operatorFilter !== "all") && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery("");
                      setOperatorFilter("all");
                    }}
                    className="mt-2 text-2sm font-bold text-brand-ink underline"
                  >
                    Wyczyść filtry
                  </button>
                )}
              </div>
            ) : (
              <>
                {shown.map((item) => {
                  const active = selectedBlockId === item.blockId;
                  const gps = vehicleFor(item);
                  const m = item.metrics;
                  const uniqueItemLines = dedupeLines(item.lineIds);
                  const lines = uniqueItemLines.join(", ");
                  const showSecondaryLines =
                    uniqueItemLines.length > 1 ||
                    (uniqueItemLines.length === 1 &&
                      uniqueItemLines[0] !== item.primaryLine.toUpperCase());
                  const isSplit = m.shiftCount >= 2;
                  return (
                    <button
                      key={item.blockId}
                      type="button"
                      data-testid="brigade-card"
                      aria-pressed={active}
                      title={`${
                        item.unassigned
                          ? "Kursy bez kursówki"
                          : `Brygada ${displayDuty(item.number)} (${item.operatorName})`
                      } · ${
                        uniqueItemLines.length > 1 ? `linie ${lines}` : `linia ${lines}`
                      }${showTechnicalNotes ? ` · ${formatKilometresExact(m.revenueMeters)}` : ""}${
                        gps ? ` · GPS wóz #${gps.vehicleId}` : ""
                      }`}
                      onClick={() => {
                        if (active && mobileView === "detail") {
                          setSelectedBlockId(null);
                          setMobileView("list");
                          return;
                        }
                        setSelectedBlockId(item.blockId);
                        setMobileView("detail");
                      }}
                      className={cn(
                        "grid w-full min-w-0 items-center gap-1 border-b border-line/60 px-2 py-1 text-left text-2sm transition-colors last:border-b-0",
                        listColumns,
                        active ? "bg-brand-soft/80" : "hover:bg-raised",
                      )}
                    >
                      <span className="relative inline-flex">
                        <span
                          className="metric grid ctl-h-5 w-full place-items-center rounded px-0.5 text-2sm font-extrabold"
                          style={badgeStyle(item)}
                        >
                          {item.unassigned ? "?" : displayDuty(item.number)}
                        </span>
                        {gps && (
                          <span
                            className="absolute -right-0.5 -top-0.5 h-2 w-2 rounded-full border border-surface bg-emerald-500"
                            aria-label={`Na GPS: wóz #${gps.vehicleId}`}
                          />
                        )}
                      </span>

                      <OperatorBadge operatorKey={item.operatorKey} compact />

                      <span className="metric text-right text-2sm font-bold text-ink">
                        {item.tripCount}
                      </span>

                      <span className="min-w-0">
                        {showTechnicalNotes && (
                          <span className="metric flex flex-wrap items-center gap-1 text-mini font-semibold leading-tight text-ink-soft">
                            <span className="break-words">{item.workSpans.join(", ")}</span>
                            {isSplit && (
                              <span
                                title="Brygada przerywana (szczytowa)"
                                className="shrink-0 rounded bg-warning/18 px-1 text-2xs font-extrabold text-warning"
                              >
                                B
                              </span>
                            )}
                          </span>
                        )}
                        {(!showTechnicalNotes || showSecondaryLines) && (
                          <span className="block break-words text-tiny leading-tight text-mute">
                            {uniqueItemLines.length > 1 ? `linie: ${lines}` : `linia ${lines}`}
                          </span>
                        )}
                      </span>

                      {showTechnicalNotes && (
                        <span className="metric text-right text-tiny font-semibold text-ink">
                          {shortHours(m.workBlockMinutes)}
                        </span>
                      )}

                      {showTechnicalNotes && (
                        <span className="metric text-right text-tiny font-bold text-brand-ink">
                          {m.revenueMeters > 0
                            ? (m.revenueMeters / 1000).toLocaleString("pl-PL", {
                                minimumFractionDigits: 1,
                                maximumFractionDigits: 1,
                              })
                            : "—"}
                        </span>
                      )}
                      <span className="col-span-full flex flex-wrap justify-between gap-x-2 text-mini text-ink-soft">
                        {item.trips.length > 0 && (
                          <span>
                            {formatBrigadeClock(item.trips[0].startMs)}{" "}
                            {item.trips[0].firstStop.name} →{" "}
                            {item.trips[item.trips.length - 1].lastStop.name}{" "}
                            {formatBrigadeClock(item.trips[item.trips.length - 1].endMs)}
                          </span>
                        )}
                        {!showTechnicalNotes && m.revenueMeters > 0 && (
                          <span>{formatKilometres(m.revenueMeters)}</span>
                        )}
                        {gps && <span>Wóz #{gps.vehicleId}</span>}
                      </span>
                    </button>
                  );
                })}
                {filtered.length > shown.length && (
                  <button
                    type="button"
                    onClick={() => setListLimit((current) => current + 100)}
                    className="ctl-h-7 items-center w-full border-t border-line text-2sm font-bold text-brand-ink hover:bg-brand-soft"
                  >
                    Pokaż kolejne ({filtered.length - shown.length})
                  </button>
                )}
              </>
            )}
          </div>
        </section>

        {/* ── Prawa kolumna: szczegóły brygady, metryki planisty i kursy ── */}
        <section
          className={cn(
            "duty-detail-pane flex flex-col rounded-lg border border-line bg-surface",
            compact ? "overflow-visible" : "min-h-0 overflow-hidden",
          )}
          aria-label="Kursy wybranej brygady"
          ref={detailPane}
          data-testid="brigade-detail-pane"
        >
          <button
            type="button"
            onClick={() => setMobileView("list")}
            className="flex shrink-0 items-center gap-1.5 border-b border-line/60 px-3 py-2 text-sm2 font-bold text-brand-ink transition-colors hover:bg-soft/70 min-[900px]:hidden [.sidebar-single-col_&]:flex"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Lista brygad
          </button>

          {detailLoading ? (
            <div role="status" className="flex items-center gap-2 px-3 py-10 text-2sm text-mute">
              <Loader2 className="h-3.5 w-3.5 animate-spin" /> Wczytywanie kursów…
            </div>
          ) : detailError ? (
            <div role="alert" className="px-3 py-8 text-center">
              <p className="text-2sm leading-relaxed text-warning">{detailError}</p>
              <button
                type="button"
                onClick={() => setDetailError("")}
                className="mt-2 rounded-md border border-line px-2 py-1 text-2sm font-bold"
              >
                Ukryj komunikat
              </button>
            </div>
          ) : !selected || !detail ? (
            <div className="grid flex-1 place-items-center px-4 py-10 text-center text-2sm leading-relaxed text-mute">
              <span>
                <BusFront className="mx-auto mb-1.5 h-5 w-5" />
                Wybierz brygadę.
              </span>
            </div>
          ) : (
            <>
              {/* Nagłówek brygady */}
              <div className="shrink-0 border-b border-line px-2.5 py-1.5">
                <div className="flex flex-wrap items-center gap-1.5">
                  <span
                    className="metric grid ctl-h-6 min-w-[46px] place-items-center rounded px-1.5 text-body font-extrabold"
                    style={badgeStyle(selected)}
                  >
                    {selected.unassigned ? "?" : displayDuty(selected.number)}
                  </span>
                  <OperatorBadge operatorKey={selected.operatorKey} />
                  {isStaff && !selected.unassigned && (
                    <button
                      type="button"
                      onClick={() => void toggleDutyOperator()}
                      data-testid="duty-operator-toggle"
                      aria-label={`Zmień firmę brygady ${displayDuty(selected.number)} na ${
                        selected.operatorKey === "mzuk" ? "ŚKA" : "MZUK"
                      } od wybranego dnia panelu`}
                      title={`Jedno kliknięcie: firma brygady na ${
                        selected.operatorKey === "mzuk" ? "ŚKA" : "MZUK"
                      } od wybranego dnia panelu (zakres dni jak w ustawieniu obok); zapis współdzielony ze wszystkimi użytkownikami`}
                      className="ctl-h-6 inline-flex items-center gap-1 rounded-md border border-line bg-raised px-1.5 text-mini font-extrabold text-ink-soft transition-colors hover:border-brand/50 hover:text-brand-ink"
                    >
                      <ArrowLeftRight className="h-3 w-3" />
                      {selected.operatorKey === "mzuk" ? "→ ŚKA" : "→ MZUK"}
                    </button>
                  )}
                  <h3 className="min-w-0 truncate text-body font-extrabold text-ink">
                    {selected.unassigned
                      ? "Kursy bez potwierdzonej kursówki"
                      : `Brygada ${displayDuty(selected.number)}`}
                  </h3>
                  {(selectedLines.length > 1 ||
                    (selectedLines.length === 1 &&
                      (selected.unassigned ||
                        selectedLines[0] !== selected.primaryLine.toUpperCase()))) && (
                    <span className="flex max-w-full flex-wrap items-center gap-0.5">
                      {selectedLines.map((line) => (
                        <span key={line}>{lineBadge(line, true)}</span>
                      ))}
                    </span>
                  )}
                  <div className="ml-auto flex min-w-0 flex-wrap items-center gap-1 max-[420px]:ml-0 max-[420px]:w-full">
                    {isStaff && !selected.unassigned && (
                      <label className="flex ctl-h-6 items-center gap-1 text-mini font-bold text-ink-soft">
                        Firma
                        <select
                          value={
                            resolveBrigadeOperatorOverride(
                              selected.number,
                              dateId,
                              dutyScope === "all" ? derivedDutyScope : dutyScope,
                            ) ?? "auto"
                          }
                          onChange={(event) => void applyDutyOperatorOverride(event.target.value)}
                          aria-label={`Firma brygady ${displayDuty(selected.number)} od wybranego dnia panelu`}
                          title="Zmiana od wybranego dnia panelu dla wybranego zakresu dni; zapisywana od razu i współdzielona ze wszystkimi użytkownikami (bez serwera — w tej przeglądarce)"
                          className="ctl-h-6 rounded-md border border-line bg-raised px-1.5 text-mini font-bold text-ink outline-none focus-within:border-brand/60"
                        >
                          <option value="auto">Automat</option>
                          <option value="ska">ŚKA</option>
                          <option value="mzuk">MZUK</option>
                        </select>
                      </label>
                    )}
                    {isStaff && !selected.unassigned && (
                      <label className="flex ctl-h-6 items-center gap-1 text-mini font-bold text-ink-soft">
                        Zakres
                        <select
                          value={dutyScope}
                          onChange={(event) =>
                            setDutyScopeChoice({
                              key: dutyScopeKey,
                              scope: event.target.value as BrigadeOverrideScope,
                            })
                          }
                          aria-label="Zakres dni oznaczenia firmy brygady"
                          title="Oznaczenie dotyczy tylko dni roboczych, sobót albo niedziel i świąt (domyślnie: typ dnia tej brygady); „Wszystkie dni” obejmuje każdy dzień"
                          className="ctl-h-6 rounded-md border border-line bg-raised px-1.5 text-mini font-bold text-ink outline-none focus-within:border-brand/60"
                        >
                          <option value="RS">Roboczy</option>
                          <option value="SO">Sobota</option>
                          <option value="NS">Niedz./święta</option>
                          <option value="all">Wszystkie dni</option>
                        </select>
                      </label>
                    )}
                    {vehicleFor(selected) && (
                      <button
                        type="button"
                        onClick={() => {
                          const bus = vehicleFor(selected);
                          if (bus) onSelectBus(bus);
                        }}
                        className="flex ctl-h-6 items-center gap-1 rounded-md border border-emerald-500/40 bg-emerald-500/12 px-1.5 text-mini font-extrabold text-emerald-700 hover:bg-emerald-500/20 dark:text-emerald-300"
                      >
                        <Crosshair className="h-3 w-3" /> Wóz #{vehicleFor(selected)?.vehicleId}
                      </button>
                    )}
                    {onSimulate && !selected.unassigned && allowedTrips.length > 0 && (
                      <button
                        type="button"
                        className="ctl-h-8 inline-flex items-center rounded-lg bg-brand px-3 text-2sm font-bold text-on-brand"
                        onClick={() =>
                          onSimulate(
                            allowedTrips.map((t) => t.id),
                            dateId,
                          )
                        }
                      >
                        Symuluj brygadę
                      </button>
                    )}
                    {onShowShapeOverlay && allowedTrips.length > 1 && (
                      <button
                        type="button"
                        disabled={shapeLoading}
                        onClick={() => void handlePreviewShapeOnMap(selected, true)}
                        className="ctl-h-8 inline-flex items-center rounded-lg border border-line px-2 text-mini font-bold"
                      >
                        Unikalne przebiegi
                      </button>
                    )}
                    {onShowShapeOverlay && (
                      <button
                        type="button"
                        onClick={() => void handlePreviewShapeOnMap(selected)}
                        disabled={shapeLoading || !detail.length}
                        title="Narysuj wszystkie warianty trasy (shapes.txt) tej brygady na mapie"
                        className="flex ctl-h-6 items-center gap-1 rounded-md border border-line bg-raised px-1.5 text-mini font-bold text-ink-soft hover:border-brand/50 hover:text-brand-ink disabled:opacity-45"
                      >
                        {shapeLoading ? (
                          <Loader2 className="h-3 w-3 animate-spin" />
                        ) : (
                          <MapIcon className="h-3 w-3" />
                        )}
                        Na mapie
                      </button>
                    )}
                    {canLoadToPlanner && (
                      <button
                        type="button"
                        onClick={() => loadBrigadeTerminalsToPlanner(selected)}
                        disabled={detail.length < 1}
                        className="flex ctl-h-6 items-center gap-1 rounded-md bg-brand px-1.5 text-mini font-bold text-on-brand disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Navigation className="h-3 w-3" /> Wczytaj do Planera
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-mini leading-snug text-mute">
                  <span className="font-bold text-ink">{selected.operatorName}</span>
                  <span>·</span>
                  <span className="font-semibold text-ink-soft">{detail.length} kursów</span>
                  {showTechnicalNotes && (
                    <>
                      <span>·</span>
                      <span className="metric font-semibold text-ink-soft">
                        {selectedWorkSpans.join(", ")}
                      </span>
                    </>
                  )}
                  <span>·</span>
                  <span>{formatBrigadeDate(dateId)}</span>
                  {showTechnicalNotes && (
                    <>
                      <span>·</span>
                      <span className="metric font-bold text-brand-ink">
                        {formatKilometresExact(selectedMetrics.revenueMeters)}
                      </span>
                      <span>·</span>
                      <span className="metric font-bold text-ink">
                        {formatServiceHours(selectedMetrics.workBlockMinutes)} pracy
                      </span>
                    </>
                  )}
                </p>
              </div>

              {/* Rozbudowany panel metryk dla Planisty */}
              {showTechnicalNotes && (
                <div className="shrink-0 border-b border-line bg-raised/50 px-2.5 py-2">
                  <dl
                    className={cn(
                      "grid grid-cols-2 gap-x-2.5 gap-y-1.5",
                      !compact && "sm:grid-cols-3 lg:grid-cols-6",
                    )}
                  >
                    <div className="min-w-0">
                      <dt className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Km liniowe (GTFS)
                      </dt>
                      <dd className="metric text-sm2 font-extrabold text-brand-ink">
                        {formatKilometresExact(selectedMetrics.revenueMeters)}
                      </dd>
                      <span className="block text-tiny text-mute">
                        {selectedMetrics.revenueTrips} kursów pasaż.
                      </span>
                    </div>

                    <div className="min-w-0">
                      <dt className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Przejazdy krańcowe
                      </dt>
                      <dd className="metric text-sm2 font-extrabold text-ink">
                        {selectedMetrics.deadheadMeters > 0
                          ? `~${formatKilometresExact(selectedMetrics.deadheadMeters)}`
                          : "0,0 km"}
                      </dd>
                      <span className="block text-tiny text-mute">
                        {selectedMetrics.deadheadCount > 0
                          ? `${selectedMetrics.deadheadCount} zmian krańca`
                          : "stałe krańce"}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <dt className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Przebieg operacyjny
                      </dt>
                      <dd className="metric text-sm2 font-extrabold text-ink">
                        {formatKilometresExact(selectedMetrics.totalWithDeadheadMeters)}
                      </dd>
                      <span className="block text-tiny text-mute">liniowe + przejazdy</span>
                    </div>

                    <div className="min-w-0">
                      <dt className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Czas pracy / służby
                      </dt>
                      <dd className="metric text-sm2 font-extrabold text-ink">
                        {formatServiceHours(selectedMetrics.workBlockMinutes)}
                      </dd>
                      <span className="block text-tiny text-mute">
                        {selectedMetrics.shiftCount >= 2
                          ? `przerywana (${selectedMetrics.shiftCount} bl., rozp. ${shortHours(selectedMetrics.durationMinutes)})`
                          : `ciągła · ~${selectedMetrics.estimatedDriverShifts} zm.`}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <dt className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Jazda / postoje
                      </dt>
                      <dd className="metric text-sm2 font-extrabold text-ink">
                        {shortHours(selectedMetrics.drivingMinutes)} /{" "}
                        {shortHours(selectedMetrics.layoverMinutes)}
                      </dd>
                      <span className="block text-tiny text-mute">
                        ruch {selectedMetrics.utilizationPercent}%
                        {selectedMetrics.splitBreakMinutes > 0
                          ? ` · przerwa B ${shortHours(selectedMetrics.splitBreakMinutes)}`
                          : ""}
                      </span>
                    </div>

                    <div className="min-w-0">
                      <dt className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Prędkość kom. / jazdy
                      </dt>
                      <dd className="metric text-sm2 font-extrabold text-ink">
                        {selectedMetrics.commercialSpeedKmh.toLocaleString("pl-PL")} /{" "}
                        {selectedMetrics.runningSpeedKmh.toLocaleString("pl-PL")}{" "}
                        <span className="text-tiny font-bold text-mute">km/h</span>
                      </dd>
                      <span className="block text-tiny text-mute">z postojami / sama jazda</span>
                    </div>
                  </dl>

                  {/* Rozliczenie km i godzin wg linii dla brygady wieloliniowej */}
                  {selectedMetrics.lineBreakdown.length > 1 && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1 border-t border-line/70 pt-1.5">
                      <span className="text-tiny font-extrabold uppercase tracking-[0.06em] text-mute">
                        Podział na linie:
                      </span>
                      {selectedMetrics.lineBreakdown.map((share) => {
                        const pct =
                          selectedMetrics.revenueMeters > 0
                            ? Math.round((share.meters / selectedMetrics.revenueMeters) * 100)
                            : 0;
                        return (
                          <span
                            key={share.lineId}
                            className="inline-flex items-center gap-1 rounded-md border border-line bg-surface px-1.5 py-0.5 text-tiny"
                          >
                            {lineBadge(share.lineId, true)}
                            <span className="metric font-extrabold text-ink">
                              {formatKilometresExact(share.meters)}
                            </span>
                            <span className="text-mute">
                              ({share.trips} k. · {shortHours(share.drivingMinutes)} · {pct}%)
                            </span>
                          </span>
                        );
                      })}
                    </div>
                  )}

                  {/*
                    Zajezdnia: dojazd (WY) i zjazd (ZJ) wyłącznie dla planisty.
                    `depotLegsEnabled` wymaga roli planisty przekazanej z góry
                    (`showDepotLegs`) — w widoku zwykłego użytkownika ten blok
                    nie powstaje, więc nie ma ani wyboru zajezdni, ani wyników.
                  */}
                  {depotLegsEnabled && !selected.unassigned && (
                    <div
                      data-testid="brigade-depot-legs"
                      className="mt-1.5 border-t border-line/70 pt-1.5"
                    >
                      <div className="flex flex-wrap items-center gap-1.5">
                        <Building2 className="h-3 w-3 shrink-0 text-mute" />
                        <label
                          htmlFor="duty-depot-select"
                          className="text-2sm font-extrabold text-ink"
                        >
                          Zajezdnia (dojazd / zjazd)
                        </label>
                        <select
                          id="duty-depot-select"
                          data-testid="duty-depot-select"
                          aria-label="Zajezdnia do obliczenia dojazdu i zjazdu brygady"
                          value={selectedDepot?.id ?? ""}
                          onChange={(event) => {
                            const next = event.target.value;
                            setDepotChoice(next === "mzuk" || next === "ska" ? next : "");
                          }}
                          className={cn(
                            "ctl-h-7 max-w-full min-w-0 items-center rounded-md border border-line bg-surface px-2 text-2sm font-semibold text-ink",
                            compact && "flex-1",
                          )}
                        >
                          {!selectedDepot && <option value="">Wybierz zajezdnię</option>}
                          {DEPOTS.map((depot) => (
                            <option key={depot.id} value={depot.id}>
                              {depot.label}
                            </option>
                          ))}
                        </select>
                        {!depotChoice && selectedDepot && (
                          <span className="text-tiny text-mute">
                            dobierana wg przewoźnika brygady
                          </span>
                        )}
                      </div>

                      {depotLegs ? (
                        <div
                          className="mt-1 flex flex-col gap-0.5"
                          data-testid="brigade-depot-legs-result"
                        >
                          {[depotLegs.pullOut, depotLegs.pullIn].map((leg) => (
                            <div
                              key={leg.kind}
                              className="flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 text-2sm"
                            >
                              <span className="font-extrabold text-ink">
                                {leg.kind === "WY" ? "Dojazd (WY):" : "Zjazd (ZJ):"}
                              </span>
                              <span className="min-w-0 font-semibold text-ink-soft">
                                {leg.fromName} → {leg.toName}
                              </span>
                              {leg.meters != null ? (
                                <>
                                  <span className="metric font-extrabold text-brand-ink">
                                    {formatKilometresExact(leg.meters)}
                                  </span>
                                  {leg.minutes != null && (
                                    <span className="metric font-bold text-ink">
                                      {minutesLabel(leg.minutes)}
                                    </span>
                                  )}
                                  {leg.depotMs != null && (
                                    <span className="text-mute">
                                      {leg.kind === "WY" ? "wyjazd o " : "przyjazd o "}
                                      {formatWarsawClock(leg.depotMs)}
                                    </span>
                                  )}
                                  {leg.source === "scheduled" && (
                                    <span className="text-tiny text-mute">
                                      kurs techniczny z rozkładu
                                    </span>
                                  )}
                                </>
                              ) : (
                                <span className="font-semibold text-warning">
                                  brak współrzędnych krańca — nie policzono
                                </span>
                              )}
                            </div>
                          ))}
                          <p
                            data-testid="brigade-depot-legs-total"
                            className="text-2sm text-ink-soft"
                          >
                            Razem dojazd + zjazd:{" "}
                            <strong className="metric text-ink">
                              {formatKilometresExact(depotLegs.totalMeters)}
                            </strong>{" "}
                            ·{" "}
                            <strong className="metric text-ink">
                              {minutesLabel(depotLegs.totalMinutes)}
                            </strong>
                            {!depotLegs.complete && (
                              <span className="text-mute"> (policzono tylko dostępne nogi)</span>
                            )}
                          </p>
                          <p className="text-tiny leading-snug text-mute">
                            Szacunek planistyczny: km ≈ odległość prosta ×1,28, czas przy 25 km/h.
                            Jawne kursy WY/ZJ z GTFS liczono z rozkładu.
                          </p>
                        </div>
                      ) : (
                        <p className="mt-1 text-2sm text-mute">
                          {selectedDepot
                            ? "Brak kursów do policzenia dojazdu i zjazdu."
                            : "Wybierz zajezdnię, aby policzyć dojazd i zjazd tej brygady."}
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {showTechnicalNotes && (
                <div className="mx-2.5 mt-1.5 shrink-0">
                  <DutyMileageCalculator
                    routes={routes}
                    controlledDateId={dateId}
                    preloadedBrigades={visibleItems}
                    selectedBrigade={selected}
                    onPreviewCourse={onPreviewCourse}
                    collapsible
                    defaultCollapsed
                    compact={compact}
                    title={`Kalkulator km w przedziale godzin (${displayDuty(selected.number)})`}
                  />
                </div>
              )}

              {showTechnicalNotes && (
                <LineRestrictions
                  className="mx-2.5 mt-1.5 shrink-0"
                  lines={selectedLines.length ? selectedLines : [selected.primaryLine || "2"]}
                />
              )}

              <p className="mx-2.5 mt-2 text-tiny text-mute">
                GPS: obserwacje, nie potwierdzenie kursu.
              </p>
              {/* Tabela kursów */}
              {!compact && (
                <div
                  className={cn(
                    "mt-1.5 grid shrink-0 items-center gap-1.5 border-y border-line bg-raised/60 px-2.5 py-0.5 text-2xs font-extrabold uppercase tracking-[0.08em] text-mute",
                    tripColumns,
                  )}
                  aria-hidden="true"
                >
                  <span>Lin.</span>
                  <span className="whitespace-nowrap">Godziny</span>
                  <span className="hidden sm:block">Trasa (od → do)</span>
                  <span className="text-right">Czas</span>
                  {showTechnicalNotes && <span className="text-right">Km</span>}
                  {showTechnicalNotes && <span className="text-right">Postój</span>}
                  {showTechnicalNotes && canLoadToPlanner && (
                    <span className="hidden text-right sm:block">Planer</span>
                  )}
                  {!showTechnicalNotes && onPreviewCourse && (
                    <span className="text-right">Mapa</span>
                  )}
                </div>
              )}

              <div
                className={cn(
                  "duty-trips-scroll",
                  compact
                    ? "mt-1 border-t border-line overflow-visible"
                    : "min-h-0 flex-1 overflow-y-auto",
                )}
              >
                {shownDetail.map((trip, index) => {
                  const durationMinutes = Math.max(
                    0,
                    Math.round((trip.endMs - trip.startMs) / 60_000),
                  );
                  const nextTrip = index < shownDetail.length - 1 ? shownDetail[index + 1] : null;
                  const breakMinutes = nextTrip
                    ? Math.max(0, Math.round((nextTrip.startMs - trip.endMs) / 60_000))
                    : null;
                  const isRelocation = Boolean(
                    nextTrip &&
                    trip.lastStop.id &&
                    nextTrip.firstStop.id &&
                    trip.lastStop.id !== nextTrip.firstStop.id &&
                    trip.lastStop.name.split("-")[0].trim().toLowerCase() !==
                      nextTrip.firstStop.name.split("-")[0].trim().toLowerCase(),
                  );
                  const liveBus = vehicleFor(selected);
                  const liveStart = liveBus?.dutyTripStartMs;
                  const liveHere =
                    typeof liveStart === "number" &&
                    Math.abs(trip.startMs - liveStart) <= 90_000 &&
                    liveBus?.routeName.trim().toUpperCase() === trip.lineId.trim().toUpperCase() &&
                    (!liveBus.tripId || liveBus.tripId === trip.id);
                  const technical = isTechnicalLine(trip.lineId);
                  const observations =
                    !selected.unassigned && historyData?.dateId === dateId
                      ? observationsForBrigadeTrip(
                          trip,
                          historyByTrip.get(trip.id) ?? [],
                          historyData.base,
                          selected.number,
                        )
                      : [];

                  const actions = (
                    <div className="col-span-full flex flex-wrap items-center gap-2 text-mini font-bold">
                      <span
                        className={cn(
                          clock < trip.startMs
                            ? "text-mute"
                            : clock < trip.endMs
                              ? "text-brand-ink"
                              : "text-ink-soft",
                        )}
                      >
                        {clock < trip.startMs
                          ? "Zaplanowany"
                          : clock < trip.endMs
                            ? "W trakcie wg rozkładu"
                            : "Zakończony wg rozkładu"}
                      </span>
                      {onSimulate && (
                        <button
                          type="button"
                          onClick={() => onSimulate([trip.id], dateId)}
                          className="ml-auto ctl-h-8 inline-flex items-center rounded-lg bg-brand px-3 text-on-brand"
                        >
                          Symuluj
                        </button>
                      )}
                    </div>
                  );
                  if (compact) {
                    return (
                      <article
                        key={`${trip.id}-${index}`}
                        className={cn(
                          "duty-trip-card flex flex-col gap-1 border-b border-line/55 px-2.5 py-2 text-2sm last:border-b-0",
                          liveHere ? "bg-emerald-500/10" : technical ? "bg-warning-soft/40" : "",
                        )}
                        data-live-trip={liveHere ? "true" : undefined}
                        data-technical={technical ? "true" : undefined}
                        title={`${trip.firstStop.name} → ${trip.lastStop.name} · kierunek ${trip.destination}`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                            {lineBadge(trip.lineId, true)}
                            {trip.manualAssignment && (
                              <span className="text-tiny font-bold text-brand-ink">
                                Przypisano ręcznie
                              </span>
                            )}
                            <span className="metric flex items-center gap-0.5 whitespace-nowrap text-2sm font-bold">
                              <span className="text-brand-ink">
                                {formatBrigadeClock(trip.startMs)}
                              </span>
                              <span className="text-mini text-mute">→</span>
                              <span className="text-ink">{formatBrigadeClock(trip.endMs)}</span>
                            </span>
                            {technical && (
                              <span className="shrink-0 rounded bg-warning/15 px-1.5 py-0.5 text-tiny font-extrabold uppercase text-warning">
                                {["WY", "ZJ"].includes(trip.lineId.toUpperCase())
                                  ? "dojazd"
                                  : "techn."}
                              </span>
                            )}
                            {liveHere && liveBus && (
                              <span className="flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1.5 py-0.5 text-tiny font-extrabold text-emerald-700 dark:text-emerald-300">
                                <Radio className="h-2.5 w-2.5" /> #{liveBus.vehicleId}
                              </span>
                            )}
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {onPreviewCourse && (
                              <button
                                type="button"
                                data-testid="preview-course-button"
                                aria-label={`Pokaż przebieg kursu linii ${trip.lineId} od ${formatBrigadeClock(trip.startMs)}`}
                                onClick={() => void handlePreviewCourse(trip.id)}
                                disabled={previewingTripId !== null}
                                title="Pokaż przebieg tego kursu na mapie"
                                className="inline-flex ctl-h-6 items-center gap-1 rounded-md border border-brand/30 bg-brand-soft px-2 text-tiny font-extrabold text-brand-ink transition-colors hover:bg-brand hover:text-on-brand disabled:opacity-50"
                              >
                                {previewingTripId === trip.id ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <MapIcon className="h-3 w-3" />
                                )}
                                {showTechnicalNotes ? "Trasa" : "Przebieg"}
                              </button>
                            )}
                            {showTechnicalNotes && canLoadToPlanner && (
                              <button
                                type="button"
                                onClick={() => void loadSingleTripToPlanner(selected, trip)}
                                disabled={loadingTripId === trip.id}
                                title="Wczytaj wszystkie przystanki i godzinę tego kursu do Planera tras"
                                className="inline-flex ctl-h-6 items-center rounded-md border border-line bg-raised px-2 text-tiny font-extrabold text-ink-soft transition-colors hover:border-brand/50 hover:bg-brand-soft hover:text-brand-ink disabled:opacity-50"
                              >
                                {loadingTripId === trip.id ? "…" : "Kurs →"}
                              </button>
                            )}
                          </div>
                        </div>

                        <div className="whitespace-normal break-words text-2sm leading-snug text-ink">
                          {trip.firstStop.name}
                          <span className="text-mute"> → </span>
                          <span className="font-semibold text-brand-ink">{trip.lastStop.name}</span>
                        </div>

                        <CourseObservations
                          records={observations}
                          ready={historyData?.dateId === dateId}
                        />
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-mini text-mute">
                          <span className="metric font-semibold text-ink-soft">
                            Czas: {minutesLabel(durationMinutes)}
                          </span>
                          {trip.length > 0 && (
                            <span className="metric font-semibold text-ink">
                              · {formatKilometres(trip.length)}
                            </span>
                          )}
                          {breakMinutes !== null && breakMinutes > 0 && (
                            <span
                              className={cn(
                                "metric",
                                breakMinutes > 90 ? "font-bold text-warning" : "text-mute",
                              )}
                            >
                              · postój {minutesLabel(breakMinutes)}
                            </span>
                          )}
                          {isRelocation && showTechnicalNotes && (
                            <span
                              title={`Zmiana krańca przed kolejnym kursem (${nextTrip?.firstStop.name})`}
                              className="rounded border border-warning/35 bg-warning-soft px-1.5 py-0.5 text-tiny font-bold text-warning"
                            >
                              zmiana pętli
                            </span>
                          )}
                        </div>
                        {actions}
                      </article>
                    );
                  }

                  return (
                    <article
                      key={`${trip.id}-${index}`}
                      className={cn(
                        "duty-trip-card grid items-center gap-x-1.5 gap-y-1 border-b border-line/50 px-2.5 py-1 text-2sm last:border-b-0",
                        tripColumns,
                        liveHere ? "bg-emerald-500/10" : technical ? "bg-warning-soft/40" : "",
                      )}
                      data-live-trip={liveHere ? "true" : undefined}
                      data-technical={technical ? "true" : undefined}
                      title={`${trip.firstStop.name} → ${trip.lastStop.name} · kierunek ${trip.destination}`}
                    >
                      <span className="flex items-center">{lineBadge(trip.lineId, true)}</span>
                      <span className="metric flex items-center gap-0.5 whitespace-nowrap font-bold">
                        <span className="text-brand-ink">{formatBrigadeClock(trip.startMs)}</span>
                        <span className="text-tiny text-mute">→</span>
                        <span className="text-ink">{formatBrigadeClock(trip.endMs)}</span>
                      </span>
                      <span className="order-last col-span-full flex min-w-0 items-center gap-1 sm:order-none sm:col-span-1">
                        {trip.manualAssignment && (
                          <span className="text-tiny font-bold text-brand-ink">
                            Przypisano ręcznie
                          </span>
                        )}
                        {technical && (
                          <span className="shrink-0 rounded bg-warning/15 px-1 text-3xs font-extrabold uppercase text-warning">
                            {["WY", "ZJ"].includes(trip.lineId.toUpperCase()) ? "dojazd" : "techn."}
                          </span>
                        )}
                        {liveHere && liveBus && (
                          <span className="flex shrink-0 items-center gap-0.5 rounded bg-emerald-500/15 px-1 text-2xs font-extrabold text-emerald-700 dark:text-emerald-300">
                            <Radio className="h-2 w-2" /> #{liveBus.vehicleId}
                          </span>
                        )}
                        <span className="duty-trip-route min-w-0 truncate text-ink">
                          {trip.firstStop.name}
                          <span className="text-mute"> → </span>
                          <span className="font-semibold text-brand-ink">{trip.lastStop.name}</span>
                        </span>
                        {isRelocation && showTechnicalNotes && (
                          <span
                            title={`Zmiana krańca przed kolejnym kursem (${nextTrip?.firstStop.name})`}
                            className="shrink-0 rounded border border-warning/35 bg-warning-soft px-1 text-3xs font-bold text-warning"
                          >
                            zm. pętli
                          </span>
                        )}
                      </span>
                      <span className="metric text-right text-mini text-ink-soft">
                        {minutesLabel(durationMinutes)}
                      </span>
                      {showTechnicalNotes && (
                        <span className="metric text-right text-mini font-semibold text-ink">
                          {trip.length > 0 ? formatKilometres(trip.length).replace(" km", "") : "—"}
                        </span>
                      )}
                      {showTechnicalNotes && (
                        <span
                          className={cn(
                            "metric text-right text-mini",
                            breakMinutes !== null && breakMinutes > 90
                              ? "font-bold text-warning"
                              : "text-mute",
                          )}
                        >
                          {breakMinutes === null ? "" : minutesLabel(breakMinutes)}
                        </span>
                      )}
                      {showTechnicalNotes && (canLoadToPlanner || onPreviewCourse) && (
                        <span className="flex justify-end gap-1">
                          {onPreviewCourse && (
                            <button
                              type="button"
                              data-testid="preview-course-button"
                              aria-label={`Pokaż przebieg kursu linii ${trip.lineId} od ${formatBrigadeClock(trip.startMs)}`}
                              onClick={() => void handlePreviewCourse(trip.id)}
                              disabled={previewingTripId !== null}
                              title="Pokaż przebieg tego kursu i włącz nawigację po trasie"
                              className="inline-flex ctl-h-5 items-center gap-0.5 rounded border border-brand/30 bg-brand-soft px-1.5 text-tiny font-extrabold text-brand-ink transition-colors hover:bg-brand hover:text-on-brand disabled:opacity-50"
                            >
                              {previewingTripId === trip.id ? (
                                <Loader2 className="h-2.5 w-2.5 animate-spin" />
                              ) : (
                                <MapIcon className="h-2.5 w-2.5" />
                              )}
                              Trasa
                            </button>
                          )}
                          {canLoadToPlanner && (
                            <button
                              type="button"
                              onClick={() => void loadSingleTripToPlanner(selected, trip)}
                              disabled={loadingTripId === trip.id}
                              title="Wczytaj wszystkie przystanki i godzinę tego kursu do Planera tras"
                              className="hidden rounded border border-line bg-raised px-1.5 py-0.5 text-tiny font-extrabold text-ink-soft transition-colors hover:border-brand/50 hover:bg-brand-soft hover:text-brand-ink disabled:opacity-50 sm:inline-flex"
                            >
                              {loadingTripId === trip.id ? "…" : "Kurs →"}
                            </button>
                          )}
                        </span>
                      )}
                      {!showTechnicalNotes && onPreviewCourse && (
                        <span className="flex justify-end">
                          <button
                            type="button"
                            data-testid="preview-course-button"
                            aria-label={`Pokaż przebieg kursu linii ${trip.lineId} od ${formatBrigadeClock(trip.startMs)}`}
                            onClick={() => void handlePreviewCourse(trip.id)}
                            disabled={previewingTripId !== null}
                            title="Pokaż przebieg tego kursu i wszystkie przystanki na mapie"
                            className="inline-flex ctl-h-6 items-center gap-1 rounded-md border border-brand/30 bg-brand-soft px-1.5 text-tiny font-extrabold text-brand-ink transition-colors hover:bg-brand hover:text-on-brand disabled:opacity-50"
                          >
                            {previewingTripId === trip.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <MapIcon className="h-3 w-3" />
                            )}
                            Przebieg
                          </button>
                        </span>
                      )}
                      <div className="col-span-full">
                        <CourseObservations
                          records={observations}
                          ready={historyData?.dateId === dateId}
                        />
                      </div>
                      {actions}
                    </article>
                  );
                })}
                {detail.length > shownDetail.length && (
                  <p className="px-3 py-2 text-center text-mini leading-relaxed text-mute">
                    {shownDetail.length} z {detail.length} kursów.
                  </p>
                )}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
