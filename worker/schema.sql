CREATE TABLE IF NOT EXISTS trip_observations (
  id TEXT PRIMARY KEY, date_id TEXT NOT NULL, hour INTEGER NOT NULL,
  line TEXT NOT NULL, brigade TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  destination TEXT NOT NULL, first_stop TEXT NOT NULL, last_stop TEXT NOT NULL,
  scheduled_start_ms INTEGER, actual_start_ms INTEGER,
  scheduled_end_ms INTEGER, actual_end_ms INTEGER,
  first_delay_min INTEGER, last_delay_min INTEGER, max_delay_min INTEGER,
  first_seen_ms INTEGER NOT NULL, last_seen_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_trip_obs_date ON trip_observations(date_id);
CREATE INDEX IF NOT EXISTS idx_trip_obs_line ON trip_observations(line, date_id);
CREATE INDEX IF NOT EXISTS idx_trip_obs_vehicle ON trip_observations(vehicle_id, date_id);

CREATE TABLE IF NOT EXISTS hourly_observations (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL,
  vehicle_id TEXT NOT NULL, delay_min INTEGER NOT NULL, observed_ms INTEGER NOT NULL,
  PRIMARY KEY (date_id, hour, line, vehicle_id)
);

CREATE TABLE IF NOT EXISTS stop_observations (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  destination TEXT NOT NULL, stop_name TEXT NOT NULL, stop_sequence INTEGER NOT NULL,
  scheduled_ms INTEGER NOT NULL, observed_ms INTEGER NOT NULL, delay_min INTEGER NOT NULL,
  PRIMARY KEY (line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
);
CREATE INDEX IF NOT EXISTS idx_stop_obs_date ON stop_observations(date_id);

CREATE TABLE IF NOT EXISTS stop_observation_details (
  line TEXT NOT NULL, vehicle_id TEXT NOT NULL, stop_name TEXT NOT NULL,
  stop_sequence INTEGER NOT NULL, scheduled_ms INTEGER NOT NULL, date_id TEXT NOT NULL,
  trip_id TEXT, brigade TEXT, latitude REAL, longitude REAL,
  delay_ms INTEGER, observed_ms INTEGER NOT NULL,
  PRIMARY KEY (line, vehicle_id, stop_name, stop_sequence, scheduled_ms)
);

CREATE TABLE IF NOT EXISTS vehicle_position_observations (
  vehicle_id TEXT NOT NULL, observed_ms INTEGER NOT NULL, date_id TEXT NOT NULL,
  line TEXT NOT NULL, latitude REAL NOT NULL, longitude REAL NOT NULL,
  trip_id TEXT, brigade TEXT, delay_ms REAL, raw_json TEXT NOT NULL,
  PRIMARY KEY (vehicle_id, observed_ms)
);
CREATE INDEX IF NOT EXISTS idx_vehicle_position_date ON vehicle_position_observations(date_id);

CREATE TABLE IF NOT EXISTS stop_visits (
  date_id TEXT NOT NULL, hour INTEGER NOT NULL, line TEXT NOT NULL, vehicle_id TEXT NOT NULL,
  trip_id TEXT NOT NULL, stop_sequence INTEGER NOT NULL, stop_name TEXT NOT NULL,
  scheduled_ms INTEGER, observed_ms INTEGER NOT NULL,
  arrived_ms INTEGER, departed_ms INTEGER,
  window_from_ms INTEGER NOT NULL, window_to_ms INTEGER NOT NULL,
  dwell_s INTEGER, delay_min INTEGER, method TEXT NOT NULL,
  PRIMARY KEY (date_id, line, vehicle_id, trip_id, stop_sequence, scheduled_ms)
);
CREATE INDEX IF NOT EXISTS idx_stop_visits_vehicle ON stop_visits(vehicle_id, date_id);

CREATE TABLE IF NOT EXISTS vehicle_progress (
  vehicle_id TEXT PRIMARY KEY, date_id TEXT NOT NULL, trip_id TEXT,
  next_sequence INTEGER NOT NULL, next_stop_name TEXT NOT NULL,
  scheduled_ms INTEGER, observed_ms INTEGER NOT NULL,
  lat REAL NOT NULL, lon REAL NOT NULL, near_since_ms INTEGER
);

CREATE TABLE IF NOT EXISTS estimated_trip_plans (
  trip_id TEXT PRIMARY KEY, plan_json TEXT NOT NULL, created_ms INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS new_routes (
  slug TEXT PRIMARY KEY, group_name TEXT NOT NULL, line TEXT NOT NULL,
  label TEXT NOT NULL, note TEXT NOT NULL, status TEXT NOT NULL,
  points_json TEXT NOT NULL, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_new_routes_created ON new_routes(created_at DESC);
