import 'server-only';
import type { CommandStatus, DeviceCommand, MockConfig, TelemetryReading } from '@/domain/devices/device.types';
import type { NormalizedRoute } from '@/domain/navigation/route.types';
import type { EventSource, EventType, Place, Trip, TripEventRecord, TripSource, TripStatus } from '@/domain/trips/trip.types';
import type { Queryable } from './db';
import { rowToDevice, rowToEvent, rowToRoute, rowToTrip, toIso, toIsoOrNull, type Row } from './mappers';

const ACTIVE = `('ASSIGNED','NAVIGATING','ARRIVED')`;
const TRIP_COLS = `id, source, external_trip_id, provider, device_id, status, pickup, dropoff, distance_m, duration_s,
  route_provider, paused_at, last_location, started_at, ended_at, end_reason, created_at, updated_at`;

// ─── Events ────────────────────────────────────────────────────────────────

export interface NewEvent {
  tripId: string | null;
  deviceId: string | null;
  eventType: EventType;
  payload?: Record<string, unknown>;
  source: EventSource;
  occurredAt?: string;
}

export async function insertEvent(q: Queryable, e: NewEvent): Promise<TripEventRecord> {
  const rows = await q.query<Row>(
    `insert into trip_events (trip_id, device_id, event_type, payload, source, occurred_at)
     values ($1, $2, $3, $4::jsonb, $5, coalesce($6::timestamptz, now()))
     returning *`,
    [e.tripId, e.deviceId, e.eventType, JSON.stringify(e.payload ?? {}), e.source, e.occurredAt ?? null],
  );
  return rowToEvent(rows[0]!);
}

export interface EventFilters {
  deviceId?: string;
  tripId?: string;
  types?: string[];
  from?: string;
  to?: string;
  afterSeq?: number;
  beforeSeq?: number;
  limit?: number;
  order?: 'asc' | 'desc';
}

export async function listEvents(q: Queryable, f: EventFilters): Promise<TripEventRecord[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, v: unknown) => {
    params.push(v);
    where.push(sql.replace('?', `$${params.length}`));
  };
  if (f.deviceId) add('device_id = ?', f.deviceId);
  if (f.tripId) add('trip_id = ?', f.tripId);
  if (f.types?.length) add('event_type = any(?::text[])', f.types);
  if (f.from) add('occurred_at >= ?::timestamptz', f.from);
  if (f.to) add('occurred_at <= ?::timestamptz', f.to);
  if (f.afterSeq !== undefined) add('seq > ?', f.afterSeq);
  if (f.beforeSeq !== undefined) add('seq < ?', f.beforeSeq);
  params.push(Math.min(Math.max(f.limit ?? 200, 1), 10_000));
  const rows = await q.query<Row>(
    `select * from trip_events ${where.length ? `where ${where.join(' and ')}` : ''}
     order by seq ${f.order === 'asc' ? 'asc' : 'desc'} limit $${params.length}`,
    params,
  );
  return rows.map(rowToEvent);
}

export async function latestLifecycleEvent(q: Queryable, tripId: string) {
  const rows = await q.query<Row>(
    `select id, event_type, received_at from trip_events
     where trip_id = $1 and event_type in ('TRIP_ASSIGNED','TRIP_STARTED','TRIP_PAUSED','TRIP_RESUMED','TRIP_ARRIVED','TRIP_COMPLETED','TRIP_CANCELLED','TRIP_ERROR')
     order by seq desc limit 1`,
    [tripId],
  );
  const r = rows[0];
  return r ? { id: String(r.id), type: r.event_type as EventType, receivedAt: toIso(r.received_at) } : null;
}

// ─── Trips ─────────────────────────────────────────────────────────────────

export async function insertTrip(
  q: Queryable,
  t: { source: TripSource; deviceId: string; pickup: Place; dropoff: Place; route: NormalizedRoute },
): Promise<Trip> {
  const rows = await q.query<Row>(
    `insert into trips (source, device_id, status, pickup, dropoff, route_geometry, route_steps, route_provider,
                        route_fetched_at, distance_m, duration_s)
     values ($1, $2, 'ASSIGNED', $3::jsonb, $4::jsonb, $5::jsonb, $6::jsonb, $7, $8::timestamptz, $9, $10)
     returning ${TRIP_COLS}`,
    [
      t.source,
      t.deviceId,
      JSON.stringify(t.pickup),
      JSON.stringify(t.dropoff),
      JSON.stringify({ type: 'LineString', coordinates: t.route.geometry }),
      JSON.stringify({ providerLabel: t.route.providerLabel, steps: t.route.steps }),
      t.route.provider,
      t.route.fetchedAt,
      t.route.distanceM,
      t.route.durationS,
    ],
  );
  return rowToTrip(rows[0]!);
}

