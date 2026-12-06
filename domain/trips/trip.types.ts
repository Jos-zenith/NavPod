import { z } from 'zod';

export const TRIP_STATUSES = ['ASSIGNED', 'NAVIGATING', 'ARRIVED', 'COMPLETED', 'CANCELLED', 'ERROR'] as const;
export type TripStatus = (typeof TRIP_STATUSES)[number];
export const TERMINAL_STATUSES: readonly TripStatus[] = ['COMPLETED', 'CANCELLED', 'ERROR'];
export const isTerminal = (s: TripStatus) => TERMINAL_STATUSES.includes(s);

/** Canonical trip sources. Provider sources are rejected until an authorised adapter is enabled. */
export const TRIP_SOURCES = ['SIMULATOR', 'MANUAL', 'UBER_APPROVED', 'OLA_APPROVED'] as const;
export type TripSource = (typeof TRIP_SOURCES)[number];
export const SIMULATED_SOURCES: readonly TripSource[] = ['SIMULATOR', 'MANUAL'];

/** Who emitted an event (PRD §10.3). */
export const EVENT_SOURCES = ['SIMULATOR', 'WEB_APP', 'DEVICE', 'UBER_APPROVED', 'OLA_APPROVED'] as const;
export type EventSource = (typeof EVENT_SOURCES)[number];

/** Trip-lifecycle events that change or annotate trip state. */
export const TRIP_TRANSITION_EVENTS = [
  'TRIP_STARTED',
  'TRIP_PAUSED',
  'TRIP_RESUMED',
  'TRIP_ARRIVED',
  'TRIP_COMPLETED',
  'TRIP_CANCELLED',
  'TRIP_ERROR',
] as const;
export type TripTransitionEvent = (typeof TRIP_TRANSITION_EVENTS)[number];

/** Every event type that can appear in the event log. */
export const EVENT_TYPES = [
  'TRIP_ASSIGNED',
  ...TRIP_TRANSITION_EVENTS,
  'LOCATION_UPDATED',
  'ROUTE_LOADED',
  'ROUTE_REQUEST_FAILED',
  'GPS_INTERRUPTION_SIMULATED',
  'GPS_RESTORED',
  'NETWORK_OUTAGE_SIMULATED',
  'NETWORK_OUTAGE_ENDED',
  'HOST_CONNECTED',
  'HOST_RECONNECTED',
  'DISPLAY_STATE_APPLIED',
  'STALE_STATE_SHOWN',
  'PERIPHERAL_CONNECTED',
  'PERIPHERAL_DISCONNECTED',
  'DEVICE_ONLINE',
  'DEVICE_OFFLINE',
  'MOCK_CONFIG_CHANGED',
  'COMMAND_SENT',
  'COMMAND_ACKNOWLEDGED',
  'COMMAND_TIMED_OUT',
  'SECURITY_AUTH_FAILED',
  'SECURITY_INVALID_TRANSITION',
  'SECURITY_UNKNOWN_DEVICE',
  'SECURITY_RATE_LIMITED',
] as const;
export type EventType = (typeof EVENT_TYPES)[number];

export const placeSchema = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  label: z.string().trim().max(120).optional(),
});
export type Place = z.infer<typeof placeSchema>;

export interface LocationFix {
  lat: number;
  lng: number;
  headingDeg: number | null;
  speedMps: number | null;
  recordedAt: string;
}

export interface Trip {
  id: string;
  source: TripSource;
  externalTripId: string | null;
  provider: string | null;
  deviceId: string;
  status: TripStatus;
  pickup: Place;
  dropoff: Place;
  distanceM: number | null;
  durationS: number | null;
  routeProvider: string | null;
  pausedAt: string | null;
  lastLocation: LocationFix | null;
  startedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface TripEventRecord {
  id: string;
  /** Monotonic insertion order (stable sort key and pagination cursor). */
  seq: number;
  tripId: string | null;
  deviceId: string | null;
  eventType: EventType;
  payload: Record<string, unknown>;
  source: EventSource;
  occurredAt: string;
  receivedAt: string;
}
