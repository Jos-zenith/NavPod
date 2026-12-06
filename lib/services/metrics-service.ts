import 'server-only';
import { CONNECTION_STALE_AFTER_MS } from '@/domain/display/display-state';
import { percentile, ratio } from '@/domain/observability/stats';
import { getDb } from '@/lib/database/db';
import { listEvents } from '@/lib/database/repositories';

export interface MetricsReport {
  generatedAt: string;
  trips: { total: number; bySource: Record<string, number>; byStatus: Record<string, number> };
  routes: { requests: number; loaded: number; failed: number; successRate: number | null; failuresByCode: Record<string, number> };
  displayLatency: {
    samples: number;
    p50Ms: number | null;
    p95Ms: number | null;
    tripStartSamples: number;
    tripStartP95Ms: number | null;
  };
  stateConsistency: { checked: number; consistent: number; rate: number | null };
  reconnects: { count: number; recoveryP95Ms: number | null; downtimeP95Ms: number | null };
  staleIndication: { qualifyingOutages: number; indicated: number; rate: number | null };
  device: { offline: number; online: number; linkLost: number; commandsSent: number; commandsAcked: number; commandsTimedOut: number };
  security: { authFailures: number; invalidTransitions: number; unknownDevices: number };
}

const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export async function computeMetrics(filter: { deviceId?: string } = {}): Promise<MetricsReport> {
  const db = await getDb();
  const tripRows = await db.query<{ source: string; status: string; n: number | string }>(
    `select source, status, count(*) as n from trips ${filter.deviceId ? 'where device_id = $1' : ''} group by source, status`,
    filter.deviceId ? [filter.deviceId] : [],
  );
  const bySource: Record<string, number> = {};
  const byStatus: Record<string, number> = {};
  let total = 0;
  for (const r of tripRows) {
    const n = Number(r.n);
    total += n;
    bySource[r.source] = (bySource[r.source] ?? 0) + n;
    byStatus[r.status] = (byStatus[r.status] ?? 0) + n;
  }

  const types = [
    'ROUTE_LOADED',
    'ROUTE_REQUEST_FAILED',
    'DISPLAY_STATE_APPLIED',
    'HOST_RECONNECTED',
    'STALE_STATE_SHOWN',
    'NETWORK_OUTAGE_SIMULATED',
    'NETWORK_OUTAGE_ENDED',
    'DEVICE_OFFLINE',
    'DEVICE_ONLINE',
    'PERIPHERAL_DISCONNECTED',
    'COMMAND_SENT',
    'COMMAND_ACKNOWLEDGED',
    'COMMAND_TIMED_OUT',
    'SECURITY_AUTH_FAILED',
    'SECURITY_INVALID_TRANSITION',
    'SECURITY_UNKNOWN_DEVICE',
  ];
  const events = await listEvents(db, { deviceId: filter.deviceId, types, limit: 10_000, order: 'asc' });
  const of = (t: string) => events.filter((e) => e.eventType === t);

  const loaded = of('ROUTE_LOADED').length;
  const failedEvents = of('ROUTE_REQUEST_FAILED');
  const failuresByCode: Record<string, number> = {};
  for (const e of failedEvents) {
    const code = String(e.payload.code ?? 'UNKNOWN');
    failuresByCode[code] = (failuresByCode[code] ?? 0) + 1;
  }

  const applied = of('DISPLAY_STATE_APPLIED');
  const latencies = applied.map((e) => num(e.payload.latencyMs)).filter((v): v is number => v !== null);
  const startLatencies = applied
    .filter((e) => e.payload.sourceEventType === 'TRIP_STARTED')
    .map((e) => num(e.payload.latencyMs))
    .filter((v): v is number => v !== null);
  const checked = applied.filter((e) => typeof e.payload.consistent === 'boolean');

  const reconnects = of('HOST_RECONNECTED');

  // Stale indication: every simulated outage long enough to cross the stale threshold should be
  // followed (while it lasted, or shortly after) by a STALE_STATE_SHOWN report from that device.
  const outages = of('NETWORK_OUTAGE_SIMULATED');
  const ends = of('NETWORK_OUTAGE_ENDED');
  const staleShown = of('STALE_STATE_SHOWN');
  let qualifying = 0;
  let indicated = 0;
  for (const o of outages) {
    const start = Date.parse(o.receivedAt);
    const plannedEnd = Date.parse(String(o.payload.until ?? o.receivedAt));
    const early = ends.find((e) => e.deviceId === o.deviceId && e.seq > o.seq && Date.parse(e.receivedAt) < plannedEnd);
    const end = early ? Date.parse(early.receivedAt) : plannedEnd;
    if (end - start < CONNECTION_STALE_AFTER_MS + 2_000) continue; // too short to require an indication
    if (end > Date.now()) continue; // still in progress
    qualifying++;
    // Reports are posted once the host reconnects, so allow a grace window after the outage ends.
    if (staleShown.some((s) => s.deviceId === o.deviceId && Date.parse(s.receivedAt) >= start && Date.parse(s.receivedAt) <= end + 60_000)) {
      indicated++;
    }
  }

  return {
    generatedAt: new Date().toISOString(),
    trips: { total, bySource, byStatus },
    routes: {
      requests: loaded + failedEvents.length,
      loaded,
      failed: failedEvents.length,
      successRate: ratio(loaded, loaded + failedEvents.length),
      failuresByCode,
    },
    displayLatency: {
      samples: latencies.length,
      p50Ms: percentile(latencies, 50),
      p95Ms: percentile(latencies, 95),
      tripStartSamples: startLatencies.length,
      tripStartP95Ms: percentile(startLatencies, 95),
    },
    stateConsistency: {
      checked: checked.length,
      consistent: checked.filter((e) => e.payload.consistent === true).length,
      rate: ratio(checked.filter((e) => e.payload.consistent === true).length, checked.length),
    },
    reconnects: {
      count: reconnects.length,
      recoveryP95Ms: percentile(reconnects.map((e) => num(e.payload.recoveryMs)).filter((v): v is number => v !== null), 95),
      downtimeP95Ms: percentile(reconnects.map((e) => num(e.payload.downtimeMs)).filter((v): v is number => v !== null), 95),
    },
    staleIndication: { qualifyingOutages: qualifying, indicated, rate: ratio(indicated, qualifying) },
    device: {
      offline: of('DEVICE_OFFLINE').length,
      online: of('DEVICE_ONLINE').length,
      linkLost: of('PERIPHERAL_DISCONNECTED').length,
      commandsSent: of('COMMAND_SENT').length,
      commandsAcked: of('COMMAND_ACKNOWLEDGED').length,
      commandsTimedOut: of('COMMAND_TIMED_OUT').length,
    },
    security: {
      authFailures: of('SECURITY_AUTH_FAILED').length,
      invalidTransitions: of('SECURITY_INVALID_TRANSITION').length,
      unknownDevices: of('SECURITY_UNKNOWN_DEVICE').length,
    },
  };
}
