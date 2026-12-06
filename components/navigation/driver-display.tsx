'use client';

import { useState, type ReactNode } from 'react';
import { resolveTheme } from '@/domain/devices/brightness';
import type { DisplayTheme } from '@/domain/devices/device.types';
import { GPS_STALE_AFTER_MS, type DisplayPhase, type DisplayState } from '@/domain/display/display-state';
import type { NormalizedRoute } from '@/domain/navigation/route.types';
import { useDisplayConnection, type ConnectionStatus } from '@/lib/client/use-display-connection';
import { useDisplayHost } from '@/lib/client/use-display-host';
import { useTripRoute } from '@/lib/client/use-trip-route';
import { clockText, distanceText, durationText, formatDistance, humanize, timeWithSeconds } from '@/lib/format';
import { ManeuverIcon } from './maneuver-icon';
import { RouteMap } from './route-map';

type Tone = 'ok' | 'warn' | 'danger' | 'neutral';
const TONE_COLOR: Record<Tone, string> = {
  ok: 'var(--d-ok)',
  warn: 'var(--d-warn)',
  danger: 'var(--d-danger)',
  neutral: 'var(--d-muted)',
};

export function DriverDisplay({ deviceId, demoMode }: { deviceId: string; demoMode: boolean }) {
  const conn = useDisplayConnection(deviceId);
  const { state, status, serverNow } = conn;
  const host = useDisplayHost(deviceId, state, status === 'live');

  // Day/night: explicit mode from the device, or AUTO from the peripheral's ambient-light sensor.
  const [theme, setTheme] = useState<DisplayTheme>('NIGHT');
  const resolved = resolveTheme(state?.device.brightnessMode ?? 'AUTO', host.lux, theme);
  if (resolved !== theme) setTheme(resolved);

  const [dismissedTrip, setDismissedTrip] = useState<string | null>(null);
  const { route } = useTripRoute(state?.routeRef?.tripId ?? null);

  let phase: DisplayPhase = state?.phase ?? 'IDLE';
  const terminal = phase === 'COMPLETED' || phase === 'CANCELLED' || phase === 'ERROR';
  if (terminal && state && (Date.parse(state.holdUntil ?? '') <= serverNow || dismissedTrip === state.trip?.id)) phase = 'IDLE';

  return (
    <div
      className="display-root relative flex h-dvh w-full flex-col overflow-hidden select-none"
      data-theme={theme}
      data-phase={phase}
      data-connection={status}
    >
      {conn.fatal ? (
        <FatalScreen status={conn.fatal.status} message={conn.fatal.message} deviceId={deviceId} />
      ) : !state ? (
        <CenterMessage title="Connecting" subtitle="Contacting the navigation service…" />
      ) : (
        <>
          <StatusStrip state={state} phase={phase} status={status} serverNow={serverNow} peripheral={host.peripheralState} />
          <main className="relative min-h-0 flex-1">
            {phase === 'IDLE' && <IdleScreen state={state} status={status} serverNow={serverNow} demoMode={demoMode} />}
            {phase === 'ASSIGNED' && <AssignedScreen state={state} route={route} status={status} />}
            {(phase === 'NAVIGATING' || phase === 'ARRIVED') && (
              <ActiveScreen state={state} route={route} status={status} serverNow={serverNow} lastMessageAt={conn.lastMessageAt} clientNow={conn.now} theme={theme} />
            )}
            {terminal && phase !== 'IDLE' && (
              <TerminalScreen state={state} serverNow={serverNow} demoMode={demoMode} onDismiss={() => setDismissedTrip(state.trip?.id ?? null)} />
            )}
          </main>
        </>
      )}
      <div className="absolute inset-0 z-50 hidden flex-col items-center justify-center gap-3 bg-[var(--d-bg)] p-8 text-center portrait:flex">
        <p className="text-3xl font-semibold">Rotate to landscape</p>
        <p className="text-lg text-[var(--d-muted)]">The driver display is designed for a landscape mount.</p>
      </div>
    </div>
  );
}

// ─── Status strip ─────────────────────────────────────────────────────────

function Indicator({ tone, label, testId }: { tone: Tone; label: string; testId?: string }) {
  return (
    <span className="flex items-center gap-2 text-[13px] font-semibold tracking-[0.06em] uppercase" data-testid={testId} data-tone={tone}>
      <span className="size-2.5 rounded-full" style={{ background: TONE_COLOR[tone] }} aria-hidden />
      <span style={{ color: tone === 'neutral' ? 'var(--d-muted)' : tone === 'ok' ? 'var(--d-text)' : TONE_COLOR[tone] }}>{label}</span>
    </span>
  );
}

