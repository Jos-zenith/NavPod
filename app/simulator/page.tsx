import type { Metadata } from 'next';
import { TripSimulator } from '@/components/simulator/trip-simulator';
import { OperatorShell } from '@/components/ui/operator-shell';
import { runtimeSummary } from '@/lib/config';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Trip simulator' };

export default function SimulatorPage() {
  const env = runtimeSummary();
  return (
    <OperatorShell
      title="Trip simulator"
      subtitle="Create a simulated trip, request its route, then drive the trip state and GPS feed. Every action is written to the event log."
    >
      <TripSimulator routeProviderLabel={env.routeProviderLabel} />
    </OperatorShell>
  );
}
