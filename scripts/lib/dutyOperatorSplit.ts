/**
 * Podział kursówek na firmy (ŚKA / MZUK) — ta sama reguła, co na samym początku.
 *
 * Roster przewoźników powstał w erze Next.js w proxy
 * `src/app/api/transit/gtfs/route.ts?kind=operators`: pobierało ono **dwie
 * paczki po jednym przewoźniku** z gtfs.walbrzych.eu („1 - SKA”, „2 - MZUK”)
 * i czytało z każdej `trips.txt`. Klucz to `service_id|block_id` (typ dnia +
 * kursówka), wartość — firma, w której paczce ten kurs się znajduje:
 *
 * ```
 * for (service_id, block_id) in SKA.trips:  mapa[service|kursówka] = "ska"
 * for (service_id, block_id) in MZUK.trips: mapa[service|kursówka] = "mzuk"   // nadpisuje
 * ```
 *
 * Przewoźnik jest więc per **typ dnia** (RS = robocze, SO = soboty, NS =
 * niedziele i święta, NH = niedziele w okresie świątecznym), bo tyle, ile
 * `service_id`, jest w paczkach. Kursówka może mieć różne firmy w różne dni
 * (15/02: MZUK w robocze, ŚKA w soboty/niedziele) — to normalne.
 * Kolejność ma znaczenie: wiersze MZUK nadpisują ŚKA, gdy kursówka jest w obu
 * paczkach (tak było w pierwotnym proxy; nie zmieniamy, żeby nowy roster był
 * porównywalny ze starym).
 *
 * Statyczna witryna nie ma proxy, więc ta sama reguła działa jako skrypt
 * (`scripts/build-duty-operators.ts`) uruchamiany na runnerze GitHub Actions
 * (`.github/workflows/duty-operators.yml`) albo lokalnie. Wynik trafia do
 * `live-duty-operators.json` i do `live-duty-snapshot.json` (`dutyOperators`
 * + operator we wzorcach dni). Na końcu nakładane są jawne korekty z
 * `src/data/duty-operator-overrides.json` (np. zgłoszenie dyspozytora, gdy
 * paczka przewoźnika mówi co innego) — z zapisem provenance w
 * `manualCorrections`.
 */
import { strFromU8, unzipSync } from "fflate";
import { formatDutyCode } from "../../src/lib/core/text";

export type DutyOperator = "ska" | "mzuk";

/** Paczki „po jednej firmie” — te same adresy, które czytało pierwotne proxy. */
export const OPERATOR_PACKAGE_URLS = {
  ska: "https://gtfs.walbrzych.eu/GTFS/ST/1%20-%20SKA/GTFS%20(full).zip",
  mzuk: "https://gtfs.walbrzych.eu/GTFS/ST/2%20-%20MZUK/GTFS%20(full).zip",
} as const;

/** Etykieta źródła — ta sama, co w pierwotnym proxy. */
export const OPERATOR_SOURCE_LABEL = "gtfs.walbrzych.eu (1 - SKA & 2 - MZUK)";

/**
 * Strażnicy przed pustą/uszkodzoną paczką (strona błędu zamiast ZIP-a,
 * paczka bez `trips.txt`). Progi są znacznie poniżej realnych rozmiarów
 * (ŚKA ~200 kluczy, MZUK ~150), a łapią wszystko, co nie jest rozkładem.
 */
export const MIN_KEYS_PER_PACKAGE = 30;
export const MIN_DUTY_KEYS = 100;

/** Typy dni w `service_id` (sufiks). `*` = każdy wariant. */
export type DayType = "RS" | "SO" | "NS" | "NH";

export const DAY_TYPE_LABELS: Record<DayType | "*", string> = {
  RS: "RS (dni robocze)",
  SO: "SO (soboty)",
  NS: "NS (niedziele i święta)",
  NH: "NH (niedziele w okresie świątecznym)",
  "*": "wszystkie warianty",
};

/**
 * `(service_id, kursówka)` z każdego wiersza `trips.txt` paczki — dosłownie
 * `parseTripsDutyKeys` z pierwotnego proxy (fflate, CSV z cudzysłowami, BOM,
 * CRLF). Bez `service_id` albo `block_id` wiersz jest pomijany.
 */