function StatusStrip({
  state,
  phase,
  status,
  serverNow,
  peripheral,
}: {
  state: DisplayState;
  phase: DisplayPhase;
  status: ConnectionStatus;
  serverNow: number;
  peripheral: string;
}) {
  const gps = gpsStatus(state, phase, serverNow);
  const link: [Tone, string] =
    status === 'live' ? ['ok', 'Live'] : status === 'lost' ? ['danger', 'Connection lost'] : ['neutral', 'Connecting'];
  const unit: [Tone, string] =
    state.device.peripheralStatus === 'ONLINE' && peripheral === 'connected'
      ? ['ok', 'Unit']
      : state.device.peripheralStatus === 'UNKNOWN' && peripheral !== 'connected'
        ? ['neutral', 'Unit —']
        : ['warn', 'Unit offline'];
  const phaseLabel = phase === 'NAVIGATING' && state.trip?.paused ? 'Paused (simulation)' : humanize(phase);

  return (
    <header className="flex h-14 shrink-0 items-center gap-5 border-b border-[var(--d-line)] px-6">
      <span className="text-[13px] font-semibold tracking-[0.08em] uppercase" data-testid="phase-label">
        {phaseLabel}
      </span>
      {state.trip?.simulated && phase !== 'IDLE' && (
        <span
          className="rounded-sm border border-[var(--d-line)] px-2 py-0.5 text-[11px] font-semibold tracking-[0.08em] text-[var(--d-muted)] uppercase"
          data-testid="simulated-label"
        >
          Simulated trip
        </span>
      )}
      <div className="ml-auto flex items-center gap-5">
        {gps && <Indicator tone={gps[0]} label={gps[1]} testId="gps-indicator" />}
        <Indicator tone={link[0]} label={link[1]} testId="link-indicator" />
        <Indicator tone={unit[0]} label={unit[1]} testId="unit-indicator" />
        <span className="w-14 text-right text-lg font-semibold tabular">{clockText(new Date(serverNow))}</span>
      </div>
    </header>
  );
}

function gpsStatus(state: DisplayState, phase: DisplayPhase, serverNow: number): [Tone, string] | null {
  if (phase !== 'NAVIGATING' && phase !== 'ARRIVED') return null;
  if (state.trip?.paused) return ['neutral', 'GPS held'];
  if (!state.position) return ['warn', 'Waiting for GPS'];
  const age = serverNow - Date.parse(state.position.recordedAt);
  if (age > GPS_STALE_AFTER_MS) return ['danger', `GPS lost ${Math.round(age / 1000)} s`];
  return ['ok', 'GPS'];
}

// ─── Screens ──────────────────────────────────────────────────────────────

function CenterMessage({ title, subtitle, children }: { title: string; subtitle?: ReactNode; children?: ReactNode }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-4xl font-semibold tracking-tight">{title}</p>
      {subtitle && <p className="max-w-xl text-xl text-[var(--d-muted)]">{subtitle}</p>}
      {children}
    </div>
  );
}

function FatalScreen({ status, message, deviceId }: { status: number; message: string; deviceId: string }) {
  if (status === 401) {
    return (
      <CenterMessage title="Sign-in required" subtitle="An operator must sign in on this display while parked.">
        <a href={`/login?next=/display/${deviceId}`} className="mt-4 rounded-md border border-[var(--d-line)] px-5 py-3 text-lg">
          Operator sign-in
        </a>
      </CenterMessage>
    );
  }
  return <CenterMessage title={status === 404 ? 'Unknown device' : 'Display unavailable'} subtitle={message} />;
}

function IdleScreen({ state, status, serverNow, demoMode }: { state: DisplayState; status: ConnectionStatus; serverNow: number; demoMode: boolean }) {
  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center" data-testid="idle-screen">
      <p className="text-[clamp(64px,16vh,120px)] leading-none font-semibold tracking-tight tabular">{clockText(new Date(serverNow))}</p>
      <p className="text-3xl font-medium">No active trip</p>
      <p className="text-lg text-[var(--d-muted)]">
        {status === 'lost'
          ? 'Not connected — new trips cannot be received.'
          : 'Navigation will appear here when a trip starts.'}
      </p>
      <p className="mt-6 text-sm tracking-[0.06em] text-[var(--d-muted)] uppercase">{state.device.label}</p>
      {demoMode && <FullscreenButton />}
    </div>
  );
}

