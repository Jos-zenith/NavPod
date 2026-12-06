import type { BrightnessMode, Device, DeviceStatus } from '../devices/device.types';
import { computeProgress, prepareRoute, type NavigationProgress } from '../navigation/maneuver-progress';
import type { NormalizedRoute } from '../navigation/route.types';
import {
  SIMULATED_SOURCES,
  type EventType,
  type LocationFix,
  type Place,
  type Trip,
  type TripSource,
  type TripStatus,
} from '../trips/trip.types';

export const DISPLAY_PHASES = ['IDLE', 'ASSIGNED', 'NAVIGATING', 'ARRIVED', 'COMPLETED', 'CANCELLED', 'ERROR'] as const;
export type DisplayPhase = (typeof DISPLAY_PHASES)[number];

/** How long a COMPLETED / CANCELLED / ERROR screen is held before the display returns to IDLE. */
export const TERMINAL_HOLD_MS = 10_000;
/** A position fix older than this is shown as stale GPS. */
export const GPS_STALE_AFTER_MS = 5_000;
/** With no server message for this long the display enters the CONNECTION LOST state. */
export const CONNECTION_STALE_AFTER_MS = 8_000;

export interface DisplayTrip {
  id: string;
  source: TripSource;
  /** True for simulator/manual trips — must be visibly labelled on the display (INT-02). */
  simulated: boolean;
  status: TripStatus;
  paused: boolean;
  pickup: Place;
  dropoff: Place;
  distanceM: number | null;
  durationS: number | null;
  routeProvider: string | null;
  startedAt: string | null;
  endedAt: string | null;
  endReason: string | null;
}

export interface DisplayState {
  serverTime: string;
  stateVersion: number;
  device: {
    id: string;
    label: string;
    brightnessMode: BrightnessMode;
    peripheralStatus: DeviceStatus;
    peripheralLastSeenAt: string | null;
    firmwareVersion: string | null;
  };
  phase: DisplayPhase;
  trip: DisplayTrip | null;
  /** Route geometry is fetched separately (GET /api/trips/{id}/route) and cached by the display. */
  routeRef: { tripId: string; provider: string | null; fetchedAt: string | null } | null;
  position: (LocationFix & { alongM?: number }) | null;
  progress: NavigationProgress | null;
  /** For terminal phases: when the display should fall back to IDLE. */
  holdUntil: string | null;
  /** Most recent lifecycle event for the active/held trip (used to measure display latency). */
  lastTripEvent: { id: string; type: EventType; receivedAt: string } | null;
  /**
   * Consumed by the display host runtime, never rendered to the driver:
   * v0.1 mock-peripheral simulation settings and commands awaiting delivery to the peripheral.
   */
  host: {
    mockPeripheral: { linked: boolean; ambientLux: number };
    pendingCommands: { id: string; command: 'SET_BRIGHTNESS_MODE'; value: BrightnessMode; createdAt: string }[];
  };
}

export interface BuildDisplayStateInput {
  device: Device;
  peripheralStatus: DeviceStatus;
  latestTrip: Trip | null;
  route: NormalizedRoute | null;
  lastTripEvent: DisplayState['lastTripEvent'];
  host: DisplayState['host'];
  now: Date;
}

export function buildDisplayState(input: BuildDisplayStateInput): DisplayState {
  const { device, latestTrip: trip, route, now } = input;
  const base: DisplayState = {
    serverTime: now.toISOString(),
    stateVersion: device.stateVersion,
    device: {
      id: device.id,
      label: device.label,
      brightnessMode: device.brightnessMode,
      peripheralStatus: input.peripheralStatus,
      peripheralLastSeenAt: device.lastSeenAt,
      firmwareVersion: device.firmwareVersion,
    },
    phase: 'IDLE',
    trip: null,
    routeRef: null,
    position: null,
    progress: null,
    holdUntil: null,
    lastTripEvent: null,
    host: input.host,
  };
  if (!trip) return base;

  const displayTrip: DisplayTrip = {
    id: trip.id,
    source: trip.source,
    simulated: SIMULATED_SOURCES.includes(trip.source),
    status: trip.status,
    paused: trip.pausedAt !== null,
    pickup: trip.pickup,
    dropoff: trip.dropoff,
    distanceM: trip.distanceM,
    durationS: trip.durationS,
    routeProvider: trip.routeProvider,
    startedAt: trip.startedAt,
    endedAt: trip.endedAt,
    endReason: trip.endReason,
  };

  if (trip.status === 'COMPLETED' || trip.status === 'CANCELLED' || trip.status === 'ERROR') {
    const endedAt = trip.endedAt ? Date.parse(trip.endedAt) : 0;
    const holdUntil = endedAt + TERMINAL_HOLD_MS;
    if (now.getTime() >= holdUntil) return base;
    // Terminal phases deliberately carry no route, position or manoeuvre: obsolete guidance
    // must never remain visible as if it were current.
    return {
      ...base,
      phase: trip.status,
      trip: displayTrip,
      holdUntil: new Date(holdUntil).toISOString(),
      lastTripEvent: input.lastTripEvent,
    };
  }

  const state: DisplayState = {
    ...base,
    phase: trip.status,
    trip: displayTrip,
    routeRef: route ? { tripId: trip.id, provider: route.provider, fetchedAt: route.fetchedAt } : null,
    lastTripEvent: input.lastTripEvent,
  };

  if (route && trip.lastLocation && (trip.status === 'NAVIGATING' || trip.status === 'ARRIVED')) {
    const loc = trip.lastLocation as LocationFix & { alongM?: number };
    state.position = loc;
    state.progress = computeProgress(prepareRoute(route), [loc.lng, loc.lat], loc.alongM);
  }
  return state;
}
