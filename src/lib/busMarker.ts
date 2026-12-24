import { busDelayCaption, busDisplayDelay, busScheduledDeparture } from "./busDisplayDelay";
import { fullDutyCode } from "./core/dutyCode";
import { escapeHtml, formatDutyCode } from "./core/text";
import {
  DELAY_STYLES,
  DEPARTURE_STYLE,
  WAITING_STYLE,
  delayTone,
  formatDelay,
  formatSpeed,
  formatVehicleNumber,
} from "./delay";
import type { LiveBusVehicle } from "./types";

/** Optional details on the marker; line and observed delay are always shown. */
export interface BusLabelOptions {
  kursowka: boolean;
  vehicleNumber: boolean;
  speed?: boolean;
  /**
   * Kierunek z rozkładu (ostatni przystanek kursu). Ma pierwszeństwo nad
   * tablicą kierunkową GPS, która bywa nieaktualna — np. linia 11 pokazywała
   * „Nowy Julianów”, choć kurs kończy na pętli Strzegomska – Kozice.
   */
  destination?: string | null;
  /**
   * Czy pokazywać rząd kierunku pod etykietą. Domyślnie (gdy niepodane)
   * pokazywany, gdy znany — MapView zawsze przekazuje tu ustawienie
   * widoczności użytkownika (`busDirection`, domyślnie wyłączone).
   */
  showDirection?: boolean;
  /** Autobus zapisany w ulubionych — marker dostaje serduszko. */
  favorite?: boolean;
}

/** Zwraca oczyszczony numer linii albo pusty ciąg, gdy autobus nie ma wybranej linii. */
export function normalizeBusLine(routeName: string | null | undefined): string {
  const cleaned = String(routeName ?? "").trim();
  if (!cleaned || cleaned === "?" || cleaned === "-" || cleaned === "—") return "";
  if (/^(brak|null|none|undefined)$/i.test(cleaned)) return "";
  return cleaned;
}

/**
 * Render only full duty codes; never manufacture one from a GPS suffix.
 *
 * Linia i brygada to osobne pola rozdzielone „|” — także gdy brygada należy
 * do tej samej linii. Wcześniej taki przypadek był sklejany w jedno „15/01”
 * (linia + końcówka po ukośniku), co czytało się jako jeden kod bez rozdzielenia.
 */
function buildMarkerLabelHtml(
  bus: Pick<LiveBusVehicle, "kursowka" | "routeName" | "vehicleId">,
  options: BusLabelOptions,
): { labelHtml: string; hasExtra: boolean } {
  const line = normalizeBusLine(bus.routeName);
  const vehicle = formatVehicleNumber(bus.vehicleId);
  const rawDuty = options.kursowka ? bus.kursowka.trim() : "";
  const canonicalDuty = rawDuty ? (fullDutyCode(formatDutyCode(rawDuty, "/")) ?? "") : "";

  const parts: string[] = [];
  let hasExtra = false;

  parts.push(`<span class="live-bus-line">${escapeHtml(line || "—")}</span>`);
  if (canonicalDuty) {
    parts.push(
      `<span class="live-bus-extra"><span class="live-bus-sep">|</span>${escapeHtml(canonicalDuty)}</span>`,
    );
    hasExtra = true;
  }

  if (options.vehicleNumber && vehicle) {
    parts.push(
      `<span class="live-bus-veh-group"><span class="live-bus-sep">|</span><span class="live-bus-veh">${escapeHtml(vehicle)}</span></span>`,
    );
    hasExtra = true;
  }

  return { labelHtml: parts.join(""), hasExtra };
}

/**
 * HTML of the Leaflet divIcon and the hover tooltip for one live bus.
 *
 * Etykieta jest adaptacyjna: wyłączona funkcja nie zostawia pustego miejsca.
 * 1) Opóźnienie stoi w głównym rzędzie za linią („Linia | Opóźnienie”, z
 *    brygadą i numerem wozu pomiędzy, gdy włączone) — nie zajmuje własnego
 *    rzędu. Własny drugi rząd („Prędkość | Opóźnienie”) dostaje tylko, gdy
 *    włączona jest prędkość. 3) Kierunek jest małym osobnym rzędem tylko,
 *    gdy włączony w widoczności i znany.
 * Pola brygady, numeru wozu, prędkości i kierunku respektują ustawienia
 * widoczności (`options`); linia i opóźnienie są zawsze.
 * `labelRows` mówi MapView, jak wysoką ikonę ustawić (1, 2 albo 3 rzędy).
 */
