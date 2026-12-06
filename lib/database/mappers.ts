import 'server-only';
import { DEFAULT_MOCK_CONFIG, mockConfigSchema, type Device } from '@/domain/devices/device.types';
import type { LngLat } from '@/domain/navigation/geo';
import type { NormalizedRoute, RouteProviderId, RouteStep } from '@/domain/navigation/route.types';
import type { EventSource, EventType, Place, Trip, TripEventRecord } from '@/domain/trips/trip.types';

export type Row = Record<string, unknown>;

export function toIso(v: unknown): string {
  if (v instanceof Date) return v.toISOString();
  if (typeof v === 'string') return new Date(v).toISOString();
  throw new Error(`Expected timestamp, got ${typeof v}`);
}
export const toIsoOrNull = (v: unknown) => (v === null || v === undefined ? null : toIso(v));

function json<T>(v: unknown): T {
  return (typeof v === 'string' ? JSON.parse(v) : v) as T;
}
const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));

export function rowToTrip(r: Row): Trip {
  return {
    id: String(r.id),
    source: r.source as Trip['source'],
    externalTripId: (r.external_trip_id as string | null) ?? null,
    provider: (r.provider as string | null) ?? null,
    deviceId: String(r.device_id),
    status: r.status as Trip['status'],
    pickup: json<Place>(r.pickup),
    dropoff: json<Place>(r.dropoff),
    distanceM: num(r.distance_m),
    durationS: num(r.duration_s),
    routeProvider: (r.route_provider as string | null) ?? null,
    pausedAt: toIsoOrNull(r.paused_at),
    lastLocation: r.last_location ? json<Trip['lastLocation']>(r.last_location) : null,
    startedAt: toIsoOrNull(r.started_at),
    endedAt: toIsoOrNull(r.ended_at),
    endReason: (r.end_reason as string | null) ?? null,
    createdAt: toIso(r.created_at),
    updatedAt: toIso(r.updated_at),
  };
}

export function rowToRoute(r: Row): NormalizedRoute | null {
  if (!r.route_geometry || !r.route_steps) return null;
  const geometry = json<{ coordinates: LngLat[] }>(r.route_geometry);
  const meta = json<{ providerLabel: string; steps: RouteStep[] }>(r.route_steps);
  return {
    provider: r.route_provider as RouteProviderId,
    providerLabel: meta.providerLabel,
    fetchedAt: toIso(r.route_fetched_at),
    geometry: geometry.coordinates,
    distanceM: Number(r.distance_m),
    durationS: Number(r.duration_s),
    steps: meta.steps,
  };
}

export function rowToDevice(r: Row): Device {
  const parsed = mockConfigSchema.safeParse(json(r.mock_config));
  return {
    id: String(r.id),
    label: String(r.label),
    status: r.status as Device['status'],
    firmwareVersion: (r.firmware_version as string | null) ?? null,
    hostVersion: (r.host_version as string | null) ?? null,
    lastSeenAt: toIsoOrNull(r.last_seen_at),
    hostLastSeenAt: toIsoOrNull(r.host_last_seen_at),
    brightnessMode: r.brightness_mode as Device['brightnessMode'],
    mockConfig: parsed.success ? parsed.data : DEFAULT_MOCK_CONFIG,
    stateVersion: Number(r.state_version),
    createdAt: toIso(r.created_at),
  };
}

export function rowToEvent(r: Row): TripEventRecord {
  return {
    id: String(r.id),
    seq: Number(r.seq),
    tripId: (r.trip_id as string | null) ?? null,
    deviceId: (r.device_id as string | null) ?? null,
    eventType: r.event_type as EventType,
    payload: json<Record<string, unknown>>(r.payload) ?? {},
    source: r.source as EventSource,
    occurredAt: toIso(r.occurred_at),
    receivedAt: toIso(r.received_at),
  };
}
