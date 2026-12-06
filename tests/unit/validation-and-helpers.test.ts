import { describe, expect, it } from 'vitest';
import { resolveTheme } from '@/domain/devices/brightness';
import { deriveDeviceStatus, telemetrySchema } from '@/domain/devices/device.types';
import { csvCell, toCsv } from '@/domain/observability/csv';
import { percentile, ratio } from '@/domain/observability/stats';
import { createTripSchema, tripEventInputSchema } from '@/domain/trips/trip-validation';
import { DEMO_DEVICE } from '../helpers/fixtures';

const pickup = { lat: 13.0604, lng: 80.2496, label: 'Demo pickup' };
const dropoff = { lat: 13.0418, lng: 80.2341, label: 'Demo destination' };

describe('createTripSchema (TRP-01)', () => {
  it('accepts the PRD example payload', () => {
    const r = createTripSchema.safeParse({ source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup, dropoff });
    expect(r.success).toBe(true);
  });
  it.each([
    ['missing dropoff', { source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup }],
    ['latitude out of range', { source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup: { lat: 91, lng: 80 }, dropoff }],
    ['longitude not a number', { source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup: { lat: 13, lng: 'x' }, dropoff }],
    ['pickup equals dropoff', { source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup, dropoff: pickup }],
    ['unknown source', { source: 'SCRAPED', deviceId: DEMO_DEVICE, pickup, dropoff }],
    ['bad device id', { source: 'SIMULATOR', deviceId: 'abc', pickup, dropoff }],
    ['unknown field', { source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup, dropoff, passengerName: 'x' }],
    ['too far apart', { source: 'SIMULATOR', deviceId: DEMO_DEVICE, pickup, dropoff: { lat: 19.07, lng: 72.87 } }],
  ])('rejects %s', (_name, body) => {
    expect(createTripSchema.safeParse(body).success).toBe(false);
  });
});

describe('tripEventInputSchema', () => {
  it('accepts lifecycle and location events', () => {
    expect(tripEventInputSchema.safeParse({ type: 'TRIP_STARTED', source: 'SIMULATOR', payload: {} }).success).toBe(true);
    expect(tripEventInputSchema.safeParse({ type: 'TRIP_CANCELLED', source: 'SIMULATOR' }).success).toBe(true);
    expect(
      tripEventInputSchema.safeParse({ type: 'LOCATION_UPDATED', source: 'SIMULATOR', payload: { lat: 13, lng: 80, headingDeg: 90 } })
        .success,
    ).toBe(true);
  });
  it('rejects unknown types, bad payloads and bad timestamps', () => {
    expect(tripEventInputSchema.safeParse({ type: 'TRIP_TELEPORTED', source: 'SIMULATOR' }).success).toBe(false);
    expect(tripEventInputSchema.safeParse({ type: 'LOCATION_UPDATED', source: 'SIMULATOR', payload: { lat: 100, lng: 80 } }).success).toBe(false);
    expect(tripEventInputSchema.safeParse({ type: 'TRIP_STARTED', source: 'SIMULATOR', payload: { extra: 1 } }).success).toBe(false);
    expect(tripEventInputSchema.safeParse({ type: 'TRIP_STARTED', source: 'SIMULATOR', occurredAt: 'yesterday' }).success).toBe(false);
    expect(tripEventInputSchema.safeParse({ type: 'TRIP_STARTED', source: 'NOT_A_SOURCE' }).success).toBe(false);
  });
});

describe('telemetrySchema (DEV-04)', () => {
  const ok = { firmwareVersion: '0.2.0', ambientLightLux: 185, supplyVoltageV: 5.08, connectionRssiDbm: -61, recordedAt: '2026-12-06T12:02:00.000Z' };
  it('accepts the PRD example', () => expect(telemetrySchema.safeParse(ok).success).toBe(true));
  it.each([
    ['negative lux', { ...ok, ambientLightLux: -1 }],
    ['battery over 100', { ...ok, batteryPercent: 150 }],
    ['voltage over 30', { ...ok, supplyVoltageV: 48 }],
    ['positive RSSI', { ...ok, connectionRssiDbm: 5 }],
    ['fractional RSSI', { ...ok, connectionRssiDbm: -61.5 }],
    ['missing timestamp', { ...ok, recordedAt: undefined }],
  ])('rejects %s', (_n, body) => expect(telemetrySchema.safeParse(body).success).toBe(false));
});

describe('device status + brightness', () => {
  it('derives ONLINE / OFFLINE / UNKNOWN from last-seen', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    expect(deriveDeviceStatus(null, now, 15_000)).toBe('UNKNOWN');
    expect(deriveDeviceStatus('2026-12-06T11:59:50Z', now, 15_000)).toBe('ONLINE');
    expect(deriveDeviceStatus('2026-12-06T11:59:40Z', now, 15_000)).toBe('OFFLINE');
  });
  it('auto mode uses hysteresis', () => {
    expect(resolveTheme('AUTO', 100, 'DAY')).toBe('DAY');
    expect(resolveTheme('AUTO', 30, 'DAY')).toBe('NIGHT');
    expect(resolveTheme('AUTO', 100, 'NIGHT')).toBe('NIGHT');
    expect(resolveTheme('AUTO', 130, 'NIGHT')).toBe('DAY');
    expect(resolveTheme('AUTO', null, 'NIGHT')).toBe('NIGHT');
    expect(resolveTheme('NIGHT', 5000, 'DAY')).toBe('NIGHT');
  });
});

describe('stats + csv', () => {
  it('nearest-rank percentile', () => {
    expect(percentile([], 95)).toBeNull();
    expect(percentile([5], 95)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 50)).toBe(5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 95)).toBe(10);
    expect(ratio(1, 0)).toBeNull();
  });
  it('escapes CSV and neutralises formula injection', () => {
    expect(csvCell('a,b')).toBe('"a,b"');
    expect(csvCell('say "hi"')).toBe('"say ""hi"""');
    expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
    expect(csvCell(-61)).toBe('-61');
    expect(csvCell(null)).toBe('');
    expect(csvCell({ a: 1 })).toBe('"{""a"":1}"');
    expect(toCsv(['x', 'y'], [[1, 'two']])).toBe('x,y\r\n1,two\r\n');
  });
});
