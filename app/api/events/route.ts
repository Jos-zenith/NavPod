import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { listEvents } from '@/lib/database/repositories';
import { handler, json } from '@/lib/http/api';
import { parseEventFilters } from '@/lib/http/event-filters';

export const dynamic = 'force-dynamic';

export const GET = handler(async (req: Request) => {
  await requireRole(req, 'OPERATOR');
  const f = parseEventFilters(req);
  const limit = f.limit ?? 200;
  let events = await listEvents(await getDb(), { ...f, types: f.type, limit: f.excludeLocations === 'true' ? limit * 5 : limit });
  if (f.excludeLocations === 'true') events = events.filter((e) => e.eventType !== 'LOCATION_UPDATED').slice(0, limit);
  return json({ events, nextBeforeSeq: events.length ? events[events.length - 1]!.seq : null });
});