function FullscreenButton() {
  return (
    <button
      type="button"
      className="absolute right-6 bottom-6 rounded-md border border-[var(--d-line)] px-4 py-2 text-sm text-[var(--d-muted)]"
      onClick={() => {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.().catch(() => undefined);
      }}
    >
      Full screen
    </button>
  );
}

function AssignedScreen({ state, route, status }: { state: DisplayState; route: NormalizedRoute | null; status: ConnectionStatus }) {
  const trip = state.trip!;
  return (
    <div className="grid h-full grid-cols-[minmax(0,42fr)_minmax(0,58fr)]">
      <section className="flex min-h-0 flex-col gap-6 border-r border-[var(--d-line)] p-8">
        {status === 'lost' && <ConnectionBanner lastMessageAt={null} clientNow={0} />}
        <div>
          <p className="text-sm font-semibold tracking-[0.08em] text-[var(--d-muted)] uppercase">New trip</p>
          <p className="mt-2 text-[clamp(32px,6vh,48px)] leading-tight font-semibold" data-testid="assigned-title">
            Trip assigned
          </p>
          <p className="mt-1 text-xl text-[var(--d-muted)]">Waiting for the trip to start</p>
        </div>
        <dl className="flex flex-col gap-4 text-xl">
          <div>
            <dt className="text-sm tracking-[0.06em] text-[var(--d-muted)] uppercase">Pickup</dt>
            <dd className="mt-1 font-medium">{trip.pickup.label ?? `${trip.pickup.lat.toFixed(4)}, ${trip.pickup.lng.toFixed(4)}`}</dd>
          </div>
          <div>
            <dt className="text-sm tracking-[0.06em] text-[var(--d-muted)] uppercase">Destination</dt>
            <dd className="mt-1 font-medium">{trip.dropoff.label ?? `${trip.dropoff.lat.toFixed(4)}, ${trip.dropoff.lng.toFixed(4)}`}</dd>
          </div>
        </dl>
        <p className="mt-auto text-2xl font-semibold tabular">
          {distanceText(trip.distanceM)} <span className="text-[var(--d-muted)]">·</span> {durationText(trip.durationS)}
          <span className="ml-2 text-base font-normal text-[var(--d-muted)]">route estimate</span>
        </p>
      </section>
      {route ? (
        <RouteMap className="h-full w-full" geometry={route.geometry} position={null} mode="overview" />
      ) : (
        <MapPlaceholder />
      )}
    </div>
  );
}

function MapPlaceholder() {
  return <div className="flex h-full items-center justify-center text-lg text-[var(--d-muted)]">Loading route…</div>;
}

function ConnectionBanner({ lastMessageAt, clientNow }: { lastMessageAt: number | null; clientNow: number }) {
  return (
    <div role="alert" className="rounded-md border-l-4 border-[var(--d-warn)] bg-[var(--d-warn-bg)] px-4 py-3" data-testid="stale-banner">
      <p className="text-lg font-bold tracking-[0.04em] text-[var(--d-warn)] uppercase">Connection lost</p>
      <p className="mt-0.5 text-base font-medium">
        Route data may be stale
        {lastMessageAt ? ` · last update ${timeWithSeconds(new Date(lastMessageAt))} (${Math.max(0, Math.round((clientNow - lastMessageAt) / 1000))} s ago)` : ''}
      </p>
      <p className="text-sm text-[var(--d-muted)]">No live traffic or rerouting. Use phone navigation if unsure.</p>
    </div>
  );
}

function GpsBanner({ ageS }: { ageS: number | null }) {
  return (
    <div role="alert" className="rounded-md border-l-4 border-[var(--d-warn)] bg-[var(--d-warn-bg)] px-4 py-3" data-testid="gps-banner">
      <p className="text-lg font-bold tracking-[0.04em] text-[var(--d-warn)] uppercase">GPS signal lost</p>
      <p className="mt-0.5 text-base font-medium">
        {ageS === null ? 'No position received yet.' : `Position last updated ${ageS} s ago. Distances may be wrong.`}
      </p>
    </div>
  );
}

