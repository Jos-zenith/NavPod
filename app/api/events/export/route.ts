import { toCsv } from '@/domain/observability/csv';
import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { listEvents } from '@/lib/database/repositories';
import { handler } from '@/lib/http/api';
import { parseEventFilters } from '@/lib/http/event-filters';

export const dynamic = 'force-dynamic';

/** CSV export of the event log, honouring the same filters as GET /api/events. */
export const GET = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const f = parseEventFilters(req);
  let events = await listEvents(await getDb(), { ...f, types: f.type, limit: f.limit ?? 10_000, order: 'asc' });
  if (f.excludeLocations === 'true') events = events.filter((e) => e.eventType !== 'LOCATION_UPDATED');
  const csv = toCsv(
    ['seq', 'event_id', 'occurred_at', 'received_at', 'event_type', 'source', 'trip_id', 'device_id', 'payload_json'],
    events.map((e) => [e.seq, e.id, e.occurredAt, e.receivedAt, e.eventType, e.source, e.tripId, e.deviceId, e.payload]),
  );
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  return new Response(csv, {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="poc-events-${stamp}.csv"`,
      'Cache-Control': 'no-store',
    },
  });
});