export function parseTripsDutyKeys(zipBytes: Uint8Array): Array<[string, string]> {
  const files = unzipSync(zipBytes);
  const tripsU8 = files["trips.txt"];
  if (!tripsU8) return [];
  const text = strFromU8(tripsU8).replace(/^\uFEFF/, "");
  const lines = text.split(/\r?\n/);
  if (lines.length < 2) return [];

  const splitCsv = (line: string): string[] => {
    if (!line.includes('"')) return line.split(",").map((s) => s.trim());
    const cols: string[] = [];
    let cur = "";
    let inQuotes = false;
    for (let i = 0; i < line.length; i += 1) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') {
          cur += '"';
          i += 1;
        } else {
          inQuotes = !inQuotes;
        }
      } else if (ch === "," && !inQuotes) {
        cols.push(cur.trim());
        cur = "";
      } else {
        cur += ch;
      }
    }
    cols.push(cur.trim());
    return cols;
  };

  const headers = splitCsv(lines[0]);
  const iService = headers.indexOf("service_id");
  const iBlock = headers.indexOf("block_id");
  if (iService < 0 || iBlock < 0) return [];

  const out: Array<[string, string]> = [];
  for (let i = 1; i < lines.length; i += 1) {
    const raw = lines[i];
    if (!raw) continue;
    const cols = splitCsv(raw);
    const serviceId = cols[iService];
    const blockRaw = cols[iBlock];
    if (!serviceId || !blockRaw) continue;
    out.push([serviceId, formatDutyCode(blockRaw, "/")]);
  }
  return out;
}

/** Klucz rostru: `service_id|LINIA/NN`, np. `388_RS|15/02`. */
export function dutyKey(serviceId: string, code: string): string {
  return `${serviceId}|${code}`;
}

export function splitDutyKey(key: string): { serviceId: string; code: string } {
  const sep = key.indexOf("|");
  return { serviceId: key.slice(0, sep), code: key.slice(sep + 1) };
}

/**
 * Właściwy podział: najpierw wiersze ŚKA, potem MZUK (nadpisują konflikty).
 * Kolejność kluczy w obiekcie = kolejność pierwszego wystąpienia, czyli taka
 * sama, jak w rosterze wygenerowanym przez pierwotne proxy.
 */
export function splitDutiesByOperator(
  skaZip: Uint8Array,
  mzukZip: Uint8Array,
): Record<string, DutyOperator> {
  const map: Record<string, DutyOperator> = {};
  for (const [serviceId, code] of parseTripsDutyKeys(skaZip)) {
    map[dutyKey(serviceId, code)] = "ska";
  }
  for (const [serviceId, code] of parseTripsDutyKeys(mzukZip)) {
    map[dutyKey(serviceId, code)] = "mzuk";
  }
  return map;
}

/* -------------------------------------------------------------------------- */
/*  Korekty ręczne nakładane po podziale                                      */
/* -------------------------------------------------------------------------- */

export interface DutyOperatorOverride {
  /** Kod kursówki w formacie `LINIA/NN`, np. `15/02`. */
  code: string;
  /** Do których wariantów dni się stosuje; `*` albo brak = każdy. */
  dayTypes?: Array<DayType | "*">;
  operator: DutyOperator;
  /** Od kiedy (ISO) — do provenance. */
  since: string;
  reason: string;
}

export interface DutyOperatorOverridesFile {
  note?: string;
  overrides?: DutyOperatorOverride[];
}

export interface AppliedOverride {
  /** `service_id|LINIA/NN`, np. `387_RS|15/02`. */
  key: string;
  serviceId: string;
  code: string;
  /** Przewoźnik po korekcie. */
  operator: DutyOperator;
  /** Przewoźnik z paczek (przed korektą); `null` = klucza nie było w paczkach. */
  before: DutyOperator | null;
  override: DutyOperatorOverride;
}

function matchesDayType(serviceId: string, dayTypes: Array<DayType | "*"> | undefined): boolean {
  if (!dayTypes || dayTypes.includes("*")) return true;
  const upper = serviceId.toUpperCase();
  return dayTypes.some((dayType) => upper.endsWith(`_${dayType}`));
}

/**
 * Nakłada korekty na mapę z paczek — dla każdego `service_id` obecnego w mapie
 * o pasującym sufiksie typu dnia. Dotyczy więc także nowych wydań paczki
 * (nowe `service_id`), więc korekty nie trzeba powtarzać przy każdym
 * rozkładzie. Istniejące klucze zachowują pozycję, nowe trafiają na koniec.
 *
 * Zwraca też listę zastosowanych korekt (z `before`), nawet gdy paczki
 * już mówią to samo — to provenance w `manualCorrections`.
 */
