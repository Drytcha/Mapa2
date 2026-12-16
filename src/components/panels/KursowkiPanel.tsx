import { useEffect, useState } from "react";
import { BusFront, ChevronLeft, ChevronRight, Clock, Map as MapIcon } from "lucide-react";
import {
  ensureGtfsSeeded,
  getFeedDateRange,
  getBrigadeShapeOverlay,
  getBrigadeShapeVariants,
  getGtfsStore,
  getTripStops,
  tripDistanceMeters,
  type BrigadeShapeOverlay,
} from "../../lib/engine/gtfsStore";
import {
  getDutyCatalog,
  getDutyDetail,
  buildBrigadesCsv,
  downloadText,
} from "../../lib/engine/dutyRoster";
import { serviceDateId, formatClock } from "../../lib/core/time";
import { routeColorFor } from "../../lib/engine/fleetEnrich";
import { formatDistance } from "../../lib/engine/geo";
import { exportPdf } from "../../lib/pdfExport";
import { renderBrigadeMapCanvas } from "../../lib/pdfMap";
import type { BrigadeItem, BrigadeTripView, StopDepartureItem } from "../../lib/types";
import { useRolePreferences } from "../../lib/stores/rolePreferences";
import { Button, EmptyState, ErrorState, Pill } from "../UI";

const DATE_FMT = new Intl.DateTimeFormat("pl-PL", {
  weekday: "short",
  day: "numeric",
  month: "long",
  year: "numeric",
});

