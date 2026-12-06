import type { Metadata } from 'next';
import { TestResults } from '@/components/tests/test-results';
import { OperatorShell } from '@/components/ui/operator-shell';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Test results' };

export default function TestsPage() {
  return (
    <OperatorShell
      title="Test results"
      subtitle="Reliability measured from the event log of this environment."
      actions={
        <a href="/api/events/export" className="inline-flex h-10 items-center rounded-md border border-line bg-white px-4 text-sm font-medium hover:border-ink">
          Export all events (CSV)
        </a>
      }
    >
      <TestResults />
    </OperatorShell>
  );
}