function ActiveScreen({
  state,
  route,
  status,
  serverNow,
  lastMessageAt,
  clientNow,
  theme,
}: {
  state: DisplayState;
  route: NormalizedRoute | null;
  status: ConnectionStatus;
  serverNow: number;
  lastMessageAt: number | null;
  clientNow: number;
  theme: DisplayTheme;
}) {
  const trip = state.trip!;
  const p = state.progress;
  const arrived = state.phase === 'ARRIVED';
  const gpsAge = state.position ? serverNow - Date.parse(state.position.recordedAt) : null;
  const connectionLost = status === 'lost';
  const gpsStale = !arrived && !trip.paused && (gpsAge === null || gpsAge > GPS_STALE_AFTER_MS);
  const stale = connectionLost || (gpsStale && gpsAge !== null);
  const next = p?.next ?? null;
  const then = p?.then ?? null;
  const showThen = !!(next && then && !stale && then.distanceM - next.distanceM < 400 && next.maneuverType !== 'arrive');
  const dist = formatDistance(next?.distanceM);
  const destination = trip.dropoff.label ?? 'Destination';
  const nextLocation = route && next ? (route.steps[next.stepIndex]?.location ?? null) : null;

  return (
    <div className="grid h-full grid-cols-[minmax(0,42fr)_minmax(0,58fr)]">
      <section className="flex min-h-0 flex-col gap-5 border-r border-[var(--d-line)] p-7" data-testid="guidance-panel" data-stale={stale}>
        {connectionLost && <ConnectionBanner lastMessageAt={lastMessageAt} clientNow={clientNow} />}
        {!connectionLost && gpsStale && <GpsBanner ageS={gpsAge === null ? null : Math.round(gpsAge / 1000)} />}
        {!stale && p?.offRoute && !arrived && (
          <div role="alert" className="rounded-md border-l-4 border-[var(--d-warn)] bg-[var(--d-warn-bg)] px-4 py-3 text-base font-medium">
            Off route · rerouting is not available in this POC
          </div>
        )}

        {arrived ? (
          <div className="flex flex-col gap-3" data-testid="arrived-panel">
            <ManeuverIcon type="arrive" modifier={null} size={110} />
            <p className="text-[clamp(36px,7vh,56px)] leading-tight font-semibold">You have arrived</p>
            <p className="text-2xl">{destination}</p>
            <p className="text-lg text-[var(--d-muted)]">The trip will be ended from the operator console.</p>
          </div>
        ) : next ? (
          <div className={stale ? 'opacity-45' : undefined} data-testid="next-maneuver">
            {stale && <p className="mb-2 text-sm font-bold tracking-[0.08em] text-[var(--d-muted)] uppercase">Last known</p>}
            <div className="flex items-center gap-5">
              <ManeuverIcon type={next.maneuverType} modifier={next.modifier} exit={next.exit} size={128} className="shrink-0" title={next.instruction} />
              <p className="text-[clamp(56px,11vh,96px)] leading-none font-bold tracking-tight tabular" data-testid="maneuver-distance">
                {dist.value}
                <span className="ml-2 text-[0.45em] font-semibold text-[var(--d-muted)]">{dist.unit}</span>
              </p>
            </div>
            <p className="mt-4 line-clamp-2 text-[clamp(24px,4.4vh,36px)] leading-tight font-semibold" data-testid="maneuver-instruction">
              {next.instruction}
            </p>
          </div>
        ) : (
          <div data-testid="waiting-gps">
            <p className="text-[clamp(32px,6vh,44px)] font-semibold">Waiting for GPS</p>
            <p className="mt-2 text-xl text-[var(--d-muted)]">Guidance starts when the first position arrives.</p>
          </div>
        )}

        {showThen && then && (
          <div className="flex items-center gap-3 rounded-md bg-[var(--d-surface)] px-4 py-3 text-xl" data-testid="then-maneuver">
            <span className="text-base font-semibold tracking-[0.06em] text-[var(--d-muted)] uppercase">Then</span>
            <ManeuverIcon type={then.maneuverType} modifier={then.modifier} exit={then.exit} size={36} />
            <span className="truncate">{then.roadName ?? then.instruction}</span>
          </div>
        )}

        <div className="mt-auto border-t border-[var(--d-line)] pt-5" data-testid="trip-summary">
          {!arrived && (
            <div className="flex items-baseline gap-4">
              {stale || !p ? (
                <p className="text-3xl font-semibold text-[var(--d-muted)]">ETA unavailable</p>
              ) : (
                <>
                  <p className="text-[clamp(30px,5.5vh,44px)] leading-none font-semibold tabular" data-testid="eta">
                    {clockText(new Date(serverNow + p.remainingDurationS * 1000))}
                  </p>
                  <p className="text-xl text-[var(--d-muted)] tabular">
                    {durationText(p.remainingDurationS)} · {distanceText(p.remainingDistanceM)}
                  </p>
                </>
              )}
            </div>
          )}
          <p className="mt-2 truncate text-xl" data-testid="destination">
            <span className="text-[var(--d-muted)]">To </span>
            {destination}
          </p>
          {!arrived && !stale && p && <p className="mt-1 text-sm text-[var(--d-muted)]">Route estimate · no live traffic</p>}
        </div>
      </section>

      {route ? (
        <RouteMap
          className="h-full w-full"
          geometry={route.geometry}
          position={state.position ? { lat: state.position.lat, lng: state.position.lng, headingDeg: state.position.headingDeg } : null}
          alongM={p?.alongM ?? null}
          nextManeuver={arrived ? null : nextLocation}
          mode={state.position && !arrived ? 'follow' : 'overview'}
          stale={stale}
          theme={theme}
        />
      ) : (
        <MapPlaceholder />
      )}
    </div>
  );
}