function shiftDateId(dateId: string, days: number): string {
  const d = new Date(`${dateId}T12:00:00`);
  d.setDate(d.getDate() + days);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function offsetDateId(days: number): string {
  return serviceDateId(Date.now() + days * 24 * 3600 * 1000);
}

export function KursowkiPanel({
  onPreviewCourse,
  onShowBrigadeOverlay,
  activeBrigadeOverlayTitle = null,
}: {
  /** Otwarcie kursu w widoku „Jak jedzie” ( CoursePanel ) — jak klik odjazdu na przystanku. */
  onPreviewCourse?: (departure: StopDepartureItem) => void;
  /** Narysuj wszystkie warianty trasy brygady na mapie (jak stary przycisk „Na mapie”). */
  onShowBrigadeOverlay?: (overlay: BrigadeShapeOverlay) => void;
  /** Tytuł aktualnie narysowanej brygady — do przełącznika (toggle). */
  activeBrigadeOverlayTitle?: string | null;
}) {
  const [dateId, setDateId] = useState(() => serviceDateId(Date.now()));
  const [range, setRange] = useState<{ min: string; max: string } | null>(null);
  const [items, setItems] = useState<BrigadeItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState("");
  // Wybór firmy (przewoźnika) kursówek — zapamiętywany w preferencjach,
  // żeby po powrocie do panelu nie wracał do „Wszystkie firmy”.
  const operatorFilter = useRolePreferences((s) => s.kursowkiOperator);
  const setOperatorFilter = useRolePreferences((s) => s.setKursowkiOperator);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<ReturnType<typeof getDutyDetail>>(null);
  const [overlayNotice, setOverlayNotice] = useState<string | null>(null);

  const load = async (day: string) => {
    setLoading(true);
    setError(null);
    try {
      const store = (await ensureGtfsSeeded()) ?? getGtfsStore();
      if (!store) {
        setError("Nie udało się pobrać rozkładu GTFS. Sprawdź sieć i spróbuj ponownie.");
        setLoading(false);
        return;
      }
      setRange(getFeedDateRange(store));
      // Kursówki danego dnia — w każdy dzień rozkładu są inne (RS/SO/NS/NH).
      setItems(getDutyCatalog(store, day));
      setSelected(null);
      setDetail(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Błąd ładowania kursówek.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(dateId);
  }, [dateId]);

  // S1–S4 widzi tylko planista (wydruk PDF brygad); pasażer/dyspozytor — nie.
  const role = useRolePreferences((s) => s.role);
  const showSeasonal = role === "planner";
  const filtered = items.filter(
    (i) =>
      (showSeasonal || !/^S[1-4]$/i.test(i.line)) &&
      (!filter || i.duty.toLowerCase().includes(filter.toLowerCase()) || i.line.includes(filter)) &&
      (!operatorFilter || i.operator === operatorFilter),
  );

  /** Firmy obecne w dzisiejszym katalogu — w kolejności: ŚKA, MZUK, Inny. */
  const opRank = (o: string) => (o === "ska" ? 0 : o === "mzuk" ? 1 : 2);
  const operators = [...new Set(items.map((i) => i.operator))].sort(
    (a, b) => opRank(a) - opRank(b),
  );

  const openCourse = (t: BrigadeTripView) => {
    if (!onPreviewCourse || !detail) return;
    onPreviewCourse({
      tripId: t.tripId,
      canPreviewCourse: true,
      serviceDateId: dateId,
      kursowkaId: detail.item.duty,
      kursowka: detail.item.duty,
      brigadeSource: "gtfs-block",
      routeShort: t.line,
      routeColor: routeColorFor(t.line),
      routeTextColor: "#ffffff",
      routeLong: "",
      headsign: t.headsign,
      finalStop: t.headsign,
      direction: 0,
      minutes: 0,
      atMs: t.startMs,
      clock: formatClock(t.startMs),
      dateLabel: dateId,
      isRealtime: false,
      delaySeconds: 0,
      vehicleId: null,
      operatorName: null,
      operatorKey: null,
    });
  };

  const operatorLabel = (op: BrigadeItem["operator"]) =>
    op === "mzuk" ? "MZUK" : op === "ska" ? "ŚKA" : "Inny";

  /** Skąd brygada zaczyna i gdzie kończy: pierwszy przystanek pierwszego
   *  kursu i ostatni przystanek ostatniego kursu (godziny z rosteru). */
  const endpoints = (() => {
    if (!detail || detail.trips.length === 0) return null;
    const store = getGtfsStore();
    if (!store) return null;
    const first = detail.trips[0];
    const last = detail.trips[detail.trips.length - 1];
    const firstStops = getTripStops(store, first.tripId, dateId);
    const lastStops = getTripStops(store, last.tripId, dateId);
    return {
      startClock: formatClock(first.startMs),
      startName: firstStops?.[0]?.name || first.headsign || "—",
      endClock: formatClock(last.endMs),
      endName: lastStops?.[lastStops.length - 1]?.name || last.headsign || "—",
    };
  })();

  return (
    <div className="flex flex-col gap-3 p-3">
      {/* Dzień rozkładowy — w każdy dzień kursówki są inne. */}
      <div className="flex flex-col gap-1.5 rounded-[10px] border border-white/10 bg-white/5 p-2">
        <div className="flex items-center justify-between gap-1">
          <button
            type="button"
            aria-label="Poprzedni dzień"
            onClick={() => setDateId((d) => shiftDateId(d, -1))}
            className="grid h-7 w-7 place-items-center rounded-md border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
          >
            <ChevronLeft size={14} />
          </button>
          <span className="text-body font-bold" data-testid="kursowki-date">
            {DATE_FMT.format(new Date(`${dateId}T12:00:00`))}
          </span>
          <button
            type="button"
            aria-label="Następny dzień"
            onClick={() => setDateId((d) => shiftDateId(d, 1))}
            className="grid h-7 w-7 place-items-center rounded-md border border-white/15 bg-white/5 text-slate-200 hover:bg-white/10"
          >
            <ChevronRight size={14} />
          </button>
        </div>
        <div className="flex gap-1.5">
          <Button
            variant={dateId === offsetDateId(-1) ? "primary" : "secondary"}
            className="flex-1"
            onClick={() => setDateId(offsetDateId(-1))}
          >
            Wczoraj
          </Button>
          <Button
            variant={dateId === offsetDateId(0) ? "primary" : "secondary"}
            className="flex-1"
            onClick={() => setDateId(offsetDateId(0))}
          >
            Dziś
          </Button>
          <Button
            variant={dateId === offsetDateId(1) ? "primary" : "secondary"}
            className="flex-1"
            onClick={() => setDateId(offsetDateId(1))}
          >
            Jutro
          </Button>
        </div>
        {range && (
          <p className="text-2xs text-slate-500">
            Rozkład obowiązuje {range.min} – {range.max}
          </p>
        )}
      </div>

      <input
        type="search"
        value={filter}
        onChange={(e) => setFilter(e.target.value)}
        placeholder="Filtruj po brygadzie lub linii (np. 15/02, 15)"
        aria-label="Filtr kursówek"
        className="ctl-h-9 rounded-[10px] border border-white/15 bg-white/5 px-3 text-body"
      />
      <label className="flex items-center gap-2">
        <span className="text-tiny uppercase text-slate-400">Firma</span>
        <select
          value={operatorFilter}
          onChange={(e) => setOperatorFilter(e.target.value)}
          aria-label="Filtr firm"
          className="ctl-h-9 min-w-0 flex-1 rounded-[10px] border border-white/15 bg-white/5 px-2 text-body"
        >
          <option value="">Wszystkie firmy</option>
          {operators.map((op) => (
            <option key={op} value={op}>
              {operatorLabel(op)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex gap-2">
        <Button onClick={() => downloadText("kursowki.csv", buildBrigadesCsv(filtered))}>
          Eksport CSV
        </Button>
        <Button variant="secondary" onClick={() => void load(dateId)}>
          Odśwież
        </Button>
      </div>
      {loading ? (
        <p className="text-mini text-slate-400">Ładowanie kursówek…</p>
      ) : error ? (
        <ErrorState message={error} onRetry={() => void load(dateId)} />
      ) : filtered.length === 0 ? (
        <EmptyState
          title="Brak kursówek"
          hint={`Rozkład GTFS nie zawiera bloków na dzień ${dateId}.`}
        />
      ) : (
        <ul className="flex flex-col gap-1" data-testid="kursowki-list">
          {filtered.map((i) => (
            <li key={i.duty}>
              <button
                type="button"
                onClick={() => {
                  // Toggle: drugi klik na tę samą brygadę ZWINA rozwinięcie.
                  const closing = selected === i.duty;
                  setSelected(closing ? null : i.duty);
                  if (closing) {
                    setDetail(null);
                  } else {
                    const store = getGtfsStore();
                    if (store) setDetail(getDutyDetail(store, dateId, i.duty));
                  }
                }}
                className="flex w-full items-center justify-between rounded-[8px] border border-white/10 bg-white/5 px-2 py-2 text-left hover:bg-white/10"
              >
                <span>
                  <span className="font-bold">{i.duty}</span>{" "}
                  <span className="text-mini text-slate-400">
                    linia {i.line} · {operatorLabel(i.operator)}
                  </span>
                </span>
                <span className="text-mini text-slate-400">
                  {i.trips} kursów · {i.km} km
                </span>
              </button>
              {selected === i.duty && detail && (
                <div className="rounded-[10px] border border-emerald-500/30 bg-emerald-500/5 p-3">
                  <p className="text-body font-semibold">
                    Brygada {detail.item.duty} · {operatorLabel(detail.item.operator)}
                  </p>
                  <p className="text-mini text-slate-400">
                    {DATE_FMT.format(new Date(`${dateId}T12:00:00`))} ·{" "}
                    {formatClock(detail.item.firstMs)} – {formatClock(detail.item.lastMs)} ·{" "}
                    {detail.item.km} km · {detail.item.trips} kursów
                  </p>
                  {endpoints && (
                    <p className="mt-1 text-mini leading-snug text-slate-300">
                      <span className="font-bold text-emerald-400">Zaczyna:</span>{" "}
                      {endpoints.startClock} · {endpoints.startName}
                      <br />
                      <span className="font-bold text-emerald-400">Kończy:</span>{" "}
                      {endpoints.endClock} · {endpoints.endName}
                    </p>
                  )}
                  <ul className="mt-2 flex flex-col gap-1">
                    {detail.trips.map((t, tripIdx) => {
                      // Każdy kurs w stylu „podróż”: godziny po bokach,
                      // pionowa oś czasu, badge linii, kierunek, czas i dystans.
                      const store = getGtfsStore();
                      const sts = store ? store.stopTimes.get(t.tripId) : undefined;
                      const firstStop = sts?.length
                        ? store?.stops.get(sts[0].stopId)?.stopName || sts[0].stopId
                        : "";
                      const lastStop = sts?.length
                        ? store?.stops.get(sts[sts.length - 1].stopId)?.stopName ||
                          sts[sts.length - 1].stopId
                        : "";
                      const lineColor = routeColorFor(t.line);
                      const durationMin = Math.max(1, Math.round((t.endMs - t.startMs) / 60000));
                      const distance = store ? tripDistanceMeters(store, t.tripId) : 0;
                      const nextTrip = detail.trips[tripIdx + 1];
                      const gapMin = nextTrip
                        ? Math.round((nextTrip.startMs - t.endMs) / 60000)
                        : 0;
                      const open = onPreviewCourse ? () => openCourse(t) : undefined;
                      return (
                        <li key={t.tripId}>
                          <button
                            type="button"
                            onClick={open}
                            disabled={!open}
                            title={open ? "Zobacz, jak jedzie ten kurs" : undefined}
                            aria-label={`Kurs ${t.line}: ${formatClock(t.startMs)} ${firstStop} → ${formatClock(t.endMs)} ${lastStop}`}
                            className="w-full rounded-[10px] border border-white/10 bg-white/5 p-2 text-left hover:bg-white/10 disabled:cursor-default"
                          >
                            <span className="flex gap-2">
                              {/* Godziny startu i końca */}
                              <span className="flex w-11 shrink-0 flex-col items-end justify-between py-0.5 text-right">
                                <span className="text-mini font-bold leading-none">
                                  {formatClock(t.startMs)}
                                </span>
                                <span className="text-mini font-bold leading-none">
                                  {formatClock(t.endMs)}
                                </span>
                              </span>
                              {/* Oś czasu: kropka startu, linia, kropka końca */}
                              <span className="flex w-2.5 shrink-0 flex-col items-center">
                                <span
                                  className="mt-1 h-2.5 w-2.5 shrink-0 rounded-full"
                                  style={{ background: lineColor }}
                                />
                                <span
                                  className="w-0.5 flex-1"
                                  style={{ background: lineColor, opacity: 0.75 }}
                                />
                                <span
                                  className="mb-1 h-2.5 w-2.5 shrink-0 rounded-full border-2 bg-[#0b1220]"
                                  style={{ borderColor: lineColor }}
                                />
                              </span>
                              {/* Treść kursu */}
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5">
                                  <BusFront size={13} style={{ color: lineColor }} />
                                  <span
                                    className="rounded px-1.5 py-0.5 text-2xs font-extrabold text-white"
                                    style={{ background: lineColor }}
                                  >
                                    {t.line}
                                  </span>
                                  {/* Przystanek początkowy → końcowy (nie kierunek z
                                      headsign — ten brzmiał jak miejsce startu). */}
                                  <span
                                    className="truncate text-mini font-bold"
                                    title={`${firstStop} → ${lastStop}`}
                                  >
                                    {firstStop || "—"} → {lastStop || "—"}
                                  </span>
                                </span>
                                <span className="mt-0.5 flex items-center gap-1 text-2xs text-slate-400">
                                  <Clock size={10} />
                                  {durationMin} min · {formatDistance(distance)}
                                </span>
                                <span className="mt-1 block text-mini font-bold">
                                  {lastStop || "—"}
                                </span>
                                <span className="block text-2xs text-slate-500">
                                  Stuknij, aby zobaczyć przebieg kursu
                                </span>
                              </span>
                            </span>
                          </button>
                          {gapMin >= 1 && nextTrip && (
                            <p className="ml-14 mt-0.5 text-2xs text-slate-500">
                              {gapMin} min przerwy przed kolejnym kursem
                            </p>
                          )}
                        </li>
                      );
                    })}
                  </ul>
                  <div className="mt-2 flex flex-wrap gap-2">
                    {onShowBrigadeOverlay && (
                      <Button
                        variant="secondary"
                        disabled={detail.trips.length === 0}
                        onClick={() => {
                          const store = getGtfsStore();
                          if (!store) return;
                          const overlay = getBrigadeShapeOverlay(
                            store,
                            `Brygada ${detail.item.duty} · linia ${detail.item.line}`,
                            routeColorFor(detail.item.line),
                            detail.trips.map((t) => t.tripId),
                          );
                          if (overlay) onShowBrigadeOverlay(overlay);
                          else setOverlayNotice("Brak geometrii shapes.txt dla tej brygady.");
                        }}
                      >
                        <MapIcon size={14} className="mr-1 inline" />
                        {activeBrigadeOverlayTitle ===
                        `Brygada ${detail.item.duty} · linia ${detail.item.line}`
                          ? "Zdejmij z mapy"
                          : "Na mapie"}
                      </Button>
                    )}
                    <Pill>Źródło: GTFS block_id</Pill>
                    <Button
                      variant="secondary"
                      onClick={() =>
                        downloadText(
                          `brygada-${detail.item.duty.replace("/", "-")}.csv`,
                          buildBrigadesCsv([detail.item]),
                        )
                      }
                    >
                      CSV brygady
                    </Button>
                    <Button
                      variant="secondary"
                      onClick={() => {
                        void (async () => {
                          // Mapka: warianty tras brygady — częstość = krycie śladu
                          // (częściej powtarzany wariant = ciemniejszy).
                          let coverImage: HTMLCanvasElement | undefined;
                          let coverCaption: string | undefined;
                          const store = getGtfsStore();
                          if (store) {
                            try {
                              const variants = getBrigadeShapeVariants(
                                store,
                                detail.trips.map((t) => t.tripId),
                              );
                              const stopMap = new Map<
                                string,
                                { name: string; lat: number; lon: number }
                              >();
                              for (const t of detail.trips) {
                                for (const st of store.stopTimes.get(t.tripId) ?? []) {
                                  if (stopMap.has(st.stopId)) continue;
                                  const rec = store.stops.get(st.stopId);
                                  if (rec)
                                    stopMap.set(st.stopId, {
                                      name: rec.stopName,
                                      lat: rec.stopLat,
                                      lon: rec.stopLon,
                                    });
                                }
                              }
                              if (variants.length) {
                                coverImage = await renderBrigadeMapCanvas({
                                  variants,
                                  stops: [...stopMap.values()],
                                  color: routeColorFor(detail.item.line),
                                });
                                coverCaption = `Warianty tras brygady ${detail.item.duty} — ciemniejszy ślad = wariant powtarzany przez więcej kursów (dzień ${dateId}).`;
                              }
                            } catch {
                              coverImage = undefined; // bez mapki PDF ma powstać
                            }
                          }
                          await exportPdf({
                            filename: `brygada-${detail.item.duty.replace("/", "-")}.pdf`,
                            heading: `Brygada ${detail.item.duty} — linia ${detail.item.line}`,
                            meta: [
                              `Przewoźnik: ${operatorLabel(detail.item.operator)}`,
                              `Zakres: ${formatClock(detail.item.firstMs)} – ${formatClock(detail.item.lastMs)} · ${detail.item.trips} kursów · ${detail.item.km} km`,
                              `Dzień rozkładowy: ${dateId}`,
                            ],
                            sections: [
                              {
                                title: "Kursy",
                                rows: detail.trips.map(
                                  (t) =>
                                    `${formatClock(t.startMs)} – ${formatClock(t.endMs)} · ${t.line} → ${t.headsign || "—"}`,
                                ),
                              },
                            ],
                            note: "Wygenerowano z własnego rostera MapPlaner (GTFS block_id). Hipotezy GPS nie są tu prezentowane jako potwierdzone.",
                            coverImage,
                            coverCaption,
                          });
                        })();
                      }}
                    >
                      PDF brygady
                    </Button>
                  </div>
                  {overlayNotice && (
                    <p
                      role="alert"
                      className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-2 py-1 text-mini text-amber-400"
                    >
                      {overlayNotice}
                    </p>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
