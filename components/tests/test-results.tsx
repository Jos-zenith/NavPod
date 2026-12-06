'use client';

import { useCallback, useState } from 'react';
import type { MetricsReport } from '@/lib/services/metrics-service';
import { Button, Notice, Panel, Tag, type Tone } from '@/components/ui/primitives';
import { api } from '@/lib/client/api-client';
import { usePolling } from '@/lib/client/use-polling';
import { humanize, timeWithSeconds } from '@/lib/format';

type Verdict = { tone: Tone; label: string };
const insufficient: Verdict = { tone: 'neutral', label: 'Insufficient data' };
const MIN_SAMPLES = 5;

function judge(value: number | null, samples: number, ok: (v: number) => boolean): Verdict {
  if (value === null || samples < MIN_SAMPLES) return insufficient;
  return ok(value) ? { tone: 'ok', label: 'Meets target' } : { tone: 'danger', label: 'Below target' };
}
const pct = (v: number | null) => (v === null ? '—' : `${(v * 100).toFixed(v === 1 ? 0 : 1)}%`);
const ms = (v: number | null) => (v === null ? '—' : v >= 1000 ? `${(v / 1000).toFixed(2)} s` : `${Math.round(v)} ms`);

export function TestResults() {
  const [m, setM] = useState<MetricsReport | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await api<MetricsReport>('/api/metrics');
    if (res.ok && res.data) {
      setM(res.data);
      setErr(null);
    } else setErr(res.error?.message ?? 'Could not load metrics');
  }, []);
  usePolling(load, 5000);

  if (err) return <Notice tone="danger" title={err} />;
  if (!m) return <p className="text-sm text-muted">Loading…</p>;

  const rows: { metric: string; definition: string; target: string; measured: string; samples: string; verdict: Verdict }[] = [
    {
      metric: 'Trip-to-display latency (p95)',
      definition: 'TRIP_STARTED received → display acknowledges NAVIGATING (includes the ack’s network trip)',
      target: '< 2 s',
      measured: ms(m.displayLatency.tripStartP95Ms),
      samples: String(m.displayLatency.tripStartSamples),
      verdict: judge(m.displayLatency.tripStartP95Ms, m.displayLatency.tripStartSamples, (v) => v < 2000),
    },
    {
      metric: 'All state changes to display (p95)',
      definition: 'Any lifecycle event → display acknowledgement',
      target: '< 2 s',
      measured: ms(m.displayLatency.p95Ms),
      samples: String(m.displayLatency.samples),
      verdict: judge(m.displayLatency.p95Ms, m.displayLatency.samples, (v) => v < 2000),
    },
    {
      metric: 'Route request success',
      definition: 'ROUTE_LOADED / (ROUTE_LOADED + ROUTE_REQUEST_FAILED), previews and trips',
      target: '≥ 98%',
      measured: pct(m.routes.successRate),
      samples: String(m.routes.requests),
      verdict: judge(m.routes.successRate, m.routes.requests, (v) => v >= 0.98),
    },
    {
      metric: 'State consistency',
      definition: 'Display-applied phase equals the phase the server event produced',
      target: '100%',
      measured: pct(m.stateConsistency.rate),
      samples: String(m.stateConsistency.checked),
      verdict: judge(m.stateConsistency.rate, m.stateConsistency.checked, (v) => v === 1),
    },
    {
      metric: 'Reconnect recovery (p95)',
      definition: 'Connection re-established → authoritative state applied on the display',
      target: '< 5 s',
      measured: ms(m.reconnects.recoveryP95Ms),
      samples: String(m.reconnects.count),
      verdict: judge(m.reconnects.recoveryP95Ms, m.reconnects.count, (v) => v < 5000),
    },
    {
      metric: 'Stale-data indication',
      definition: 'Simulated outages ≥ 10 s for which the display reported showing CONNECTION LOST',
      target: '100%',
      measured: pct(m.staleIndication.rate),
      samples: String(m.staleIndication.qualifyingOutages),
      verdict: judge(m.staleIndication.rate, m.staleIndication.qualifyingOutages, (v) => v === 1),
    },
    {
      metric: 'Crash-free sessions',
      definition: 'Not instrumented in v0.1 (needs client error reporting)',
      target: '≥ 99%',
      measured: '—',
      samples: '—',
      verdict: { tone: 'neutral', label: 'Not measured' },
    },
  ];

  const s = m.trips.byStatus;
  return (
    <div className="flex flex-col gap-4">
      <div className="grid gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-3 lg:grid-cols-6">
        <Stat label="Simulated trips" value={m.trips.total} />
        <Stat label="Completed" value={s.COMPLETED ?? 0} />
        <Stat label="Cancelled" value={s.CANCELLED ?? 0} />
        <Stat label="Error" value={s.ERROR ?? 0} />
        <Stat label="Route failures" value={m.routes.failed} />
        <Stat label="Reconnections" value={m.reconnects.count} />
      </div>

      <Panel
        title="POC engineering targets (PRD §15.2)"
        actions={
          <>
            <span className="hidden text-[12px] text-muted sm:inline">Updated {timeWithSeconds(m.generatedAt)}</span>
            <Button size="sm" onClick={() => void load()}>
              Refresh
            </Button>
          </>
        }
        bodyClassName="p-0"
      >
        <div className="overflow-x-auto">
          <table className="w-full min-w-[760px] text-left text-sm" data-testid="targets-table">
            <thead className="text-[12px] text-muted">
              <tr className="border-b border-line">
                <th className="px-4 py-2 font-medium">Metric</th>
                <th className="px-4 py-2 font-medium">Target</th>
                <th className="px-4 py-2 font-medium">Measured</th>
                <th className="px-4 py-2 font-medium">Samples</th>
                <th className="px-4 py-2 font-medium">Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.metric} className="border-b border-line last:border-0">
                  <td className="px-4 py-3">
                    <p className="font-medium text-ink">{r.metric}</p>
                    <p className="text-[12px] text-muted">{r.definition}</p>
                  </td>
                  <td className="px-4 py-3 tabular">{r.target}</td>
                  <td className="px-4 py-3 font-semibold tabular">{r.measured}</td>
                  <td className="px-4 py-3 tabular text-muted">{r.samples}</td>
                  <td className="px-4 py-3">
                    <Tag tone={r.verdict.tone}>{r.verdict.label}</Tag>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <p className="border-t border-line px-4 py-3 text-[12px] text-muted">
          Results need at least {MIN_SAMPLES} samples before a verdict is shown. These are measurements of this environment’s test runs, not performance claims.
        </p>
      </Panel>

      <div className="grid gap-4 lg:grid-cols-3">
        <Panel title="Route failures by cause">
          {Object.keys(m.routes.failuresByCode).length === 0 ? (
            <p className="text-sm text-muted">None recorded.</p>
          ) : (
            <dl className="flex flex-col gap-2 text-sm">
              {Object.entries(m.routes.failuresByCode).map(([code, n]) => (
                <div key={code} className="flex justify-between">
                  <dt className="text-muted">{humanize(code)}</dt>
                  <dd className="font-medium tabular">{n}</dd>
                </div>
              ))}
            </dl>
          )}
        </Panel>
        <Panel title="Device link">
          <dl className="flex flex-col gap-2 text-sm">
            <Row label="Went offline" value={m.device.offline} />
            <Row label="Came online" value={m.device.online} />
            <Row label="Peripheral link lost" value={m.device.linkLost} />
            <Row label="Commands sent / acked / timed out" value={`${m.device.commandsSent} / ${m.device.commandsAcked} / ${m.device.commandsTimedOut}`} />
          </dl>
        </Panel>
        <Panel title="Security log">
          <dl className="flex flex-col gap-2 text-sm">
            <Row label="Authentication failures" value={m.security.authFailures} />
            <Row label="Rejected state transitions" value={m.security.invalidTransitions} />
            <Row label="Unknown device IDs" value={m.security.unknownDevices} />
          </dl>
        </Panel>
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div className="bg-white px-4 py-3">
      <p className="text-[12px] text-muted">{label}</p>
      <p className="mt-0.5 text-2xl font-semibold text-ink tabular">{value}</p>
    </div>
  );
}

function Row({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="flex justify-between gap-3">
      <dt className="text-muted">{label}</dt>
      <dd className="font-medium tabular">{value}</dd>
    </div>
  );
}
