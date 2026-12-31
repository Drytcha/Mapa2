-- Schemat bazy Cloudflare D1 dla 30-dniowej historii kursów i opóźnień GPS (Wałbrzych)
--
-- Różnica wobec starej wersji: `first_delay_min` / `last_delay_min` / `max_delay_min`
-- są NULL-owalne. Kurs bywa w źródle bez wiarygodnego opóźnienia (linia 30 jedzie
-- z `delay: 0` bez `headsign` i bez rozkładu), a mimo to musi trafić do historii —
-- NULL znaczy „kurs jest, pomiaru nie ma”, więc nie udaje punktualności.
CREATE TABLE IF NOT EXISTS trip_observations (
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

CREATE INDEX IF NOT EXISTS idx_trip_obs_date ON trip_observations (date_id);
CREATE INDEX IF NOT EXISTS idx_trip_obs_line ON trip_observations (line, date_id);
CREATE INDEX IF NOT EXISTS idx_trip_obs_vehicle ON trip_observations (vehicle_id, date_id);

-- Ostatnia wiarygodna próbka pojazdu w każdej godzinie (nie rekord kursu).
CREATE TABLE IF NOT EXISTS hourly_observations (
  date_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  line TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  delay_min INTEGER NOT NULL,
  observed_ms INTEGER NOT NULL,
  PRIMARY KEY (date_id, hour, line, vehicle_id)
);

-- Jedna obserwacja przy wskazaniu następnego przystanku, nie przyjazd.
CREATE TABLE IF NOT EXISTS stop_observations (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  destination TEXT NOT NULL, stop_name TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
  scheduled_ms INTEGER NOT NULL, observed_ms INTEGER NOT NULL, delay_min INTEGER NOT NULL,
  PRIMARY KEY(line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
);
CREATE INDEX IF NOT EXISTS idx_stop_obs_date ON stop_observations (date_id);
CREATE INDEX IF NOT EXISTS idx_stop_obs_line_date ON stop_observations (line, date_id);
CREATE INDEX IF NOT EXISTS idx_stop_obs_vehicle_date ON stop_observations (vehicle_id, date_id);

-- Dodatkowe dane pobrane jednocześnie z pierwszą obserwacją przystanku.
CREATE TABLE IF NOT EXISTS stop_observation_details (
  line TEXT NOT NULL, vehicle_id TEXT NOT NULL, stop_name TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
  scheduled_ms INTEGER NOT NULL, date_id TEXT NOT NULL, trip_id TEXT, brigade TEXT,
  latitude REAL, longitude REAL, delay_ms INTEGER, observed_ms INTEGER NOT NULL,
  PRIMARY KEY(line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
);
CREATE INDEX IF NOT EXISTS idx_stop_detail_date ON stop_observation_details (date_id);

-- Świeże pozycje GPS; powtórzone próbki źródła nie tworzą nowych wierszy.
-- `raw_json` (pełny payload zbiorkom.live) worker zeruje do `{}` po 7 dniach
-- (RAW_JSON_RETENTION_DAYS w worker/index.ts); starsze wiersze zachowują
-- pozycję i opóźnienie z osobnych kolumn. Kolumna zostaje NOT NULL.
CREATE TABLE IF NOT EXISTS vehicle_position_observations (
  vehicle_id TEXT NOT NULL, observed_ms INTEGER NOT NULL, date_id TEXT NOT NULL,
  line TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
  trip_id TEXT, brigade TEXT, delay_ms REAL, raw_json TEXT NOT NULL,
  PRIMARY KEY(vehicle_id, observed_ms)
);
CREATE INDEX IF NOT EXISTS idx_vehicle_position_date ON vehicle_position_observations (date_id);

-- Faktyczny przejazd autobusu przez przystanek (nie prognoza).
-- `next_advanced` / `jumped` / `coarse`: dowód z `upcomingStops[0].sequence`.
-- `dwell`: dwa kolejne fixy w promieniu 25 m, więc znany jest też odjazd.
-- `date_id` stoi na początku klucza, żeby indeks daty nie kosztował zapisów.
CREATE TABLE IF NOT EXISTS stop_visits (
  date_id TEXT NOT NULL,
  hour INTEGER NOT NULL,
  line TEXT NOT NULL,
  vehicle_id TEXT NOT NULL,
  trip_id TEXT NOT NULL,
  stop_sequence INTEGER NOT NULL,
  stop_name TEXT NOT NULL,
  scheduled_ms INTEGER,
  observed_ms INTEGER NOT NULL,
  arrived_ms INTEGER,
  departed_ms INTEGER,
  window_from_ms INTEGER NOT NULL,
  window_to_ms INTEGER NOT NULL,
  dwell_s INTEGER,
  delay_min INTEGER,
  method TEXT NOT NULL,
  PRIMARY KEY (date_id, line, vehicle_id, trip_id, stop_sequence, scheduled_ms)
);
CREATE INDEX IF NOT EXISTS idx_stop_visits_vehicle ON stop_visits (vehicle_id, date_id);

-- Dokąd dojechał wóz: jeden wiersz na pojazd, aktualizowany tylko przy zmianie.
CREATE TABLE IF NOT EXISTS vehicle_progress (
  vehicle_id TEXT PRIMARY KEY,
  date_id TEXT NOT NULL,
  trip_id TEXT,
  next_sequence INTEGER NOT NULL,
  next_stop_name TEXT NOT NULL,
  scheduled_ms INTEGER,
  observed_ms INTEGER NOT NULL,
  lat REAL NOT NULL,
  lon REAL NOT NULL,
  near_since_ms INTEGER
);
-- Plan kursu bez rozkładu (linia 30): liczony raz z geometrii linii i zapisany,
-- żeby numeracja przystanków nie przesuwała się przy każdym ticku zbieracza.
CREATE TABLE IF NOT EXISTS estimated_trip_plans (
  trip_id TEXT PRIMARY KEY,
  plan_json TEXT NOT NULL,
  created_ms INTEGER NOT NULL
);

-- Tabela kont służbowych (Planista / Dyspozytor)
CREATE TABLE IF NOT EXISTS staff_users (
  id TEXT PRIMARY KEY,
  username TEXT UNIQUE NOT NULL,
  email TEXT,
  password_hash TEXT NOT NULL,
  salt TEXT NOT NULL,
  role TEXT NOT NULL,
  display_name TEXT,
  active INTEGER NOT NULL DEFAULT 1,
  created_at_ms INTEGER NOT NULL,
  last_login_ms INTEGER,
  settings_json TEXT
);
CREATE INDEX IF NOT EXISTS idx_staff_users_username ON staff_users (username);
CREATE INDEX IF NOT EXISTS idx_staff_users_email ON staff_users (email);

-- Tabela aktywnych sesji logowania
CREATE TABLE IF NOT EXISTS staff_sessions (
  token TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  role TEXT NOT NULL,
  username TEXT NOT NULL,
  display_name TEXT,
  created_at_ms INTEGER NOT NULL,
  expires_at_ms INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES staff_users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_user ON staff_sessions (user_id);
CREATE INDEX IF NOT EXISTS idx_staff_sessions_expires ON staff_sessions (expires_at_ms);


-- Cross-check numeracji z SIP/myBus (auto-korekty zamienionych nadajników GPS).
-- Logika: worker/mybusCrosscheck.ts + sekcja SIP w worker/index.ts (ensureSipSchema
-- zakłada te tabele przy pierwszym cronie; tu dokumentacja schematu).
CREATE TABLE IF NOT EXISTS sip_probe_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT, probed_ms INTEGER NOT NULL,
  url TEXT NOT NULL, status INTEGER, content_type TEXT, sample TEXT,
  parsed_count INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_sip_probe_time ON sip_probe_log(probed_ms);
CREATE TABLE IF NOT EXISTS vehicle_swap_candidates (
  feed_id TEXT NOT NULL, physical_id TEXT NOT NULL,
  mismatch_count INTEGER NOT NULL DEFAULT 0, agree_count INTEGER NOT NULL DEFAULT 0,
  first_seen_ms INTEGER NOT NULL, last_seen_ms INTEGER NOT NULL,
  promoted INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY(feed_id, physical_id)
);
CREATE INDEX IF NOT EXISTS idx_swap_candidates_physical ON vehicle_swap_candidates(physical_id);
CREATE TABLE IF NOT EXISTS vehicle_id_corrections (
  feed_id TEXT PRIMARY KEY, physical_id TEXT NOT NULL, pair_key TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1, created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_dyn_corr_pair ON vehicle_id_corrections(pair_key, active);
-- Ręczne korekty numerów wpisywane przez planistę wg myBus (feed → prawdziwy
-- numer), współdzielone między użytkownikami: GET/POST/DELETE
-- /api/vehicle-number-overrides; walidacja: worker/vehicleNumberOverrides.ts.
-- Osobna tabela, bo auto-korekty SIP wygasają po 48 h bez niezgodności,
-- a ręczne oznaczenie ma działać do odwołania. Zakłada ją też ensureSipSchema.
CREATE TABLE IF NOT EXISTS vehicle_number_overrides (
  feed_id TEXT PRIMARY KEY, physical_id TEXT NOT NULL,
  created_ms INTEGER NOT NULL, updated_ms INTEGER NOT NULL
);

-- Ręczne oznaczenia „brygada → firma od dnia" (panel brygad), współdzielone
-- między użytkownikami. Wiersz z brigade_code = '*' to reguła domyślna
-- („reszta brygad od dnia" — wszystkie brygady bez własnego oznaczenia),
-- więc mieści się w tym samym schemacie. Logika walidacji: worker/brigadeOverrides.ts;
-- endpointy GET/POST/DELETE /api/brigade-operator-overrides w worker/index.ts
-- (zapis wymaga sesji służbowej planisty/dyspozytora). Frontend dodatkowo
-- trzyma kopię lokalną w localStorage jako fallback offline.
CREATE TABLE IF NOT EXISTS brigade_operator_overrides (
  brigade_code TEXT NOT NULL,
  from_date TEXT NOT NULL,
  day_type TEXT NOT NULL DEFAULT 'all' CHECK (day_type IN ('all', 'RS', 'SO', 'NS')),
  operator TEXT NOT NULL CHECK (operator IN ('ska', 'mzuk')),
  updated_ms INTEGER NOT NULL,
  updated_by TEXT NOT NULL DEFAULT '',
  PRIMARY KEY (brigade_code, from_date, day_type)
);
-- Uwaga: tabela sprzed zakresów dni (PK bez day_type) jest migrowana przy
-- pierwszym użyciu przez ensureBrigadeOverridesSchema w worker/index.ts
-- (przepisanie z day_type='all').
