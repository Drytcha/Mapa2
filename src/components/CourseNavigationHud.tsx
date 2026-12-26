import type { SimMode } from "@/lib/courseSimulation";
import { memo, useState } from "react";
import {
  ArrowUp,
  ArrowUpLeft,
  ArrowUpRight,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  CornerUpLeft,
  CornerUpRight,
  Flag,
  LocateFixed,
  Navigation,
  Pause,
  Play,
  Radio,
  RotateCcw,
  TriangleAlert,
  X,
} from "lucide-react";
import { useSharedClock } from "@/lib/core/runtimeHub";
import { formatWarsawClock } from "@/lib/core/time";
import {
  computeCoursePunctuality,
  formatNavDistance,
  type CourseManeuverKind,
  type CourseNavRoute,
  type CourseNavState,
} from "@/lib/courseNavigation";
import { DELAY_STYLES, delayTone, formatDelay } from "@/lib/delay";
import { cn } from "@/utils/cn";

export interface CourseNavigationHudProps {
  dutyProgress?: string;
  route: CourseNavRoute;
  state: CourseNavState;
  startedAtMs?: number;
  mode: "gps" | "sim";
  onModeChange: (mode: "gps" | "sim") => void;
  simMode: SimMode;
  onSimMode: (mode: SimMode) => void;
  simKmh: number;
  simPlaying: boolean;
  onToggleSimPlay: () => void;
  simSpeedMultiplier: number;
  onSimSpeedChange: (value: number) => void;
  gpsAvailable: boolean;
  gpsSpeedKmh: number | null;
  followingCamera: boolean;
  onRecenterCamera: () => void;
  punctualityMode: "schedule" | "relative";
  onTogglePunctualityMode: () => void;
  onStepStop: (delta: -1 | 1) => void;
  onJumpToStop: (stopIndex: number) => void;
  onStopNavigation: () => void;
}

function ManeuverIcon({ kind }: { kind: CourseManeuverKind }) {
  switch (kind) {
    case "left":
    case "sharp-left":
      return <CornerUpLeft className="h-5 w-5" strokeWidth={2.5} />;
    case "slight-left":
      return <ArrowUpLeft className="h-5 w-5" strokeWidth={2.5} />;
    case "right":
    case "sharp-right":
      return <CornerUpRight className="h-5 w-5" strokeWidth={2.5} />;
    case "slight-right":
      return <ArrowUpRight className="h-5 w-5" strokeWidth={2.5} />;
    case "uturn":
      return <RotateCcw className="h-5 w-5" strokeWidth={2.5} />;
    case "arrive":
      return <Flag className="h-5 w-5" strokeWidth={2.4} />;
    case "depart":
    case "straight":
    default:
      return <ArrowUp className="h-5 w-5" strokeWidth={2.5} />;
  }
}

