'use client';

import { useCallback, useState } from 'react';
import type { BrightnessMode, Device, DeviceCommand } from '@/domain/devices/device.types';
import { EVENT_TYPES, type Trip, type TripEventRecord } from '@/domain/trips/trip.types';
import { Button, Field, KeyValue, Notice, Panel, Segmented, StatusDot, Tag, cx, inputClass, type Tone } from '@/components/ui/primitives';
import { api } from '@/lib/client/api-client';
import { usePolling } from '@/lib/client/use-polling';
import { agoText, humanize, shortId, timeWithSeconds } from '@/lib/format';

type DeviceRow = Device & { hostConnected: boolean };
interface TelemetryRow {
  ambientLightLux: number | null;
  batteryPercent: number | null;
  supplyVoltageV: number | null;
  connectionRssiDbm: number | null;
  firmwareVersion: string | null;
  recordedAt: string;
  receivedAt: string;
}
interface Detail {
  serverTime: string;
  staleAfterMs: number;
  device: DeviceRow;
  activeTrip: Trip | null;
  telemetry: TelemetryRow[];
  commands: DeviceCommand[];
}

const STATUS_TONE: Record<string, Tone> = { ONLINE: 'ok', OFFLINE: 'warn', UNKNOWN: 'neutral' };
const COMMAND_TONE: Record<string, Tone> = { PENDING: 'info', ACKNOWLEDGED: 'ok', TIMED_OUT: 'danger' };
const LUX_PRESETS = [
  { label: 'Night', lux: 5 },
  { label: 'Dusk', lux: 60 },
  { label: 'Overcast', lux: 1000 },
  { label: 'Direct sun', lux: 30000 },
];

