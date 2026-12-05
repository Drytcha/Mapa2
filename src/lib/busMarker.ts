import { fullDutyCode } from "./core/dutyCode";
import { escapeHtml, formatDutyCode, isSameDutyLine, parseDutyPair } from "./core/text";
import {
  DELAY_STYLES,
  delayTone,
  describeDelay,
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

/** Render only full duty codes; never manufacture one from a GPS suffix. */
function buildMarkerLabelHtml(
  bus: Pick<LiveBusVehicle, "kursowka" | "routeName" | "vehicleId">,
  options: BusLabelOptions,
): { labelHtml: string; hasExtra: boolean } {
  const line = normalizeBusLine(bus.routeName);
  const vehicle = formatVehicleNumber(bus.vehicleId);
  const rawDuty = options.kursowka ? bus.kursowka.trim() : "";
  const canonicalDuty = rawDuty ? (fullDutyCode(formatDutyCode(rawDuty, "/")) ?? "") : "";
  const parsedDuty = canonicalDuty ? parseDutyPair(canonicalDuty) : null;

  // Brak linii nie wymusza wyświetlania wyłączonego numeru pojazdu.
  if (!line) {
    const soloLabel = options.vehicleNumber && vehicle ? vehicle : "—";
    const parts = [`<span class="live-bus-veh live-bus-veh--solo">${escapeHtml(soloLabel)}</span>`];
    let hasExtra = false;
    if (canonicalDuty) {
      parts.push(
        `<span class="live-bus-extra"><span class="live-bus-sep">|</span>${escapeHtml(canonicalDuty)}</span>`,
      );
      hasExtra = true;
    }
    return { labelHtml: parts.join(""), hasExtra };
  }

  const parts: string[] = [];
  let hasExtra = false;

  if (canonicalDuty && isSameDutyLine(line, canonicalDuty)) {
    if (parsedDuty) {
      parts.push(
        `<span class="live-bus-primary"><span class="live-bus-line">${escapeHtml(parsedDuty.line)}</span><span class="live-bus-extra">/${escapeHtml(parsedDuty.suffix)}</span></span>`,
      );
      hasExtra = true;
    } else {
      parts.push(`<span class="live-bus-line">${escapeHtml(line)}</span>`);
    }
  } else {
    parts.push(`<span class="live-bus-line">${escapeHtml(line)}</span>`);
    if (canonicalDuty) {
      parts.push(
        `<span class="live-bus-extra"><span class="live-bus-sep">|</span>${escapeHtml(canonicalDuty)}</span>`,
      );
      hasExtra = true;
    }
  }

  if (options.vehicleNumber && vehicle) {
    parts.push(
      `<span class="live-bus-veh-group"><span class="live-bus-sep">|</span><span class="live-bus-veh">${escapeHtml(vehicle)}</span></span>`,
    );
    hasExtra = true;
  }

  return { labelHtml: parts.join(""), hasExtra };
}

/** HTML of the Leaflet divIcon and the hover tooltip for one live bus. */
export function buildBusMarker(
  bus: LiveBusVehicle,
  options: BusLabelOptions,
  selected: boolean,
): { html: string; tooltip: string; templateKey: string } {
  const hasBearing = typeof bus.bearing === "number" && Number.isFinite(bus.bearing);
  // Brak danych o kierunku jazdy (bearing) → neutralny szary zamiast zielonego/czerwonego.
  const style =
    hasBearing && bus.delayKnown !== false
      ? DELAY_STYLES[delayTone(bus.delaySeconds)]
      : { bg: "#64748b", fg: "#ffffff" };
  // Kierunek z rozkładu jest pewniejszy niż tablica kierunkowa GPS.
  const directionLabel = options.destination || bus.headsign || "";
  const { labelHtml, hasExtra } = buildMarkerLabelHtml(bus, options);
  const compact = !hasExtra && !options.speed;
  const speedText = formatSpeed(bus.speedKmh);
  const delayText =
    bus.delayKnown === false || !Number.isFinite(bus.delaySeconds)
      ? "—"
      : formatDelay(bus.delaySeconds);
  const delayBadge = `<span class="live-bus-delay" aria-label="Opóźnienie ${escapeHtml(delayText)}"><span class="live-bus-sep">|</span>${escapeHtml(delayText)}</span>`;
  const speedBadge = options.speed
    ? `<span class="live-bus-speed"><span class="live-bus-sep">|</span>${escapeHtml(speedText)}</span>`
    : "";
  const delayDescription =
    bus.delayKnown === false ? "Brak danych o opóźnieniu" : describeDelay(bus.delaySeconds);

  const bearing = hasBearing ? ((bus.bearing! % 360) + 360) % 360 : 0;
  const direction = hasBearing
    ? `<span class="live-bus-arrow" style="transform:rotate(${bearing}deg)" aria-hidden="true"></span>`
    : '<span class="live-bus-dot" title="Brak danych o kierunku jazdy" aria-hidden="true"></span>';
  const favoriteBadge = options.favorite
    ? '<span class="live-bus-favorite" data-testid="live-bus-favorite-badge" title="Ulubiony autobus" aria-label="Ulubiony autobus">♥</span>'
    : "";
  const html = [
    `<div class="live-bus-wrap${selected ? " live-bus-wrap--selected" : ""}${options.favorite ? " live-bus-wrap--favorite" : ""}" data-vehicle-id="${escapeHtml(bus.vehicleId)}" style="--delay-bg:${style.bg};--delay-fg:${style.fg};--route-color:${escapeHtml(bus.routeColor || "#0d4f3b")}">`,
    `<div class="live-bus${compact ? " live-bus--compact" : ""}${selected ? " live-bus--selected" : ""}">`,
    `${direction}${favoriteBadge}<span class="live-bus-label">${labelHtml}${delayBadge}${speedBadge}</span></div></div>`,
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
    ...(directionLabel ? [{ key: "Kierunek", value: directionLabel }] : []),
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
  const templateKey = `${selected ? 1 : 0}|${options.favorite ? 1 : 0}|${style.bg}|${style.fg}|${bus.routeColor || "#0d4f3b"}|${hasBearing ? 1 : 0}|${labelHtml}|${delayText}|${options.speed ? speedText : ""}`;

  return { html, tooltip, templateKey };
}
