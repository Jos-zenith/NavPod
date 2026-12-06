import { describe, expect, it } from 'vitest';
import { DEFAULT_MOCK_CONFIG, type Device } from '@/domain/devices/device.types';
import { buildDisplayState, TERMINAL_HOLD_MS } from '@/domain/display/display-state';
import type { Trip } from '@/domain/trips/trip.types';
import { DEMO_DEVICE, fixtureRoute } from '../helpers/fixtures';

const device: Device = {
  id: DEMO_DEVICE,
  label: 'Demo Unit 01',
  status: 'ONLINE',
  firmwareVersion: '0.1.0-mock',
  hostVersion: '0.1.0',
  lastSeenAt: '2026-12-06T12:00:00.000Z',
  hostLastSeenAt: '2026-12-06T12:00:00.000Z',
  brightnessMode: 'AUTO',
  mockConfig: DEFAULT_MOCK_CONFIG,
  stateVersion: 7,
  createdAt: '2026-12-06T00:00:00.000Z',
};
const route = fixtureRoute();
const host = { mockPeripheral: { linked: true, ambientLux: 800 }, pendingCommands: [] };
const now = new Date('2026-12-06T12:00:05.000Z');

function trip(over: Partial<Trip>): Trip {
  return {
    id: '11111111-1111-4111-8111-111111111111',
    source: 'SIMULATOR',
    externalTripId: null,
    provider: null,
    deviceId: DEMO_DEVICE,
    status: 'ASSIGNED',
    pickup: { lat: 13.0604, lng: 80.2496, label: 'Pickup' },
    dropoff: { lat: 13.0418, lng: 80.2341, label: 'T. Nagar' },
    distanceM: route.distanceM,
    durationS: route.durationS,
    routeProvider: 'fixture',
    pausedAt: null,
    lastLocation: null,
    startedAt: null,
    endedAt: null,
    endReason: null,
    createdAt: '2026-12-06T11:59:00.000Z',
    updatedAt: '2026-12-06T11:59:00.000Z',
    ...over,
  };
}

const build = (t: Trip | null, at = now) =>
  buildDisplayState({ device, peripheralStatus: 'ONLINE', latestTrip: t, route: t ? route : null, lastTripEvent: null, host, now: at });

describe('buildDisplayState (DSP-06)', () => {
  it('IDLE without a trip', () => {
    const s = build(null);
    expect(s.phase).toBe('IDLE');
    expect(s.trip).toBeNull();
    expect(s.stateVersion).toBe(7);
  });

  it('ASSIGNED carries a route reference but no position', () => {
    const s = build(trip({}));
    expect(s.phase).toBe('ASSIGNED');
    expect(s.routeRef?.tripId).toBe('11111111-1111-4111-8111-111111111111');
    expect(s.progress).toBeNull();
    expect(s.trip?.simulated).toBe(true);
  });

  it('NAVIGATING computes progress from the last fix', () => {
    const [lng, lat] = route.geometry[0]!;
    const s = build(trip({ status: 'NAVIGATING', lastLocation: { lat, lng, headingDeg: 0, speedMps: 5, recordedAt: now.toISOString() } }));
    expect(s.phase).toBe('NAVIGATING');
    expect(s.progress?.next?.stepIndex).toBe(1);
    expect(s.position?.lat).toBe(lat);
  });

  it('NAVIGATING without a fix shows no fabricated position', () => {
    const s = build(trip({ status: 'NAVIGATING' }));
    expect(s.position).toBeNull();
    expect(s.progress).toBeNull();
  });

  it.each(['COMPLETED', 'CANCELLED', 'ERROR'] as const)('%s is held, then returns to IDLE, and never carries guidance', (status) => {
    const [lng, lat] = route.geometry[5]!;
    const t = trip({ status, endedAt: '2026-12-06T12:00:00.000Z', lastLocation: { lat, lng, headingDeg: 0, speedMps: 5, recordedAt: '2026-12-06T12:00:00.000Z' } });
    const held = build(t);
    expect(held.phase).toBe(status);
    expect(held.routeRef).toBeNull();
    expect(held.progress).toBeNull();
    expect(held.position).toBeNull();
    expect(Date.parse(held.holdUntil!)).toBe(Date.parse('2026-12-06T12:00:00.000Z') + TERMINAL_HOLD_MS);
    const later = build(t, new Date(Date.parse('2026-12-06T12:00:00.000Z') + TERMINAL_HOLD_MS));
    expect(later.phase).toBe('IDLE');
    expect(later.trip).toBeNull();
  });
});