function TerminalScreen({ state, serverNow, demoMode, onDismiss }: { state: DisplayState; serverNow: number; demoMode: boolean; onDismiss: () => void }) {
  const trip = state.trip!;
  const secondsLeft = Math.max(0, Math.ceil((Date.parse(state.holdUntil ?? '') - serverNow) / 1000));
  const copy = {
    COMPLETED: { title: 'Trip completed', icon: 'check' as const, sub: trip.dropoff.label ?? 'Destination reached' },
    CANCELLED: { title: 'Trip cancelled', icon: 'cross' as const, sub: cancelReason(trip.endReason) },
    ERROR: { title: 'Trip ended', icon: 'alert' as const, sub: trip.endReason && trip.endReason !== 'ERROR' ? trip.endReason : 'The trip was stopped because of an error.' },
  }[state.phase as 'COMPLETED' | 'CANCELLED' | 'ERROR'];

  return (
    <div className="flex h-full flex-col items-center justify-center gap-4 p-8 text-center" data-testid={`terminal-${state.phase.toLowerCase()}`}>
      <StatusGlyph kind={copy.icon} />
      <p className="text-[clamp(40px,8vh,64px)] leading-tight font-semibold">{copy.title}</p>
      <p className="max-w-2xl text-2xl">{copy.sub}</p>
      <p className="text-lg text-[var(--d-muted)]">Navigation cleared · returning to idle in {secondsLeft} s</p>
      {demoMode && (
        <button type="button" onClick={onDismiss} className="mt-6 rounded-md border border-[var(--d-line)] px-6 py-3 text-lg">
          Return to idle
        </button>
      )}
    </div>
  );
}

function cancelReason(reason: string | null): string {
  if (!reason || reason === 'CANCELLED' || reason === 'CANCELLED_BY_OPERATOR') return 'The trip was cancelled.';
  if (reason === 'REPLACED') return 'The trip was replaced by a new trip.';
  return reason;
}

function StatusGlyph({ kind }: { kind: 'check' | 'cross' | 'alert' }) {
  const color = kind === 'check' ? 'var(--d-ok)' : kind === 'cross' ? 'var(--d-text)' : 'var(--d-warn)';
  return (
    <svg viewBox="0 0 48 48" width={96} height={96} aria-hidden>
      <circle cx="24" cy="24" r="21" fill="none" stroke={color} strokeWidth="3.5" />
      {kind === 'check' && <path d="M14 24.5l7 7 13-14" fill="none" stroke={color} strokeWidth="4.5" strokeLinecap="round" strokeLinejoin="round" />}
      {kind === 'cross' && <path d="M16 16l16 16M32 16L16 32" stroke={color} strokeWidth="4.5" strokeLinecap="round" />}
      {kind === 'alert' && (
        <>
          <path d="M24 13v14" stroke={color} strokeWidth="4.5" strokeLinecap="round" />
          <circle cx="24" cy="34" r="2.6" fill={color} />
        </>
      )}
    </svg>
  );
}
