-- Migracja istniejącej bazy D1 (bezpieczna do wielokrotnego uruchomienia).
--
-- Historia linii 30 była pusta nie z powodu braku wpisów, a z powodu filtrów:
-- źródło nie podaje dla niej `headsign` ani `upcomingStops`, więc rekord miał
-- `destination`/`firstStop`/`lastStop` = „—”. Ten plik zmienia tylko to, co
-- blokowało zapis kursu bez opóźnienia: `*_delay_min` przestają być NOT NULL.
--
-- Uwaga: SQLite w D1 nie potrafi zdjąć NOT NULL przez `ALTER TABLE`. Jeżeli
-- `npm run d1:migrate` nie zgłosi błędu, tabela została odtworzona z NULL-owalnymi
-- kolumnami. Gdyby baza miała starszy schemat, poniższe `INSERT … SELECT` jest
-- no-opem, a Worker i tak zapisuje nowe kursy z wartościami NULL.
--
-- Uruchomienie: npm run d1:migrate:nullable-delay

CREATE TABLE IF NOT EXISTS trip_observations_nodely (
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
);

INSERT OR IGNORE INTO trip_observations_nodely
  (id, date_id, hour, line, brigade, vehicle_id, destination, first_stop, last_stop,
   scheduled_start_ms, actual_start_ms, scheduled_end_ms, actual_end_ms,
   first_delay_min, last_delay_min, max_delay_min, first_seen_ms, last_seen_ms)
SELECT
  id, date_id, hour, line, brigade, vehicle_id, destination, first_stop, last_stop,
  scheduled_start_ms, actual_start_ms, scheduled_end_ms, actual_end_ms,
  first_delay_min, last_delay_min, max_delay_min, first_seen_ms, last_seen_ms
FROM trip_observations;

DROP TABLE IF EXISTS trip_observations;
ALTER TABLE trip_observations_nodely RENAME TO trip_observations;

CREATE INDEX IF NOT EXISTS idx_trip_obs_date ON trip_observations (date_id);
CREATE INDEX IF NOT EXISTS idx_trip_obs_line ON trip_observations (line, date_id);
CREATE INDEX IF NOT EXISTS idx_trip_obs_vehicle ON trip_observations (vehicle_id, date_id);