export function DeviceConsole() {
  const [devices, setDevices] = useState<DeviceRow[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [detail, setDetail] = useState<Detail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [clock, setClock] = useState(() => Date.now());

  const load = useCallback(async () => {
    const res = await api<{ devices: DeviceRow[] }>('/api/devices');
    if (!res.ok || !res.data) return setError(res.error?.message ?? 'Could not load devices.');
    setError(null);
    setDevices(res.data.devices);
    // Default to a unit whose display host is connected (commands to other units can only time out).
    const list = res.data.devices;
    setSelected((s) => s ?? (list.find((d) => d.hostConnected) ?? list.find((d) => d.label === 'Demo Unit 01') ?? list[0])?.id ?? null);
  }, []);

  const loadDetail = useCallback(async () => {
    if (!selected) return;
    const res = await api<Detail>(`/api/devices/${selected}`);
    if (res.ok && res.data) setDetail(res.data);
  }, [selected]);

  usePolling(async () => {
    setClock(Date.now());
    await load();
  }, 2000);
  usePolling(loadDetail, 2000, selected);

  return (
    <div className="grid gap-4 lg:grid-cols-[300px_minmax(0,1fr)]">
      <Panel title="Units" bodyClassName="p-0">
        {error && <div className="p-4"><Notice tone="danger" title={error} /></div>}
        <ul className="divide-y divide-line">
          {devices.map((d) => (
            <li key={d.id}>
              <button
                type="button"
                onClick={() => setSelected(d.id)}
                className={cx('flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors', selected === d.id ? 'bg-subtle' : 'hover:bg-subtle')}
                aria-current={selected === d.id}
              >
                <span className="flex items-center justify-between gap-2">
                  <span className="text-sm font-medium text-ink">{d.label}</span>
                  <Tag tone={STATUS_TONE[d.status]}>{d.status}</Tag>
                </span>
                <span className="font-mono text-[12px] text-muted">{shortId(d.id)}</span>
                <span className="flex items-center gap-1.5 text-[12px] text-muted">
                  <StatusDot tone={d.hostConnected ? 'ok' : 'neutral'} /> Display {d.hostConnected ? 'connected' : 'not connected'}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>

      {detail && selected === detail.device.id ? (
        <DeviceDetail detail={detail} clock={clock} reload={loadDetail} />
      ) : (
        <Panel title="Unit">
          <p className="text-sm text-muted">Select a unit.</p>
        </Panel>
      )}
    </div>
  );
}

function DeviceDetail({ detail, clock, reload }: { detail: Detail; clock: number; reload: () => Promise<void> }) {
  const d = detail.device;
  const latest = detail.telemetry[0] ?? null;
  const serverSkew = Date.parse(detail.serverTime) - clock;
  const since = (iso: string | null) => (iso ? agoText(clock + serverSkew - Date.parse(iso)) : 'never');

  return (
    <div className="flex min-w-0 flex-col gap-4">
      <Panel
        title={d.label}
        actions={
          <a href={`/display/${d.id}`} target="_blank" rel="noreferrer" className="text-sm font-medium text-ink underline underline-offset-4">
            Open display ↗
          </a>
        }
      >
        <dl className="grid grid-cols-2 gap-x-6 gap-y-4 md:grid-cols-4">
          <KeyValue label="Device ID" mono>
            {d.id}
          </KeyValue>
          <KeyValue label="Peripheral status">
            <span className="flex items-center gap-1.5" data-testid="peripheral-status">
              <StatusDot tone={STATUS_TONE[d.status] ?? 'neutral'} />
              {d.status}
            </span>
          </KeyValue>
          <KeyValue label="Peripheral last seen">{since(d.lastSeenAt)}</KeyValue>
          <KeyValue label="Firmware">{d.firmwareVersion ?? '—'}</KeyValue>
          <KeyValue label="Display host">
            <span className="flex items-center gap-1.5">
              <StatusDot tone={d.hostConnected ? 'ok' : 'neutral'} />
              {d.hostConnected ? 'Connected' : 'Not connected'}
            </span>
          </KeyValue>
          <KeyValue label="Host last seen">{since(d.hostLastSeenAt)}</KeyValue>
          <KeyValue label="Host version">{d.hostVersion ?? '—'}</KeyValue>
          <KeyValue label="Brightness mode">{d.brightnessMode}</KeyValue>
          <KeyValue label="Active trip" mono>
            {detail.activeTrip ? `${shortId(detail.activeTrip.id)} · ${detail.activeTrip.status}` : '—'}
          </KeyValue>
          <KeyValue label="Offline after">{Math.round(detail.staleAfterMs / 1000)} s without heartbeat</KeyValue>
        </dl>
        {!d.hostConnected && (
          <p className="mt-4 text-[13px] text-muted">
            Peripheral data is relayed by the display host. Open this unit&apos;s driver display to bring the mock peripheral online.
          </p>
        )}
      </Panel>

      <div className="grid gap-4 xl:grid-cols-2">
        <Panel title="Telemetry" actions={latest && <span className="text-[12px] text-muted">received {since(latest.receivedAt)}</span>}>
          {!latest ? (
            <p className="text-sm text-muted">No telemetry received yet.</p>
          ) : (
            <>
              <dl className="grid grid-cols-2 gap-4 md:grid-cols-4">
                <Metric label="Ambient light" value={latest.ambientLightLux} unit="lux" />
                <Metric label="Supply voltage" value={latest.supplyVoltageV} unit="V" />
                <Metric label="Link RSSI" value={latest.connectionRssiDbm} unit="dBm" />
                <div className="flex flex-col gap-0.5">
                  <dt className="text-[12px] text-muted">Battery</dt>
                  <dd className="text-sm text-muted">{latest.batteryPercent === null ? 'Not reported (no fuel gauge)' : `${latest.batteryPercent}%`}</dd>
                </div>
              </dl>
              <table className="mt-4 w-full text-left text-[12px] tabular">
                <thead className="text-muted">
                  <tr className="border-b border-line">
                    <th className="py-1.5 font-medium">Recorded</th>
                    <th className="py-1.5 font-medium">Lux</th>
                    <th className="py-1.5 font-medium">Volts</th>
                    <th className="py-1.5 font-medium">RSSI</th>
                  </tr>
                </thead>
                <tbody>
                  {detail.telemetry.slice(0, 6).map((t) => (
                    <tr key={t.recordedAt + t.receivedAt} className="border-b border-line last:border-0">
                      <td className="py-1.5 font-mono">{timeWithSeconds(t.recordedAt)}</td>
                      <td className="py-1.5">{t.ambientLightLux ?? '—'}</td>
                      <td className="py-1.5">{t.supplyVoltageV ?? '—'}</td>
                      <td className="py-1.5">{t.connectionRssiDbm ?? '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </>
          )}
        </Panel>

        <SimulationControls device={d} reload={reload} />
      </div>

      <CommandPanel deviceId={d.id} commands={detail.commands} current={d.brightnessMode} reload={reload} />
      <EventLog deviceId={d.id} />
      <DangerZone deviceId={d.id} reload={reload} />
    </div>
  );
}

function Metric({ label, value, unit }: { label: string; value: number | null; unit: string }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-[12px] text-muted">{label}</dt>
      <dd className="text-xl font-semibold text-ink tabular">
        {value ?? '—'}
        {value !== null && <span className="ml-1 text-sm font-normal text-muted">{unit}</span>}
      </dd>
    </div>
  );
}

function SimulationControls({ device, reload }: { device: DeviceRow; reload: () => Promise<void> }) {
  const [lux, setLux] = useState(device.mockConfig.ambientLux);
  const [boundLux, setBoundLux] = useState(device.mockConfig.ambientLux);
  if (device.mockConfig.ambientLux !== boundLux) {
    setBoundLux(device.mockConfig.ambientLux);
    setLux(device.mockConfig.ambientLux);
  }
  const patch = async (body: Record<string, unknown>) => {
    await api(`/api/devices/${device.id}/mock`, { method: 'PATCH', body });
    await reload();
  };
  return (
    <Panel title="Mock peripheral" actions={<Tag tone="warn">Simulation</Tag>}>
      <div className="flex flex-col gap-5">
        <div>
          <p className="text-sm font-medium text-ink">Peripheral link</p>
          <p className="mt-0.5 text-[12px] text-muted">Simulates the BLE link between the display host and the ESP32.</p>
          <div className="mt-2">
            <Segmented
              label="Peripheral link"
              value={device.mockConfig.peripheralLinked ? 'up' : 'down'}
              onChange={(v) => void patch({ peripheralLinked: v === 'up' })}
              options={[
                { value: 'up', label: 'Connected' },
                { value: 'down', label: 'Disconnected' },
              ]}
            />
          </div>
        </div>
        <div>
          <Field label={`Ambient light: ${lux} lux`} htmlFor="lux">
            <input
              id="lux"
              type="range"
              min={0}
              max={2000}
              step={5}
              value={Math.min(lux, 2000)}
              onChange={(e) => setLux(Number(e.target.value))}
              onPointerUp={() => void patch({ ambientLux: lux })}
              onKeyUp={() => void patch({ ambientLux: lux })}
              className="w-full accent-[#111]"
            />
          </Field>
          <div className="mt-2 flex flex-wrap gap-2">
            {LUX_PRESETS.map((p) => (
              <Button key={p.label} size="sm" onClick={() => void patch({ ambientLux: p.lux })}>
                {p.label} · {p.lux}
              </Button>
            ))}
          </div>
          <p className="mt-2 text-[12px] text-muted">In AUTO brightness mode the display switches to night below 40 lux and back to day above 120 lux.</p>
        </div>
      </div>
    </Panel>
  );
}

function CommandPanel({ deviceId, commands, current, reload }: { deviceId: string; commands: DeviceCommand[]; current: BrightnessMode; reload: () => Promise<void> }) {
  const [mode, setMode] = useState<BrightnessMode>(current);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const send = async () => {
    setBusy(true);
    setErr(null);
    const res = await api(`/api/devices/${deviceId}/commands`, { body: { command: 'SET_BRIGHTNESS_MODE', value: mode, commandId: crypto.randomUUID() } });
    setBusy(false);
    if (!res.ok) setErr(res.error?.message ?? 'Command failed');
    await reload();
  };
  return (
    <Panel title="Brightness command">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented label="Brightness mode" value={mode} onChange={setMode} options={['DAY', 'NIGHT', 'AUTO'].map((m) => ({ value: m as BrightnessMode, label: m }))} />
        <Button variant="primary" onClick={send} disabled={busy} data-testid="send-command">
          {busy ? 'Sending…' : 'Send SET_BRIGHTNESS_MODE'}
        </Button>
        <span className="text-[12px] text-muted">Times out after 8 s without acknowledgement.</span>
      </div>
      {err && <div className="mt-3"><Notice tone="danger" title={err} /></div>}
      {commands.length > 0 && (
        <table className="mt-4 w-full text-left text-[13px]" data-testid="command-table">
          <thead className="text-[12px] text-muted">
            <tr className="border-b border-line">
              <th className="py-1.5 font-medium">Sent</th>
              <th className="py-1.5 font-medium">Command</th>
              <th className="py-1.5 font-medium">Status</th>
              <th className="py-1.5 font-medium">Round trip</th>
            </tr>
          </thead>
          <tbody>
            {commands.slice(0, 6).map((c) => (
              <tr key={c.id} className="border-b border-line last:border-0">
                <td className="py-2 font-mono text-[12px]">{timeWithSeconds(c.createdAt)}</td>
                <td className="py-2">
                  {c.command} · {c.value}
                </td>
                <td className="py-2">
                  <Tag tone={COMMAND_TONE[c.status]}>{humanize(c.status)}</Tag>
                </td>
                <td className="py-2 tabular text-muted">{c.ackedAt ? `${Date.parse(c.ackedAt) - Date.parse(c.createdAt)} ms` : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Panel>
  );
}

function EventLog({ deviceId }: { deviceId: string }) {
  const [type, setType] = useState('');
  const [tripId, setTripId] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [hideLocations, setHideLocations] = useState(true);
  const [events, setEvents] = useState<TripEventRecord[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const query = new URLSearchParams({ deviceId });
  if (type) query.set('type', type);
  if (/^[0-9a-f-]{36}$/i.test(tripId.trim())) query.set('tripId', tripId.trim());
  if (from) query.set('from', new Date(from).toISOString());
  if (to) query.set('to', new Date(to).toISOString());
  if (hideLocations) query.set('excludeLocations', 'true');
  const qs = query.toString();

  usePolling(
    async () => {
      const res = await api<{ events: TripEventRecord[] }>(`/api/events?${qs}&limit=100`);
      if (res.ok && res.data) {
        setEvents(res.data.events);
        setErr(null);
      } else setErr(res.error?.message ?? 'Could not load events');
    },
    3000,
    qs,
  );

  return (
    <Panel
      title="Event log"
      actions={
        <a href={`/api/events/export?${qs}`} className="inline-flex h-8 items-center rounded-md border border-line px-3 text-[13px] font-medium hover:border-ink" data-testid="export-csv">
          Export CSV
        </a>
      }
    >
      <div className="grid gap-3 md:grid-cols-[200px_1fr_180px_180px]">
        <Field label="Event type" htmlFor="ev-type">
          <select id="ev-type" className={inputClass} value={type} onChange={(e) => setType(e.target.value)}>
            <option value="">All types</option>
            {EVENT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </Field>
        <Field label="Trip ID" htmlFor="ev-trip">
          <input id="ev-trip" className={inputClass} placeholder="Full trip UUID" value={tripId} onChange={(e) => setTripId(e.target.value)} />
        </Field>
        <Field label="From" htmlFor="ev-from">
          <input id="ev-from" type="datetime-local" className={inputClass} value={from} onChange={(e) => setFrom(e.target.value)} />
        </Field>
        <Field label="To" htmlFor="ev-to">
          <input id="ev-to" type="datetime-local" className={inputClass} value={to} onChange={(e) => setTo(e.target.value)} />
        </Field>
      </div>
      <label className="mt-3 flex items-center gap-2 text-[13px] text-muted">
        <input type="checkbox" checked={hideLocations} onChange={(e) => setHideLocations(e.target.checked)} className="accent-[#111]" />
        Hide location updates
      </label>
      {err && <div className="mt-3"><Notice tone="danger" title={err} /></div>}
      <div className="mt-3 max-h-[420px] overflow-auto border-t border-line">
        <table className="w-full text-left text-[13px]">
          <thead className="sticky top-0 bg-white text-[12px] text-muted">
            <tr className="border-b border-line">
              <th className="py-1.5 pr-3 font-medium">Time</th>
              <th className="py-1.5 pr-3 font-medium">Event</th>
              <th className="py-1.5 pr-3 font-medium">Source</th>
              <th className="py-1.5 pr-3 font-medium">Trip</th>
              <th className="py-1.5 font-medium">Payload</th>
            </tr>
          </thead>
          <tbody>
            {events.map((e) => (
              <tr key={e.id} className="border-b border-line align-top last:border-0">
                <td className="py-1.5 pr-3 font-mono text-[12px] whitespace-nowrap">{timeWithSeconds(e.occurredAt)}</td>
                <td className="py-1.5 pr-3 font-medium whitespace-nowrap">{e.eventType}</td>
                <td className="py-1.5 pr-3 text-muted">{e.source}</td>
                <td className="py-1.5 pr-3 font-mono text-[12px] text-muted">{e.tripId ? shortId(e.tripId) : '—'}</td>
                <td className="max-w-[420px] truncate py-1.5 font-mono text-[12px] text-muted" title={JSON.stringify(e.payload)}>
                  {JSON.stringify(e.payload)}
                </td>
              </tr>
            ))}
            {!events.length && (
              <tr>
                <td colSpan={5} className="py-6 text-center text-muted">
                  No events match these filters.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}

function DangerZone({ deviceId, reload }: { deviceId: string; reload: () => Promise<void> }) {
  const [confirming, setConfirming] = useState(false);
  const [result, setResult] = useState<string | null>(null);
  return (
    <Panel title="Test data">
      <p className="text-sm text-muted">Deletes every trip, event, telemetry reading and command recorded for this unit. The unit itself is kept.</p>
      <div className="mt-3 flex items-center gap-2">
        {confirming ? (
          <>
            <Button
              variant="danger"
              onClick={async () => {
                const res = await api<{ deleted: Record<string, number> }>(`/api/devices/${deviceId}/data`, { method: 'DELETE' });
                setConfirming(false);
                setResult(res.ok && res.data ? `Deleted ${res.data.deleted.trips} trips, ${res.data.deleted.events} events, ${res.data.deleted.telemetry} readings.` : (res.error?.message ?? 'Delete failed'));
                await reload();
              }}
            >
              Confirm delete
            </Button>
            <Button variant="ghost" onClick={() => setConfirming(false)}>
              Cancel
            </Button>
          </>
        ) : (
          <Button variant="danger" onClick={() => setConfirming(true)}>
            Delete test data…
          </Button>
        )}
        {result && <span className="text-[13px] text-muted">{result}</span>}
      </div>
    </Panel>
  );
}
