-- Ride navigation POC — initial schema (PRD §10).
-- Runs unchanged on Supabase Postgres and on the embedded PGlite used for local development.

create table if not exists devices (
  id                 uuid primary key default gen_random_uuid(),
  label              text not null,
  status             text not null default 'UNKNOWN' check (status in ('ONLINE', 'OFFLINE', 'UNKNOWN')),
  firmware_version   text,
  host_version       text,
  last_seen_at       timestamptz,          -- last peripheral (ESP32) heartbeat / telemetry
  host_last_seen_at  timestamptz,          -- last display-host heartbeat
  brightness_mode    text not null default 'AUTO' check (brightness_mode in ('DAY', 'NIGHT', 'AUTO')),
  mock_config        jsonb not null default '{"peripheralLinked": true, "ambientLux": 800, "networkOutageUntil": null}',
  state_version      bigint not null default 0,  -- bumped on every display-relevant change
  created_at         timestamptz not null default now()
);

create table if not exists trips (
  id                uuid primary key default gen_random_uuid(),
  source            text not null check (source in ('SIMULATOR', 'MANUAL', 'UBER_APPROVED', 'OLA_APPROVED')),
  external_trip_id  text,
  provider          text,
  device_id         uuid not null references devices (id) on delete cascade,
  status            text not null check (status in ('ASSIGNED', 'NAVIGATING', 'ARRIVED', 'COMPLETED', 'CANCELLED', 'ERROR')),
  pickup            jsonb not null,
  dropoff           jsonb not null,
  route_geometry    jsonb,                 -- GeoJSON LineString
  route_steps       jsonb,                 -- normalised manoeuvre list
  route_provider    text,
  route_fetched_at  timestamptz,
  distance_m        integer,
  duration_s        integer,
  paused_at         timestamptz,
  last_location     jsonb,
  started_at        timestamptz,
  ended_at          timestamptz,
  end_reason        text,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now()
);
-- At most one non-terminal trip per device.
create unique index if not exists trips_one_active_per_device
  on trips (device_id) where status in ('ASSIGNED', 'NAVIGATING', 'ARRIVED');
create index if not exists trips_device_created_idx on trips (device_id, created_at desc);

create table if not exists trip_events (
  id           uuid primary key default gen_random_uuid(),
  seq          bigint generated always as identity,
  trip_id      uuid references trips (id) on delete cascade,     -- null for device / security events
  device_id    uuid references devices (id) on delete cascade,
  event_type   text not null,
  payload      jsonb not null default '{}',
  source       text not null,
  occurred_at  timestamptz not null,
  received_at  timestamptz not null default now()
);
create unique index if not exists trip_events_seq_idx on trip_events (seq);
create index if not exists trip_events_trip_idx on trip_events (trip_id, seq);
create index if not exists trip_events_device_idx on trip_events (device_id, seq);
create index if not exists trip_events_type_idx on trip_events (event_type, seq);

create table if not exists device_telemetry (
  id                   bigint generated always as identity primary key,
  device_id            uuid not null references devices (id) on delete cascade,
  ambient_light_lux    double precision,
  battery_percent      double precision,
  supply_voltage_v     double precision,
  connection_rssi_dbm  integer,
  firmware_version     text,
  recorded_at          timestamptz not null,
  received_at          timestamptz not null default now()
);
create index if not exists device_telemetry_device_idx on device_telemetry (device_id, recorded_at desc);

create table if not exists device_commands (
  id          uuid primary key,
  device_id   uuid not null references devices (id) on delete cascade,
  command     text not null,
  value       text not null,
  status      text not null default 'PENDING' check (status in ('PENDING', 'ACKNOWLEDGED', 'TIMED_OUT')),
  created_at  timestamptz not null default now(),
  acked_at    timestamptz,
  ack_detail  text
);
create index if not exists device_commands_device_idx on device_commands (device_id, created_at desc);

-- The app connects with a server-side Postgres role. Enabling RLS without policies blocks the
-- Supabase anon/authenticated roles from reading these tables through the public REST API.
alter table devices enable row level security;
alter table trips enable row level security;
alter table trip_events enable row level security;
alter table device_telemetry enable row level security;
alter table device_commands enable row level security;