export async function getTrip(q: Queryable, id: string, forUpdate = false): Promise<Trip | null> {
  const rows = await q.query<Row>(`select ${TRIP_COLS} from trips where id = $1 ${forUpdate ? 'for update' : ''}`, [id]);
  return rows[0] ? rowToTrip(rows[0]) : null;
}

export async function getTripRoute(q: Queryable, id: string): Promise<NormalizedRoute | null> {
  const rows = await q.query<Row>(
    `select route_geometry, route_steps, route_provider, route_fetched_at, distance_m, duration_s from trips where id = $1`,
    [id],
  );
  return rows[0] ? rowToRoute(rows[0]) : null;
}

export async function getActiveTripForDevice(q: Queryable, deviceId: string, forUpdate = false): Promise<Trip | null> {
  const rows = await q.query<Row>(
    `select ${TRIP_COLS} from trips where device_id = $1 and status in ${ACTIVE} ${forUpdate ? 'for update' : ''}`,
    [deviceId],
  );
  return rows[0] ? rowToTrip(rows[0]) : null;
}

export async function getLatestTripForDevice(q: Queryable, deviceId: string): Promise<Trip | null> {
  const active = await getActiveTripForDevice(q, deviceId);
  if (active) return active;
  const rows = await q.query<Row>(
    `select ${TRIP_COLS} from trips where device_id = $1 order by coalesce(ended_at, created_at) desc limit 1`,
    [deviceId],
  );
  return rows[0] ? rowToTrip(rows[0]) : null;
}

export async function listTrips(q: Queryable, f: { deviceId?: string; limit?: number }): Promise<Trip[]> {
  const rows = await q.query<Row>(
    `select ${TRIP_COLS} from trips ${f.deviceId ? 'where device_id = $2' : ''} order by created_at desc limit $1`,
    f.deviceId ? [f.limit ?? 50, f.deviceId] : [f.limit ?? 50],
  );
  return rows.map(rowToTrip);
}

export async function updateTripState(
  q: Queryable,
  id: string,
  patch: {
    status: TripStatus;
    pausedAt: string | null;
    startedAt?: string;
    endedAt?: string;
    endReason?: string | null;
  },
): Promise<Trip> {
  const rows = await q.query<Row>(
    `update trips set status = $2, paused_at = $3::timestamptz,
       started_at = coalesce($4::timestamptz, started_at),
       ended_at = coalesce($5::timestamptz, ended_at),
       end_reason = coalesce($6, end_reason),
       updated_at = now()
     where id = $1 returning ${TRIP_COLS}`,
    [id, patch.status, patch.pausedAt, patch.startedAt ?? null, patch.endedAt ?? null, patch.endReason ?? null],
  );
  return rowToTrip(rows[0]!);
}

export async function updateTripLocation(q: Queryable, id: string, location: Record<string, unknown>): Promise<void> {
  await q.query(`update trips set last_location = $2::jsonb, updated_at = now() where id = $1`, [
    id,
    JSON.stringify(location),
  ]);
}

// ─── Devices ───────────────────────────────────────────────────────────────

export async function listDevices(q: Queryable) {
  return (await q.query<Row>(`select * from devices order by label`)).map(rowToDevice);
}

export async function getDevice(q: Queryable, id: string, forUpdate = false) {
  const rows = await q.query<Row>(`select * from devices where id = $1 ${forUpdate ? 'for update' : ''}`, [id]);
  return rows[0] ? rowToDevice(rows[0]) : null;
}

/** Increments the display-state version; SSE streams watch this to push updates. */
export async function bumpStateVersion(q: Queryable, deviceId: string): Promise<number> {
  const rows = await q.query<Row>(
    `update devices set state_version = state_version + 1 where id = $1 returning state_version`,
    [deviceId],
  );
  return Number(rows[0]?.state_version ?? 0);
}

export async function getStateVersion(q: Queryable, deviceId: string): Promise<number | null> {
  const rows = await q.query<Row>(`select state_version from devices where id = $1`, [deviceId]);
  return rows[0] ? Number(rows[0].state_version) : null;
}

export async function setDeviceStatus(q: Queryable, id: string, status: string) {
  await q.query(`update devices set status = $2 where id = $1`, [id, status]);
}

