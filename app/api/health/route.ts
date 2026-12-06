import { getDb } from '@/lib/database/db';
import { handler, json } from '@/lib/http/api';

export const dynamic = 'force-dynamic';

/** Liveness + database connectivity. Exposes no configuration details. */
export const GET = handler(async () => {
  const started = Date.now();
  try {
    const db = await getDb();
    await db.query('select 1');
    return json({ ok: true, database: 'reachable', latencyMs: Date.now() - started });
  } catch {
    return json({ ok: false, database: 'unreachable' }, 503);
  }
});
