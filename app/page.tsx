import Link from 'next/link';
import { Wordmark } from '@/components/ui/operator-shell';
import { Tag } from '@/components/ui/primitives';
import { runtimeSummary } from '@/lib/config';

export const dynamic = 'force-dynamic';

const DEMO_DEVICE = '00000000-0000-0000-0000-000000000001';

const ENTRIES = [
  {
    href: '/simulator',
    title: 'Trip simulator',
    body: 'Create seeded or manual trips, request a route, replay simulated GPS and drive every trip state.',
  },
  {
    href: `/display/${DEMO_DEVICE}`,
    title: 'Driver display',
    body: 'The product: a landscape, glanceable navigation screen for a dedicated in-vehicle unit.',
  },
  {
    href: '/devices',
    title: 'Device console',
    body: 'Mock peripheral status, telemetry, brightness commands, simulation controls and the event log.',
  },
  {
    href: '/tests',
    title: 'Test results',
    body: 'Measured reliability against the POC targets: latency, route success, reconnects, stale-state indication.',
  },
];

export default function HomePage() {
  const env = runtimeSummary();
  return (
    <div className="min-h-dvh bg-white">
      <header className="border-b border-line">
        <div className="mx-auto flex h-14 max-w-[1100px] items-center justify-between px-4 md:px-6">
          <Wordmark />
          <Tag tone="warn">Demo · simulated data</Tag>
        </div>
      </header>

      <main className="mx-auto max-w-[1100px] px-4 py-12 md:px-6 md:py-16">
        <section className="max-w-3xl">
          <p className="text-[13px] font-semibold tracking-[0.08em] text-muted uppercase">Technical POC · v0.1</p>
          <h1 className="mt-3 text-4xl leading-[1.1] font-semibold tracking-tight text-ink md:text-5xl">
            Active-trip navigation, separated from the driver&apos;s phone.
          </h1>
          <p className="mt-5 text-lg leading-relaxed text-muted">
            A dedicated, glanceable display that turns an active ride into clear turn-by-turn guidance — and says so plainly when
            its data is stale. This proof of concept uses simulated trips only. It is not an Uber or Ola integration, not a
            production navigation system, and makes no safety claims.
          </p>
        </section>

        <nav aria-label="POC surfaces" className="mt-12 grid gap-px overflow-hidden rounded-md border border-line bg-line sm:grid-cols-2">
          {ENTRIES.map((e) => (
            <Link key={e.href} href={e.href} className="group flex flex-col gap-2 bg-white p-6 transition-colors hover:bg-subtle">
              <span className="flex items-center justify-between text-lg font-semibold text-ink">
                {e.title}
                <span aria-hidden className="text-muted transition-transform group-hover:translate-x-0.5">
                  →
                </span>
              </span>
              <span className="text-sm leading-relaxed text-muted">{e.body}</span>
            </Link>
          ))}
        </nav>

        <section className="mt-12 grid gap-10 md:grid-cols-2">
          <div>
            <h2 className="text-[13px] font-semibold tracking-[0.08em] text-ink uppercase">This environment</h2>
            <dl className="mt-4 divide-y divide-line border-y border-line text-sm">
              <EnvRow label="Routing" value={env.routeProviderLabel} warn={!env.routeProviderReady || env.routeProvider !== 'mapbox'} />
              <EnvRow
                label="Map renderer"
                value={env.mapRenderer === 'mapbox-gl' ? 'Mapbox GL JS' : 'Schematic (no basemap; set NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN)'}
                warn={env.mapRenderer !== 'mapbox-gl'}
              />
              <EnvRow label="Database" value={env.database === 'postgres' ? 'Postgres (DATABASE_URL)' : 'Embedded PGlite (local only)'} />
              <EnvRow label="Realtime" value="Server-Sent Events" />
              <EnvRow
                label="Operator access"
                value={env.authMode === 'passcode' ? 'Passcode required' : env.authMode === 'open' ? 'Open (local development)' : 'Locked — configuration missing'}
                warn={env.authMode !== 'passcode'}
              />
              <EnvRow label="Trip sources" value="Simulator, manual entry · Uber / Ola disabled (no authorised access)" />
              <EnvRow label="Peripheral" value="Mock ESP32 transport (BLE in v0.2)" />
            </dl>
          </div>
          <div>
            <h2 className="text-[13px] font-semibold tracking-[0.08em] text-ink uppercase">Limitations</h2>
            <ul className="mt-4 flex flex-col gap-2.5 text-sm leading-relaxed text-muted">
              <li>All trips and positions are simulated. There is no live provider connection.</li>
              <li>ETAs are the route service&apos;s estimate; there is no live traffic.</li>
              <li>No rerouting and no offline routing. After disconnection only the last downloaded route is shown, marked stale.</li>
              <li>A browser cannot replace a native navigation SDK for a real driving pilot (planned for v0.3).</li>
              <li>The driver&apos;s phone must remain an independent navigation fallback during any test.</li>
              <li>No accident-reduction or automotive-certification claims are made.</li>
            </ul>
          </div>
        </section>
      </main>
    </div>
  );
}

function EnvRow({ label, value, warn }: { label: string; value: string; warn?: boolean }) {
  return (
    <div className="flex gap-4 py-2.5">
      <dt className="w-32 shrink-0 text-muted">{label}</dt>
      <dd className={warn ? 'text-warn-ink' : 'text-ink'}>{value}</dd>
    </div>
  );
}
