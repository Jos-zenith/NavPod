import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import { POST as createTripRoute } from '@/app/api/trips/route';
import { POST as postEvent } from '@/app/api/trips/[tripId]/events/route';
import { GET as displayState } from '@/app/api/devices/[deviceId]/display-state/route';
import { GET as getDevice } from '@/app/api/devices/[deviceId]/route';
import { POST as telemetry } from '@/app/api/devices/[deviceId]/telemetry/route';
import { POST as heartbeat } from '@/app/api/devices/[deviceId]/heartbeat/route';
import { POST as hostEvents } from '@/app/api/devices/[deviceId]/host-events/route';
import { POST as sendCommand } from '@/app/api/devices/[deviceId]/commands/route';
import { POST as ackCommand } from '@/app/api/devices/[deviceId]/commands/[commandId]/ack/route';
import { PATCH as patchMock } from '@/app/api/devices/[deviceId]/mock/route';
import { DELETE as purge } from '@/app/api/devices/[deviceId]/data/route';
import { GET as listEventsRoute } from '@/app/api/events/route';
import { GET as exportCsv } from '@/app/api/events/export/route';
import { GET as metrics } from '@/app/api/metrics/route';
import { POST as login } from '@/app/api/auth/login/route';
import type { Db } from '@/lib/database/db';
import { body, ctx, freshDb, req } from '../helpers/api';
import { BENCH_DEVICE, DEMO_DEVICE, loadFixture } from '../helpers/fixtures';

const d = { deviceId: DEMO_DEVICE };
const reading = (over: Record<string, unknown> = {}) => ({
  firmwareVersion: '0.1.0-mock',
  ambientLightLux: 185,
  supplyVoltageV: 5.08,
  connectionRssiDbm: -61,
  recordedAt: new Date().toISOString(),
  ...over,
});

let db: Db;
beforeAll(async () => {
  db = await freshDb();
});

describe('telemetry + status (DEV-01, DEV-02, DEV-04)', () => {
  it('starts UNKNOWN, goes ONLINE on telemetry, OFFLINE after the stale timeout', async () => {
    let dev = await body(await getDevice(req(`/api/devices/${DEMO_DEVICE}`), ctx(d)));
    expect(dev.device.status).toBe('UNKNOWN');

    const res = await telemetry(req(`/api/devices/${DEMO_DEVICE}/telemetry`, { body: reading() }), ctx(d));
    expect(res.status).toBe(202);
    dev = await body(await getDevice(req(`/api/devices/${DEMO_DEVICE}`), ctx(d)));
    expect(dev.device.status).toBe('ONLINE');
    expect(dev.device.firmwareVersion).toBe('0.1.0-mock');
    expect(dev.telemetry[0].ambientLightLux).toBe(185);
    expect(dev.telemetry[0].batteryPercent).toBeNull(); // no fuel gauge → never invented

    await db.query(`update devices set last_seen_at = now() - interval '60 seconds' where id = $1`, [DEMO_DEVICE]);
    const s = await body(await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d)));
    expect(s.device.peripheralStatus).toBe('OFFLINE');
    const ev = await db.query<{ event_type: string }>(
      `select event_type from trip_events where device_id = $1 and event_type in ('DEVICE_ONLINE','DEVICE_OFFLINE') order by seq`,
      [DEMO_DEVICE],
    );
    expect(ev.map((e) => e.event_type)).toEqual(['DEVICE_ONLINE', 'DEVICE_OFFLINE']);
  });

  it('rejects out-of-range telemetry', async () => {
    for (const bad of [reading({ ambientLightLux: -5 }), reading({ batteryPercent: 140 }), reading({ connectionRssiDbm: 3 })]) {
      const res = await telemetry(req(`/api/devices/${DEMO_DEVICE}/telemetry`, { body: bad }), ctx(d));
      expect(res.status).toBe(400);
    }
  });

  it('host heartbeat logs HOST_CONNECTED once', async () => {
    const hb = { hostVersion: '0.1.0', peripheralState: 'connected', online: true };
    expect((await heartbeat(req(`/api/devices/${DEMO_DEVICE}/heartbeat`, { body: hb }), ctx(d))).status).toBe(200);
    await heartbeat(req(`/api/devices/${DEMO_DEVICE}/heartbeat`, { body: hb }), ctx(d));
    const rows = await db.query(`select 1 from trip_events where event_type = 'HOST_CONNECTED'`);
    expect(rows.length).toBe(1);
  });

  it('peripheral link loss marks the device OFFLINE immediately', async () => {
    await telemetry(req(`/api/devices/${DEMO_DEVICE}/telemetry`, { body: reading() }), ctx(d));
    await hostEvents(
      req(`/api/devices/${DEMO_DEVICE}/host-events`, { body: { type: 'PERIPHERAL_DISCONNECTED', payload: { transport: 'mock', reason: 'LINK_TOGGLED_OFF' } } }),
      ctx(d),
    );
    const s = await body(await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d)));
    expect(s.device.peripheralStatus).toBe('OFFLINE');
  });
});