export function applyDutyOperatorOverrides(
  source: Record<string, DutyOperator>,
  overrides: DutyOperatorOverride[] | undefined,
): { map: Record<string, DutyOperator>; applied: AppliedOverride[] } {
  if (!overrides?.length) return { map: source, applied: [] };
  const map: Record<string, DutyOperator> = { ...source };
  const applied: AppliedOverride[] = [];
  const services = [...new Set(Object.keys(map).map((key) => splitDutyKey(key).serviceId))];
  const normalized = overrides.map((override) => ({
    ...override,
    code: formatDutyCode(override.code, "/"),
  }));
  for (const override of normalized) {
    for (const serviceId of services) {
      if (!matchesDayType(serviceId, override.dayTypes)) continue;
      const key = dutyKey(serviceId, override.code);
      const before = map[key] ?? null;
      map[key] = override.operator;
      applied.push({
        key,
        serviceId,
        code: override.code,
        operator: override.operator,
        before,
        override,
      });
    }
  }
  return { map, applied };
}

/* -------------------------------------------------------------------------- */
/*  Zapis do migawki                                                          */
/* -------------------------------------------------------------------------- */

export interface SnapshotDuty {
  operator?: string;
  [field: string]: unknown;
}

export interface SnapshotPattern {
  id: string;
  duties: Record<string, SnapshotDuty>;
  [field: string]: unknown;
}

export interface DutySnapshotLike {
  dutyOperators?: Record<string, DutyOperator>;
  patterns: SnapshotPattern[];
  manualCorrections?: unknown;
  [field: string]: unknown;
}

/**
 * Wpisuje gotową mapę do migawki: `dutyOperators` = dokładnie ta sama mapa (w
 * tej samej kolejności) + operator we wzorcach dni dla każdego kodu, który
 * mapa zna dla `pattern.id`. Kodów, których nowa mapa nie zna, nie ruszamy
 * (lepiej stara wartość niż brak). `manualCorrections` = zastosowane korekty.
 * Pozostałe pola wzorców (okna, linie) nietknięte.
 */
export function applyOperatorMapToSnapshot(
  snapshot: DutySnapshotLike,
  map: Record<string, DutyOperator>,
  applied: AppliedOverride[] = [],
): DutySnapshotLike {
  const patterns = snapshot.patterns.map((pattern) => {
    const duties: Record<string, SnapshotDuty> = {};
    for (const [dashCode, duty] of Object.entries(pattern.duties)) {
      const operator = map[dutyKey(pattern.id, dashCode.replace("-", "/"))];
      duties[dashCode] = operator ? { ...duty, operator } : duty;
    }
    return { ...pattern, duties };
  });
  const manualCorrections = applied.map((entry) => ({
    duty: entry.code.replace("/", "-"),
    serviceId: entry.serviceId,
    operator: entry.operator,
    before: entry.before,
    dayType: (entry.override.dayTypes ?? ["*"])
      .map((dayType) => DAY_TYPE_LABELS[dayType])
      .join(", "),
    at: entry.override.since,
    reason: entry.override.reason,
  }));
  const next: DutySnapshotLike = { ...snapshot, dutyOperators: { ...map }, patterns };
  if (manualCorrections.length) next.manualCorrections = manualCorrections;
  else delete next.manualCorrections;
  return next;
}

/**
 * Diagnostyka paczki: czy jest `trips.txt`, ile wierszy daje klucze
 * (`trips`) i ile unikalnych `service|kursówka` (`uniqueKeys`).
 */
export function describeOperatorPackage(zipBytes: Uint8Array): {
  hasTrips: boolean;
  trips: number;
  uniqueKeys: number;
} {
  const hasTrips = Boolean(unzipSync(zipBytes)["trips.txt"]);
  if (!hasTrips) return { hasTrips, trips: 0, uniqueKeys: 0 };
  const pairs = parseTripsDutyKeys(zipBytes);
  return {
    hasTrips,
    trips: pairs.length,
    uniqueKeys: new Set(pairs.map(([serviceId, code]) => dutyKey(serviceId, code))).size,
  };
}

/** Różnica między dwoma mapami (kolejność bez znaczenia). */
export interface RosterDiff {
  added: Array<{ key: string; to: DutyOperator }>;
  removed: Array<{ key: string; from: DutyOperator }>;
  changed: Array<{ key: string; from: DutyOperator; to: DutyOperator }>;
}

export function diffRosters(
  previous: Record<string, DutyOperator> | undefined,
  next: Record<string, DutyOperator>,
): RosterDiff {
  const added: RosterDiff["added"] = [];
  const removed: RosterDiff["removed"] = [];
  const changed: RosterDiff["changed"] = [];
  for (const [key, to] of Object.entries(next)) {
    const from = previous?.[key];
    if (from === undefined) added.push({ key, to });
    else if (from !== to) changed.push({ key, from, to });
  }
  for (const [key, from] of Object.entries(previous ?? {})) {
    if (!(key in next)) removed.push({ key, from });
  }
  return { added, removed, changed };
}

export function rosterDiffSize(diff: RosterDiff): number {
  return diff.added.length + diff.removed.length + diff.changed.length;
}