export function buildBusMarker(
  bus: LiveBusVehicle,
  options: BusLabelOptions,
  selected: boolean,
): { html: string; tooltip: string; templateKey: string; labelRows: number } {
  const hasBearing = typeof bus.bearing === "number" && Number.isFinite(bus.bearing);
  const display = busDisplayDelay(bus);
  const departure = busScheduledDeparture(bus);
  // Wóz, który stoi na pętli przed odjazdem, nie jest „punktualny” ani
  // „bez danych” — czeka na odjazd, a plan znamy z rozkładu.
  const waiting = display?.source === "schedule-arrival" && display.schedule?.awaitingDeparture;
  const style = departure
    ? DEPARTURE_STYLE
    : waiting
      ? WAITING_STYLE
      : display
        ? DELAY_STYLES[delayTone(display.seconds)]
        : { bg: "#64748b", fg: "#ffffff" };
  // Kierunek z rozkładu jest pewniejszy niż tablica kierunkowa GPS.
  // Znany kierunek trafia zawsze do dymka; na pigułce pokazuje się tylko,
  // gdy użytkownik włączył go w widoczności (domyślnie wyłączony).
  const knownDirection = options.destination || bus.headsign || "";
  const directionLabel = options.showDirection === false ? "" : knownDirection;
  const { labelHtml, hasExtra } = buildMarkerLabelHtml(bus, options);
  const compact = !hasExtra && !options.speed;
  const speedText = formatSpeed(bus.speedKmh);
  const waitMinutes = waiting
    ? Math.max(
        1,
        Math.ceil(((display!.schedule?.scheduledMs ?? bus.timestamp) - bus.timestamp) / 60_000),
      )
    : 0;
  const delayText =
    departure ??
    (waiting ? `plan ${waitMinutes} min` : !display ? "—" : formatDelay(display.seconds));
  // Opóźnienie jest zawsze widoczne, ale nie zajmuje własnego rzędu, gdy
  // prędkość jest wyłączona: wtedy stoi w głównym rzędzie tuż za separatorem
  // („Linia | Opóźnienie”, z brygadą/numerem wozu pomiędzy, gdy włączone).
  // Własny rząd statusu („Prędkość | Opóźnienie”) pojawia się tylko przy
  // włączonej prędkości. Separator stoi tylko między polami — nigdy na
  // początku rzędu ani po linii bez pola za nim.
  const delayBadge = `<span class="live-bus-delay" aria-label="${escapeHtml(departure ?? `${display?.source === "legacy-unverified" ? "Niepotwierdzona wartość" : "Opóźnienie"} ${delayText}`)}"><span class="live-bus-sep">|</span>${escapeHtml(delayText)}</span>`;
  const speedBadge = options.speed
    ? `<span class="live-bus-speed">${escapeHtml(speedText)}</span>`
    : "";
  const mainRowHtml = options.speed ? labelHtml : `${labelHtml}${delayBadge}`;
  const statusRow = options.speed
    ? `<span class="live-bus-row live-bus-row--status">${speedBadge}${delayBadge}</span>`
    : "";
  // Kierunek w dolnym rzędzie ma małą czcionkę (CSS), żeby zwykle mieścił się
  // w całości. Dopiero bardzo długie nazwy (>25 znaków) przewijają się
  // w poziomie (marquee) — pętla z dwóch kopii tekstu, pełna nazwa w `title`.
  const directionRow = !directionLabel
    ? ""
    : directionLabel.length > 25
      ? `<span class="live-bus-row live-bus-row--direction live-bus-row--marquee" title="Kierunek: ${escapeHtml(directionLabel)}"><span class="live-bus-marquee-track"><span>${escapeHtml(directionLabel)}</span><span aria-hidden="true">${escapeHtml(directionLabel)}</span></span></span>`
      : `<span class="live-bus-row live-bus-row--direction" title="Kierunek: ${escapeHtml(directionLabel)}"><span class="live-bus-direction-text">${escapeHtml(directionLabel)}</span></span>`;
  // 1 rząd (linia|…|opóźnienie) + rząd prędkości, gdy włączona + rząd
  // kierunku, gdy włączony i znany.
  const labelRows = 1 + (statusRow ? 1 : 0) + (directionRow ? 1 : 0);
  const delayDescription = departure
    ? `Planowy ${departure.toLowerCase()}`
    : !display
      ? "Brak danych o opóźnieniu"
      : busDelayCaption(bus, display);

  const bearing = hasBearing ? ((bus.bearing! % 360) + 360) % 360 : 0;
  const direction = hasBearing
    ? `<span class="live-bus-arrow" style="transform:rotate(${bearing}deg)" aria-hidden="true"></span>`
    : '<span class="live-bus-dot" title="Brak danych o kierunku jazdy" aria-hidden="true"></span>';
  const favoriteBadge = options.favorite
    ? '<span class="live-bus-favorite" data-testid="live-bus-favorite-badge" title="Ulubiony autobus" aria-label="Ulubiony autobus">♥</span>'
    : "";
  const busIcon =
    '<span class="live-bus-icon" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="2" width="16" height="17" rx="4"/><path d="M4 11h16M8 19v2m8-2v2M8 15h.01M16 15h.01"/></svg></span>';
  const html = [
    `<div class="live-bus-wrap${selected ? " live-bus-wrap--selected" : ""}${options.favorite ? " live-bus-wrap--favorite" : ""}" data-vehicle-id="${escapeHtml(bus.vehicleId)}" style="--delay-bg:${style.bg};--delay-fg:${style.fg};--route-color:${escapeHtml(bus.routeColor || "#0d4f3b")}">`,
    `<div class="live-bus${compact ? " live-bus--compact" : ""}${selected ? " live-bus--selected" : ""}">`,
    `<span class="live-bus-symbol">${busIcon}${direction}</span>${favoriteBadge}<span class="live-bus-label"><span class="live-bus-row live-bus-row--main">${mainRowHtml}</span>${statusRow}${directionRow}</span></div></div>`,
  ].join("");

  const line = normalizeBusLine(bus.routeName);
  const canonicalDuty = bus.kursowka.trim()
    ? (fullDutyCode(formatDutyCode(bus.kursowka.trim(), "/")) ?? "")
    : "";
  const vehicleNumber = formatVehicleNumber(bus.vehicleId);
  const tooltipRows = [
    { key: "Linia", value: line || "brak wybranej linii" },
    ...(options.kursowka && canonicalDuty && canonicalDuty.toUpperCase() !== line.toUpperCase()
      ? [{ key: "Brygada / kursówka", value: canonicalDuty }]
      : []),
    ...(options.vehicleNumber && vehicleNumber
      ? [{ key: "Numer taborowy wozu", value: vehicleNumber }]
      : []),
    ...(knownDirection ? [{ key: "Kierunek", value: knownDirection }] : []),
    { key: "Prędkość | punktualność", value: `${speedText} | ${delayDescription}` },
  ];
  const tooltip = [
    `<div class="bus-tooltip-title">Oznaczenie autobusu</div>`,
    ...tooltipRows.map(
      (row) =>
        `<div class="bus-tooltip-row"><span class="bus-tooltip-key">${escapeHtml(row.key)}</span><span class="bus-tooltip-value">${escapeHtml(row.value)}</span></div>`,
    ),
  ].join("");

  // Ruch strzałki jest osobny, ale widoczne wartości w etykiecie muszą odświeżać ikonę.
  // Kierunek też jest jej częścią, gdy pokazywany (osobny rząd), więc jego
  // zmiana — albo pojawienie się/zniknięcie — musi odświeżyć marker i jego
  // wysokość; ukryty kierunek jest w kluczu pusty i sam nie odświeża ikony
  // (dymek MapView aktualizuje osobno).
  const templateKey = `${selected ? 1 : 0}|${options.favorite ? 1 : 0}|${style.bg}|${style.fg}|${bus.routeColor || "#0d4f3b"}|${hasBearing ? 1 : 0}|${labelHtml}|${delayText}|${options.speed ? speedText : ""}|${directionLabel}`;

  return { html, tooltip, templateKey, labelRows };
}