export async function touchPeripheral(q: Queryable, id: string, firmwareVersion: string) {
  await q.query(`update devices set last_seen_at = now(), firmware_version = $2, status = 'ONLINE' where id = $1`, [
    id,
    firmwareVersion,
  ]);
}

export async function touchHost(q: Queryable, id: string, hostVersion: string) {
  await q.query(`update devices set host_last_seen_at = now(), host_version = $2 where id = $1`, [id, hostVersion]);
}

export async function setMockConfig(q: Queryable, id: string, config: MockConfig) {
  await q.query(`update devices set mock_config = $2::jsonb where id = $1`, [id, JSON.stringify(config)]);
}

export async function setBrightnessMode(q: Queryable, id: string, mode: string) {
  await q.query(`update devices set brightness_mode = $2 where id = $1`, [id, mode]);
}

export async function insertTelemetry(q: Queryable, deviceId: string, t: TelemetryReading) {
  await q.query(
    `insert into device_telemetry (device_id, ambient_light_lux, battery_percent, supply_voltage_v, connection_rssi_dbm,
       firmware_version, recorded_at)
     values ($1, $2, $3, $4, $5, $6, $7::timestamptz)`,
    [
      deviceId,
      t.ambientLightLux ?? null,
      t.batteryPercent ?? null,
      t.supplyVoltageV ?? null,
      t.connectionRssiDbm ?? null,
      t.firmwareVersion,
      t.recordedAt,
    ],
  );
}

export interface TelemetryRow {
  ambientLightLux: number | null;
  batteryPercent: number | null;
  supplyVoltageV: number | null;
  connectionRssiDbm: number | null;
  firmwareVersion: string | null;
  recordedAt: string;
  receivedAt: string;
}

export async function recentTelemetry(q: Queryable, deviceId: string, limit = 20): Promise<TelemetryRow[]> {
  const rows = await q.query<Row>(
    `select * from device_telemetry where device_id = $1 order by recorded_at desc limit $2`,
    [deviceId, limit],
  );
  const n = (v: unknown) => (v === null || v === undefined ? null : Number(v));
  return rows.map((r) => ({
    ambientLightLux: n(r.ambient_light_lux),
    batteryPercent: n(r.battery_percent),
    supplyVoltageV: n(r.supply_voltage_v),
    connectionRssiDbm: n(r.connection_rssi_dbm),
    firmwareVersion: (r.firmware_version as string | null) ?? null,
    recordedAt: toIso(r.recorded_at),
    receivedAt: toIso(r.received_at),
  }));
}

// ─── Commands ──────────────────────────────────────────────────────────────

function rowToCommand(r: Row): DeviceCommand {
  return {
    id: String(r.id),
    deviceId: String(r.device_id),
    command: r.command as DeviceCommand['command'],
    value: r.value as DeviceCommand['value'],
    status: r.status as CommandStatus,
    createdAt: toIso(r.created_at),
    ackedAt: toIsoOrNull(r.acked_at),
  };
}

export async function insertCommand(q: Queryable, c: { id: string; deviceId: string; command: string; value: string }) {
  const rows = await q.query<Row>(
    `insert into device_commands (id, device_id, command, value) values ($1, $2, $3, $4) returning *`,
    [c.id, c.deviceId, c.command, c.value],
  );
  return rowToCommand(rows[0]!);
}

export async function getCommand(q: Queryable, id: string, forUpdate = false) {
  const rows = await q.query<Row>(`select * from device_commands where id = $1 ${forUpdate ? 'for update' : ''}`, [id]);
  return rows[0] ? rowToCommand(rows[0]) : null;
}

export async function listCommands(q: Queryable, deviceId: string, limit = 20) {
  const rows = await q.query<Row>(
    `select * from device_commands where device_id = $1 order by created_at desc limit $2`,
    [deviceId, limit],
  );
  return rows.map(rowToCommand);
}

export async function pendingCommands(q: Queryable, deviceId: string) {
  const rows = await q.query<Row>(
    `select * from device_commands where device_id = $1 and status = 'PENDING' order by created_at asc`,
    [deviceId],
  );
  return rows.map(rowToCommand);
}

export async function setCommandStatus(q: Queryable, id: string, status: CommandStatus, detail?: string) {
  const rows = await q.query<Row>(
    `update device_commands set status = $2, acked_at = case when $2 = 'ACKNOWLEDGED' then now() else acked_at end,
       ack_detail = coalesce($3, ack_detail)
     where id = $1 returning *`,
    [id, status, detail ?? null],
  );
  return rows[0] ? rowToCommand(rows[0]) : null;
}