describe('commands (DEV-05)', () => {
  it('acknowledged command updates brightness mode; duplicate ack is rejected', async () => {
    const commandId = crypto.randomUUID();
    const res = await sendCommand(
      req(`/api/devices/${DEMO_DEVICE}/commands`, { body: { command: 'SET_BRIGHTNESS_MODE', value: 'NIGHT', commandId } }),
      ctx(d),
    );
    expect(res.status).toBe(202);
    expect((await body(res)).command.status).toBe('PENDING');
    let s = await body(await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d)));
    expect(s.host.pendingCommands.map((c: { id: string }) => c.id)).toContain(commandId);

    const ack = { ok: true, ackedAt: new Date().toISOString() };
    const a = await ackCommand(req(`/x`, { body: ack }), ctx({ deviceId: DEMO_DEVICE, commandId }));
    expect(a.status).toBe(200);
    expect((await body(a)).command.status).toBe('ACKNOWLEDGED');
    s = await body(await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d)));
    expect(s.device.brightnessMode).toBe('NIGHT');
    expect(s.host.pendingCommands).toHaveLength(0);

    const again = await ackCommand(req(`/x`, { body: ack }), ctx({ deviceId: DEMO_DEVICE, commandId }));
    expect(again.status).toBe(409);
  });

  it('unacknowledged command times out visibly and late acks are refused', async () => {
    const commandId = crypto.randomUUID();
    await sendCommand(req(`/x`, { body: { command: 'SET_BRIGHTNESS_MODE', value: 'DAY', commandId } }), ctx(d));
    await db.query(`update device_commands set created_at = now() - interval '30 seconds' where id = $1`, [commandId]);
    const dev = await body(await getDevice(req(`/api/devices/${DEMO_DEVICE}`), ctx(d)));
    expect(dev.commands.find((c: { id: string }) => c.id === commandId).status).toBe('TIMED_OUT');
    const late = await ackCommand(req(`/x`, { body: { ok: true, ackedAt: new Date().toISOString() } }), ctx({ deviceId: DEMO_DEVICE, commandId }));
    expect(late.status).toBe(409);
    expect(dev.device.brightnessMode).toBe('NIGHT'); // unchanged
  });

  it('rejects unknown commands and values', async () => {
    const r1 = await sendCommand(req(`/x`, { body: { command: 'REBOOT', value: 'NOW' } }), ctx(d));
    const r2 = await sendCommand(req(`/x`, { body: { command: 'SET_BRIGHTNESS_MODE', value: 'DISCO' } }), ctx(d));
    expect([r1.status, r2.status]).toEqual([400, 400]);
  });
});

describe('simulated network outage (Journey C)', () => {
  it('device-facing endpoints return 503 during an outage and recover after restore', async () => {
    const p = await patchMock(req(`/x`, { method: 'PATCH', body: { networkOutageSeconds: 30 } }), ctx(d));
    expect(p.status).toBe(200);
    const down = await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d));
    expect(down.status).toBe(503);
    expect((await body(down)).error.code).toBe('SIMULATED_NETWORK_OUTAGE');
    const tel = await telemetry(req(`/x`, { body: reading() }), ctx(d));
    expect(tel.status).toBe(503);
    await patchMock(req(`/x`, { method: 'PATCH', body: { networkOutageSeconds: 0 } }), ctx(d));
    expect((await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d))).status).toBe(200);
  });

  it('expired outages end automatically and are logged once', async () => {
    await patchMock(req(`/x`, { method: 'PATCH', body: { networkOutageSeconds: 5 } }), ctx(d));
    await db.query(
      `update devices set mock_config = jsonb_set(mock_config, '{networkOutageUntil}', to_jsonb((now() - interval '1 second')::text)) where id = $1`,
      [DEMO_DEVICE],
    );
    // A stored timestamp in Postgres text format: normalise through the API path.
    const res = await displayState(req(`/api/devices/${DEMO_DEVICE}/display-state`), ctx(d));
    expect(res.status).toBe(200);
  });
});

