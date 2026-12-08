/**
 * Migracja `trip_observations` na NULL-owalne opóźnienia — wykonywana **przez
 * Workera**, a nie ręcznie.
 *
 * `CREATE TABLE IF NOT EXISTS` nie zmienia istniejącej tabeli, więc baza
 * założona przed zmianą zachowywała `first_/last_/max_delay_min INTEGER NOT NULL`.
 * Odkąd cron zapisuje też kursy bez pomiaru (linia 30: `delay: 0`, brak
 * `headsign` i `upcomingStops`), każdy taki wiersz kończył się błędem
 * `NOT NULL constraint failed`. Ponieważ cała partia w `db.batch()` to jedna
 * transakcja, razem z nim przepadały pozycje GPS i kursy z poprawnym pomiarem —
 * historia stanęła na kilka godzin i wyglądała jak „brak danych na wszystkich
 * autobusach” (2026-12-08, 08:23–14:44).
 *
 * Dlatego schemat jest sprawdzany przy pierwszym użyciu bazy w izolacie,
 * a migracja jedzie w jednej transakcji: nowa tabela → kopia → podmiana nazwy.
 * Operacja jest idempotentna — po migracji DDL nie zawiera już `NOT NULL`
 * przy kolumnach opóźnień i funkcja nic nie robi.
 */

export const TRIP_OBSERVATIONS_TABLE = "trip_observations";
/** Tabela tymczasowa — nazwa musi być inna, żeby `DROP`/`RENAME` miały sens. */
export const TRIP_OBSERVATIONS_STAGING_TABLE = "trip_observations_nullable";

/** Kolumny, które muszą przyjmować `NULL` (brak pomiaru ≠ zero punktualności). */
export const NULLABLE_DELAY_COLUMNS = [
  "first_delay_min",
  "last_delay_min",
  "max_delay_min",
] as const;

const TRIP_OBSERVATIONS_COLUMNS = [
  "id",
  "date_id",
  "hour",
  "line",
  "brigade",
  "vehicle_id",
  "destination",
  "first_stop",
  "last_stop",
  "scheduled_start_ms",
  "actual_start_ms",
  "scheduled_end_ms",
  "actual_end_ms",
  "first_delay_min",
  "last_delay_min",
  "max_delay_min",
  "first_seen_ms",
  "last_seen_ms",
].join(", ");

/**
 * Czy istniejąca tabela wymaga migracji?
 *
 * Bierzemy DDL z `sqlite_master`, bo to zwykła tabela (działa w D1), a nie
 * `PRAGMA table_info`, którego obsługa w D1 bywa ograniczona. Szukamy definicji
 * każdej kolumny opóźnienia i sprawdzamy, czy ma `NOT NULL`.
 */
export function delayColumnsNeedMigration(ddl: string | null | undefined): boolean {
  if (!ddl) return false;
  return NULLABLE_DELAY_COLUMNS.some((column) => {
    const definition = new RegExp(`\\b${column}\\b\\s+INTEGER([^,]*)`, "i").exec(ddl)?.[1] ?? "";
    return /\bNOT\s+NULL\b/i.test(definition);
  });
}

/**
 * Instrukcje migracji w kolejności wykonania (jedna transakcja `db.batch()`).
 * Świadomie `INSERT OR REPLACE`: jeśli poprzednia próba przerwała się po
 * utworzeniu tabeli tymczasowej, powtórzenie jej nie wywali się na `PRIMARY KEY`.
 */
export function nullableDelayMigrationSql(): string[] {
  return [
    `CREATE TABLE IF NOT EXISTS ${TRIP_OBSERVATIONS_STAGING_TABLE} (
      id TEXT PRIMARY KEY,
      date_id TEXT NOT NULL,
      hour INTEGER NOT NULL,
      line TEXT NOT NULL,
      brigade TEXT NOT NULL,
      vehicle_id TEXT NOT NULL,
      destination TEXT NOT NULL,
      first_stop TEXT NOT NULL,
      last_stop TEXT NOT NULL,
      scheduled_start_ms INTEGER,
      actual_start_ms INTEGER,
      scheduled_end_ms INTEGER,
      actual_end_ms INTEGER,
      first_delay_min INTEGER,
      last_delay_min INTEGER,
      max_delay_min INTEGER,
      first_seen_ms INTEGER NOT NULL,
      last_seen_ms INTEGER NOT NULL
    )`,
    `INSERT OR REPLACE INTO ${TRIP_OBSERVATIONS_STAGING_TABLE} (${TRIP_OBSERVATIONS_COLUMNS})
      SELECT ${TRIP_OBSERVATIONS_COLUMNS} FROM ${TRIP_OBSERVATIONS_TABLE}`,
    `DROP TABLE IF EXISTS ${TRIP_OBSERVATIONS_TABLE}`,
    `ALTER TABLE ${TRIP_OBSERVATIONS_STAGING_TABLE} RENAME TO ${TRIP_OBSERVATIONS_TABLE}`,
  ];
}
