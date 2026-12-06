import { requireRole } from '@/lib/auth/guard';
import { getDb } from '@/lib/database/db';
import { getDevice, getStateVersion } from '@/lib/database/repositories';
import { handler, parseId } from '@/lib/http/api';
import { subscribeDevice } from '@/lib/realtime/bus';
import { assertReachable, outageActive, reconcileDevice, requireDevice } from '@/lib/services/device-service';
import { getDisplayState } from '@/lib/services/display-service';

export const dynamic = 'force-dynamic';
/** Streams are closed before the platform limit; EventSource reconnects automatically. */
export const maxDuration = 60;
const STREAM_LIFETIME_MS = 50_000;
const POLL_MS = 1_000;
const PING_MS = 3_000;

type Ctx = { params: Promise<{ deviceId: string }> };

/**
 * Server-Sent Events: `state` (full display state) whenever devices.state_version changes, and
 * `ping` every 3 s so the display can detect a silent connection. The in-process bus gives
 * near-instant pushes; the 1 s version poll keeps multi-instance deployments correct.
 */
export const GET = handler(async (req: Request, ctx: Ctx) => {
  await requireRole(req, 'DEVICE');
  const deviceId = parseId((await ctx.params).deviceId, 'deviceId');
  const db = await getDb();
  assertReachable(await requireDevice(db, deviceId));

  const encoder = new TextEncoder();
  let cleanup = () => {};

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      let closed = false;
      let lastVersion = -1;
      let checking = false;
      let pending = false;

      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          close();
        }
      };

      const close = () => {
        if (closed) return;
        closed = true;
        cleanup();
        try {
          controller.close();
        } catch {
          /* already closed */
        }
      };

      const check = async () => {
        if (closed) return;
        if (checking) {
          pending = true;
          return;
        }
        checking = true;
        try {
          const device = await getDevice(db, deviceId);
          if (!device) return close();
          if (outageActive(device)) {
            // Simulated outage: drop the connection; reconnect attempts get 503 until it ends.
            send('outage', { until: device.mockConfig.networkOutageUntil });
            return close();
          }
          await reconcileDevice(db, device);
          const version = await getStateVersion(db, deviceId);
          if (version !== lastVersion) {
            const state = await getDisplayState(deviceId);
            lastVersion = state.stateVersion;
            send('state', state);
          }
        } catch (err) {
          console.error('[sse] check failed', err);
        } finally {
          checking = false;
          if (pending && !closed) {
            pending = false;
            void check();
          }
        }
      };

      controller.enqueue(encoder.encode(`retry: 2000\n\n`));
      void check();
      const unsubscribe = subscribeDevice(deviceId, () => void check());
      const poll = setInterval(() => void check(), POLL_MS);
      const ping = setInterval(() => send('ping', { serverTime: new Date().toISOString() }), PING_MS);
      const lifetime = setTimeout(close, STREAM_LIFETIME_MS);
      const onAbort = () => close();
      req.signal.addEventListener('abort', onAbort);

      cleanup = () => {
        unsubscribe();
        clearInterval(poll);
        clearInterval(ping);
        clearTimeout(lifetime);
        req.signal.removeEventListener('abort', onAbort);
      };
    },
    cancel() {
      cleanup();
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
});