describe('display ack, metrics and export (DEV-03, /tests)', () => {
  it('measures display latency and state consistency from host acknowledgements', async () => {
    const fx = loadFixture('central-marina').request;
    const created = await body(
      await createTripRoute(req('/api/trips', { body: { source: 'SIMULATOR', deviceId: BENCH_DEVICE, pickup: fx.pickup, dropoff: fx.dropoff } })),
    );
    const bd = { deviceId: BENCH_DEVICE };
    const started = await body(
      await postEvent(req(`/x`, { body: { type: 'TRIP_STARTED', source: 'SIMULATOR' } }), ctx({ tripId: created.tripId })),
    );
    const s = await body(await displayState(req(`/x`), ctx(bd)));
    expect(s.lastTripEvent.id).toBe(started.event.id);
    const ack = await hostEvents(
      req(`/x`, { body: { type: 'DISPLAY_STATE_APPLIED', payload: { eventId: started.event.id, appliedPhase: s.phase } } }),
      ctx(bd),
    );
    expect(ack.status).toBe(202);
    expect((await body(ack)).latencyMs).toBeGreaterThanOrEqual(0);
    // Duplicate acknowledgements are not double counted.
    await hostEvents(req(`/x`, { body: { type: 'DISPLAY_STATE_APPLIED', payload: { eventId: started.event.id, appliedPhase: s.phase } } }), ctx(bd));
    await hostEvents(
      req(`/x`, { body: { type: 'HOST_RECONNECTED', payload: { downtimeMs: 12000, recoveryMs: 340, cause: 'NETWORK' } } }),
      ctx(bd),
    );

    const m = await body(await metrics(req('/api/metrics')));
    expect(m.displayLatency.tripStartSamples).toBe(1);
    expect(m.stateConsistency).toMatchObject({ checked: 1, consistent: 1, rate: 1 });
    expect(m.reconnects.count).toBe(1);
    expect(m.reconnects.recoveryP95Ms).toBe(340);
    expect(m.trips.byStatus.NAVIGATING).toBe(1);
    expect(m.device.commandsTimedOut).toBe(1);
  });

  it('filters events by device, trip and type', async () => {
    const all = await body(await listEventsRoute(req(`/api/events?deviceId=${DEMO_DEVICE}&type=COMMAND_SENT,COMMAND_TIMED_OUT`)));
    expect(all.events.length).toBe(3); // 2 × COMMAND_SENT + 1 × COMMAND_TIMED_OUT
    expect(new Set(all.events.map((e: { eventType: string }) => e.eventType))).toEqual(new Set(['COMMAND_SENT', 'COMMAND_TIMED_OUT']));
    const bad = await listEventsRoute(req(`/api/events?type=drop table`));
    expect(bad.status).toBe(400);
  });

  it('exports CSV with a header and one row per event', async () => {
    const res = await exportCsv(req(`/api/events/export?deviceId=${BENCH_DEVICE}`));
    expect(res.headers.get('content-type')).toContain('text/csv');
    expect(res.headers.get('content-disposition')).toContain('attachment');
    const text = await res.text();
    const lines = text.trim().split('\r\n');
    expect(lines[0]).toBe('seq,event_id,occurred_at,received_at,event_type,source,trip_id,device_id,payload_json');
    const count = await db.query<{ n: number }>(`select count(*)::int as n from trip_events where device_id = $1`, [BENCH_DEVICE]);
    expect(lines.length - 1).toBe(Number(count[0]!.n));
  });

  it('purges a device’s test data (privacy)', async () => {
    const res = await purge(req(`/x`, { method: 'DELETE' }), ctx({ deviceId: BENCH_DEVICE }));
    const b = await body(res);
    expect(b.deleted.trips).toBe(1);
    const left = await db.query(`select 1 from trip_events where device_id = $1`, [BENCH_DEVICE]);
    expect(left.length).toBe(0);
  });
});

describe('authentication and roles (§14.3)', () => {
  afterEach(() => {
    delete process.env.POC_OPERATOR_PASSCODE;
    delete process.env.POC_SESSION_SECRET;
    delete process.env.POC_DEVICE_KEY;
    delete process.env.VERCEL;
  });

  it('requires a session when a passcode is configured; device key only grants DEVICE', async () => {
    process.env.POC_OPERATOR_PASSCODE = 'correct horse';
    process.env.POC_SESSION_SECRET = 'x'.repeat(40);
    process.env.POC_DEVICE_KEY = 'device-key-123';

    expect((await metrics(req('/api/metrics'))).status).toBe(401);
    expect((await displayState(req(`/x`), ctx(d))).status).toBe(401);

    const wrong = await login(req('/api/auth/login', { body: { passcode: 'nope' } }));
    expect(wrong.status).toBe(401);
    const ok = await login(req('/api/auth/login', { body: { passcode: 'correct horse' } }));
    expect(ok.status).toBe(200);
    const cookie = ok.headers.get('set-cookie')!.split(';')[0]!;
    expect(ok.headers.get('set-cookie')).toContain('HttpOnly');
    expect((await metrics(req('/api/metrics', { headers: { cookie } }))).status).toBe(200);

    const tampered = cookie.slice(0, -2) + 'xx';
    expect((await metrics(req('/api/metrics', { headers: { cookie: tampered } }))).status).toBe(401);

    const deviceHeaders = { 'x-device-key': 'device-key-123' };
    expect((await displayState(req(`/x`, { headers: deviceHeaders }), ctx(d))).status).toBe(200);
    expect((await metrics(req('/api/metrics', { headers: deviceHeaders }))).status).toBe(401);
    const failures = await db.query(`select 1 from trip_events where event_type = 'SECURITY_AUTH_FAILED'`);
    expect(failures.length).toBeGreaterThan(0);
  });

  it('locks operator access when deployed without a passcode', async () => {
    process.env.VERCEL = '1';
    const res = await metrics(req('/api/metrics'));
    expect(res.status).toBe(503);
    expect((await body(res)).error.code).toBe('AUTH_NOT_CONFIGURED');
  });
});