function CourseNavigationHudInner({
  dutyProgress,
  route,
  state,
  startedAtMs,
  mode,
  onModeChange,
  simMode,
  onSimMode,
  simKmh,
  simPlaying,
  onToggleSimPlay,
  simSpeedMultiplier,
  onSimSpeedChange,
  gpsAvailable,
  gpsSpeedKmh,
  followingCamera,
  onRecenterCamera,
  punctualityMode,
  onTogglePunctualityMode,
  onStepStop,
  onJumpToStop,
  onStopNavigation,
}: CourseNavigationHudProps) {
  const [collapsed, setCollapsed] = useState(false);
  const simulationOnly = route.simulationOnly === true;
  const clockNow = useSharedClock(1_000, startedAtMs !== undefined && route.startMs !== null);

  const deltaSec =
    startedAtMs !== undefined
      ? computeCoursePunctuality(route, state.alongMeters, clockNow, startedAtMs, punctualityMode)
      : state.scheduleDeltaSeconds;
  const punctualityStyle = deltaSec !== null ? DELAY_STYLES[delayTone(deltaSec)] : null;
  const punctualityText =
    deltaSec !== null ? (Math.abs(deltaSec) <= 20 ? "0:00" : formatDelay(deltaSec)) : null;

  const nextStop = state.nextStop;
  const followingStop = state.followingStop;
  const nextStopClock =
    state.plannedClockAtNextStopMs != null
      ? formatWarsawClock(state.plannedClockAtNextStopMs)
      : null;

  return (
    <section
      aria-label="Sterownik nawigacji po trasie kursu"
      data-testid="course-nav-hud"
      // `max-w-full` jest konieczne: sterownik stoi w kolumnie nad mapą, która
      // na telefonie kończy się przed paskiem narzędzi — bez tego szeroki HUD
      // wchodził pod przyciski przy prawej krawędzi.
      className="pointer-events-auto w-[min(410px,calc(100vw-20px))] max-w-full overflow-hidden rounded-2xl border border-line/60 bg-surface/98 shadow-[0_14px_38px_rgba(15,23,42,0.22)]"
    >
      {/* Górny wiersz sterownika: linia, kierunek, punktualność i zamknięcie */}
      <div className="flex items-center gap-2 border-b border-line/50 bg-raised/70 px-3 py-2">
        <span
          className="metric grid ctl-h-7 min-w-[34px] shrink-0 place-items-center rounded-lg px-2 text-md font-extrabold shadow-xs"
          style={{ backgroundColor: route.color, color: route.textColor }}
        >
          {route.routeShort}
        </span>

        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-body font-extrabold text-ink">{route.headsign}</span>
            {dutyProgress && (
              <span className="shrink-0 text-mini text-brand-ink">{dutyProgress}</span>
            )}
            {route.dutyCode && (
              <span className="metric shrink-0 rounded bg-soft px-1.5 py-0.5 text-2sm font-bold text-mute">
                {route.dutyCode}
              </span>
            )}
          </div>
          {simulationOnly && (
            <span
              data-testid="course-nav-simulation-only"
              className="block truncate text-mini font-bold text-amber-800 dark:text-amber-300"
            >
              Trasa nieautoryzowana · tylko symulacja
            </span>
          )}
        </div>

        {punctualityStyle && punctualityText && (
          <button
            type="button"
            data-testid="course-nav-punctuality"
            onClick={onTogglePunctualityMode}
            title={
              punctualityMode === "schedule"
                ? "Odchyłka względem godzin rozkładowych (kliknij, aby liczyć od momentu startu jazdy)"
                : "Odchyłka liczona od momentu startu jazdy (kliknij, aby przełączyć na zegar rozkładu)"
            }
            className="metric flex shrink-0 items-center gap-1 rounded-lg px-2 py-1 text-body font-black shadow-xs transition-transform active:scale-95"
            style={{
              backgroundColor: punctualityStyle.bg,
              color: punctualityStyle.fg,
            }}
          >
            <span>{punctualityText}</span>
            <span className="text-tiny font-bold uppercase opacity-80">
              {punctualityMode === "relative" ? "start" : "plan"}
            </span>
          </button>
        )}

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? "Rozwiń sterownik nawigacji" : "Zwiń sterownik nawigacji"}
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-soft transition-colors hover:bg-soft hover:text-ink"
        >
          {collapsed ? <ChevronDown className="h-4 w-4" /> : <ChevronUp className="h-4 w-4" />}
        </button>

        <button
          type="button"
          data-testid="course-nav-stop-btn"
          onClick={onStopNavigation}
          aria-label="Zakończ nawigację po trasie kursu"
          title="Zakończ nawigację"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-lg text-ink-soft transition-colors hover:bg-warning-soft hover:text-warning"
        >
          <X className="h-4 w-4" strokeWidth={2.3} />
        </button>
      </div>

      {!collapsed && (
        <>
          {/* Sekcja manewru drogowego / ostrzeżenia o zjechaniu z trasy */}
          <div className="px-3 pt-2.5">
            {state.offRoute ? (
              <div
                role="status"
                data-testid="course-nav-offroute"
                className="flex items-center gap-2.5 rounded-xl bg-amber-500/15 px-3 py-2.5 text-amber-900 ring-1 ring-amber-500/35 dark:text-amber-200"
              >
                <TriangleAlert className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-body font-extrabold leading-tight">
                    Poza trasą linii ({formatNavDistance(state.offRouteMeters)})
                  </div>
                  <div className="mt-0.5 text-2sm opacity-90">
                    Wróć na oznaczoną trasę kursu na mapie
                  </div>
                </div>
              </div>
            ) : state.finished ? (
              <div className="flex items-center gap-2.5 rounded-xl bg-emerald-500/15 px-3 py-2.5 text-emerald-900 dark:text-emerald-200">
                <Flag className="h-5 w-5 shrink-0 text-emerald-600 dark:text-emerald-400" />
                <div className="min-w-0 flex-1">
                  <div className="text-body font-extrabold">
                    Koniec kursu — osiągnięto pętlę końcową
                  </div>
                  {nextStop && <div className="text-sm2 opacity-85">{nextStop.name}</div>}
                </div>
              </div>
            ) : (
              <div
                data-testid="course-nav-maneuver"
                className="flex items-center gap-2.5 rounded-xl bg-brand-soft/80 px-3 py-2 text-ink"
              >
                <span className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand text-on-brand">
                  <ManeuverIcon kind={state.nextManeuver.kind} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-body font-extrabold text-ink">
                      {state.nextManeuver.instruction}
                    </span>
                    <span className="metric shrink-0 text-body font-black text-brand-ink">
                      {state.distanceToManeuverMeters <= 25
                        ? "Teraz"
                        : `za ${formatNavDistance(state.distanceToManeuverMeters)}`}
                    </span>
                  </div>
                  <div className="mt-0.5 flex items-center justify-between text-2sm text-mute">
                    <span>Do końca kursu: {formatNavDistance(state.remainingMeters)}</span>
                    {mode === "gps" && gpsSpeedKmh !== null && (
                      <span className="metric font-bold text-ink-soft">
                        {Math.round(gpsSpeedKmh)} km/h
                      </span>
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Sekcja następnego przystanku (jak na sterowniku kierowcy) */}
          {nextStop && (
            <div className="px-3 py-2.5">
              <div
                data-testid="course-nav-next-stop"
                className={cn(
                  "rounded-xl px-3 py-2.5 transition-colors",
                  state.atStopZone ? "bg-emerald-500/14 ring-1 ring-emerald-500/35" : "bg-soft/65",
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-2sm font-bold uppercase tracking-[0.06em] text-mute">
                    {state.atStopZone
                      ? "Strefa przystanku"
                      : `Następny przystanek (${nextStop.number}/${route.stops.length})`}
                  </span>
                  <div className="flex items-center gap-2">
                    {nextStopClock && nextStopClock !== "—" && (
                      <span className="metric text-sm2 font-bold text-ink-soft">
                        plan {nextStopClock}
                      </span>
                    )}
                    <span className="metric rounded-md bg-surface px-1.5 py-0.5 text-sm2 font-black text-brand-ink">
                      {state.atStopZone
                        ? "Na miejscu"
                        : formatNavDistance(state.distanceToNextStopMeters)}
                    </span>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => onJumpToStop(nextStop.index)}
                  className="mt-1 flex w-full items-center gap-2 text-left"
                  title="Wycentruj mapę na tym przystanku"
                >
                  <span
                    className="metric grid ctl-h-6 min-w-[24px] shrink-0 place-items-center rounded-full px-1.5 text-sm2 font-black text-white shadow-xs"
                    style={{ backgroundColor: route.color }}
                  >
                    {nextStop.number}
                  </span>
                  <span className="min-w-0 flex-1 truncate text-lg2 font-extrabold text-ink">
                    {nextStop.name}
                  </span>
                </button>

                {followingStop && (
                  <div className="mt-1.5 flex items-center gap-1.5 border-t border-line/45 pt-1.5 text-sm2 text-mute">
                    <span className="shrink-0">Następnie:</span>
                    <span className="metric font-bold text-ink-soft">#{followingStop.number}</span>
                    <span className="min-w-0 flex-1 truncate font-medium text-ink-soft">
                      {followingStop.name}
                    </span>
                    {followingStop.departureMs ? (
                      <span className="metric shrink-0 font-semibold">
                        {formatWarsawClock(followingStop.departureMs)}
                      </span>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Pasek postępu całej trasy */}
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-soft">
                <div
                  className="h-full rounded-full bg-brand transition-[width] duration-200"
                  style={{ width: `${Math.round(state.progress * 100)}%` }}
                />
              </div>
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1 text-2sm font-bold">
            <span>
              Aktualny:{" "}
              {route.stops[
                state.finished ? route.stops.length - 1 : Math.max(0, state.nextStopIndex - 1)
              ]?.name ?? "—"}
            </span>
            <span>Pozostało: {Math.max(0, route.stops.length - state.passedStopCount)}</span>
            {mode === "sim" && (
              <>
                <select
                  className="max-w-full rounded-lg bg-soft p-2"
                  aria-label="Tryb przejazdu"
                  value={simMode}
                  onChange={(e) => onSimMode(e.target.value as SimMode)}
                >
                  <option value="fixed">Stała prędkość</option>
                  <option value="schedule" disabled={!route.hasScheduleTimes}>
                    Według rozkładu
                  </option>
                  <option value="stops">Od przystanku do przystanku</option>
                </select>
                {simMode !== "stops" && <span>{Math.round(simKmh)} km/h</span>}
              </>
            )}
          </div>
          {/* Dolny pasek sterowania: GPS na żywo / Symulacja + przystanki + kamera */}
          <div className="flex flex-wrap items-center justify-between gap-1.5 border-t border-line/50 bg-raised/50 px-3 py-2">
            <div className="inline-flex rounded-xl bg-soft/80 p-0.5">
              {!simulationOnly && (
                <button
                  type="button"
                  data-testid="course-nav-mode-gps"
                  onClick={() => onModeChange("gps")}
                  className={cn(
                    "flex ctl-h-7 items-center gap-1 rounded-lg px-2.5 text-sm2 font-bold transition-colors",
                    mode === "gps"
                      ? "bg-surface text-brand-ink shadow-xs"
                      : "text-mute hover:text-ink",
                  )}
                >
                  <Radio
                    className={cn(
                      "h-3.5 w-3.5",
                      mode === "gps" && gpsAvailable && "text-emerald-500",
                    )}
                  />
                  GPS na żywo
                </button>
              )}
              <button
                type="button"
                data-testid="course-nav-mode-sim"
                onClick={() => onModeChange("sim")}
                className={cn(
                  "flex ctl-h-7 items-center gap-1 rounded-lg px-2.5 text-sm2 font-bold transition-colors",
                  mode === "sim"
                    ? "bg-surface text-brand-ink shadow-xs"
                    : "text-mute hover:text-ink",
                )}
              >
                <Navigation className="h-3.5 w-3.5" />
                Symulacja
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-1">
              {mode === "sim" && (
                <>
                  <button
                    type="button"
                    data-testid="course-nav-sim-play"
                    onClick={onToggleSimPlay}
                    aria-label={simPlaying ? "Wstrzymaj symulację" : "Wznów symulację"}
                    className="flex ctl-h-7 items-center gap-1 rounded-lg bg-brand px-2.5 text-sm2 font-bold text-on-brand"
                  >
                    {simPlaying ? (
                      <Pause className="h-3 w-3" fill="currentColor" strokeWidth={0} />
                    ) : (
                      <Play className="h-3 w-3" fill="currentColor" strokeWidth={0} />
                    )}
                    {simPlaying ? "Pauza" : "Jedź"}
                  </button>
                  {simMode !== "stops" && (
                    <label className="flex items-center gap-1 text-mini font-bold tabular-nums">
                      <input
                        aria-label="Prędkość symulacji"
                        type="range"
                        min="0.5"
                        max="20"
                        step="0.5"
                        className="h-9 w-20 accent-brand"
                        data-testid="course-nav-sim-speed"
                        value={simSpeedMultiplier}
                        onChange={(e) => onSimSpeedChange(e.currentTarget.valueAsNumber)}
                      />
                      {simSpeedMultiplier}×
                    </label>
                  )}
                </>
              )}

              <button
                type="button"
                onClick={() => onStepStop(-1)}
                title="Poprzedni przystanek"
                aria-label="Poprzedni przystanek"
                className="grid h-7 w-7 place-items-center rounded-lg bg-soft text-ink-soft hover:text-ink"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => onStepStop(1)}
                title="Zlicz przystanek i przejdź do następnego"
                aria-label="Następny przystanek"
                className="grid h-7 w-7 place-items-center rounded-lg bg-soft text-ink-soft hover:text-ink"
              >
                <ChevronRight className="h-4 w-4" />
              </button>

              <button
                type="button"
                data-testid="course-nav-recenter"
                onClick={onRecenterCamera}
                aria-pressed={followingCamera}
                title="Podążaj kamerą za pojazdem"
                aria-label="Podążaj kamerą za pojazdem"
                className={cn(
                  "flex ctl-h-7 items-center gap-1 rounded-lg px-2 text-sm2 font-bold transition-colors",
                  followingCamera
                    ? "bg-brand-soft text-brand-ink"
                    : "bg-soft text-ink-soft hover:text-ink",
                )}
              >
                <LocateFixed className="h-3.5 w-3.5" />
                Śledź
              </button>
            </div>
          </div>
        </>
      )}
    </section>
  );
}

const CourseNavigationHud = memo(CourseNavigationHudInner);
export default CourseNavigationHud;
