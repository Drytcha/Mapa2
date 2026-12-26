/**
 * Preload modułu Kursówek: grzeje chunki, seeduje GTFS i liczy brygady
 * dla domyślnego widoku (cała lista, dzisiejszy dzień), żeby otwarcie
 * „Kursówek i brygad" pokazywało gotową listę od pierwszej klatki —
 * bez spinnera „Wczytywanie…" i bez czekania na parsowanie archiwum.
 *
 * Startuje od razu po starcie aplikacji (patrz `main.tsx`), równolegle
 * z renderem mapy — parsowanie GTFS idzie głównie w Workerze. Na łączach
 * z `Save-Data` / 2g (`shouldEagerLoadKursowki`) wracamy do samego
 * podgrzania chunków w idle; intencja użytkownika (hover/focus pozycji
 * w sidebarze) i tak odpala pełny preload.
 *
 * Dane bazowe (linie z `getGtfsLines`) są deduplikowane przez cache
 * w `gtfsStore`, więc wielokrotne wywołania są tanie. Migawka brygad
 * obowiązuje tylko dla dnia, w którym ją policzono — po północy albo
 * po `gtfs:updated` panel sam przelicza (`loadBrigades` na zeseedowanej
 * bazie jest szybki).
 */

import { onRuntimeEvent } from "./core/runtimeHub";
import type { BrigadesResult } from "./engine/brigades";
import type { GtfsLineItem } from "./engine/gtfsStore";

export interface KursowkiPreloadSnapshot {
  routes: GtfsLineItem[];
  feed: { version: string; source: string } | null;
  /** Katalog dla linii `all` i dnia `dateId` (domyślny widok panelu). */
  brigades: { dateId: string; result: BrigadesResult } | null;
}

let snapshot: KursowkiPreloadSnapshot | null = null;
let started: Promise<KursowkiPreloadSnapshot | null> | null = null;

/** Czy wolno grzać Kursówki tuż po starcie, czy oszczędzać pasmo (Save-Data / 2g). */
export function shouldEagerLoadKursowki(): boolean {
  if (typeof navigator === "undefined") return true;
  const connection = (
    navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }
  ).connection;
  if (connection?.saveData) return false;
  return connection?.effectiveType !== "2g" && connection?.effectiveType !== "slow-2g";
}

/** Gotowa migawka po zakończeniu preloadu; `null`, gdy jeszcze nie jest gotowa. */
export function getKursowkiPreloadSnapshot(): KursowkiPreloadSnapshot | null {
  return snapshot;
}

/**
 * Jednorazowy (do następnego `gtfs:updated`) preload całego przepływu:
 * chunki dialogu i podglądu kursu, linie z GTFS oraz katalog brygad
 * dla dzisiejszego dnia. Zwraca migawkę albo `null` przy błędzie —
 * otwarcie modułu ma wtedy własną ścieżkę błędu jak dotychczas.
 */
export function preloadKursowki(): Promise<KursowkiPreloadSnapshot | null> {
  if (started) return started;
  started = (async () => {
    try {
      const [storeModule, brigadesModule] = await Promise.all([
        import("./engine/gtfsStore"),
        import("./engine/brigades"),
        // Graf chunków widoku — ten sam, którego lazy używa `MapPlanerApp`.
        import("../components/KursowkiDialog"),
        import("../components/CoursePreviewCard"),
      ]);
      const data = await storeModule.getGtfsLines();
      const dateId = brigadesModule.getActiveDates()[1]?.id ?? "";
      let brigades: KursowkiPreloadSnapshot["brigades"] = null;
      if (dateId) {
        try {
          const result = await brigadesModule.loadBrigades(data.routes, "all", dateId);
          if (!result.error) brigades = { dateId, result };
        } catch {
          // Same linie wystarczą, żeby dialog otworzył się bez spinnera;
          // panel dociągnie katalog brygad własnym efektem.
          brigades = null;
        }
      }
      snapshot = {
        routes: data.routes,
        feed: data.feed ? { version: data.feed.version, source: data.feed.source } : null,
        brigades,
      };
      return snapshot;
    } catch {
      return null;
    }
  })();
  return started;
}

// Nowy rozkład unieważnia migawkę (linie i brygady liczone ze starej bazy).
// Dialog po `gtfs:updated` ładuje linie sam; tu tylko czyscimy stan, żeby
// kolejny preload policzył świeże dane.
onRuntimeEvent("gtfs:updated", () => {
  snapshot = null;
  started = null;
});
