import 'server-only';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  COMMAND_TIMEOUT_MS,
  DEFAULT_DEVICE_STALE_AFTER_MS,
  HOST_STALE_AFTER_MS,
  deriveDeviceStatus,
  type Device,
  type DeviceCommandInput,
  type MockConfig,
  type TelemetryReading,
} from '@/domain/devices/device.types';
import { getDb, type Queryable } from '@/lib/database/db';
import {
  bumpStateVersion,
  getCommand,
  getDevice,
  insertCommand,
  insertEvent,
  insertTelemetry,
  pendingCommands,
  setBrightnessMode,
  setCommandStatus,
  setMockConfig,
  touchHost,
  touchPeripheral,
} from '@/lib/database/repositories';
import { ApiError } from '@/lib/http/api';
import { notifyDevice } from '@/lib/realtime/bus';

export function deviceStaleAfterMs(): number {
  const v = Number(process.env.POC_DEVICE_STALE_AFTER_MS);
  return Number.isFinite(v) && v >= 1000 ? v : DEFAULT_DEVICE_STALE_AFTER_MS;
}

export async function requireDevice(q: Queryable, id: string): Promise<Device> {
  const device = await getDevice(q, id);
  if (!device) {
    await insertEvent(q, {
      tripId: null,
      deviceId: null,
      eventType: 'SECURITY_UNKNOWN_DEVICE',
      source: 'WEB_APP',
      payload: { deviceId: id },
    }).catch(() => undefined);
    throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device does not exist.');
  }
  return device;
}

/**
 * Lazy housekeeping run whenever a device is read: marks stale peripherals OFFLINE, times out
 * unacknowledged commands, and ends expired simulated outages. Each transition is applied with a
 * conditional UPDATE so concurrent readers log it exactly once. Returns true if anything changed.
 */
export async function reconcileDevice(q: Queryable, device: Device, now = Date.now()): Promise<boolean> {
  let changed = false;

  const derived = deriveDeviceStatus(device.lastSeenAt, now, deviceStaleAfterMs());
  if (derived === 'OFFLINE' && device.status !== 'OFFLINE') {
    const rows = await q.query(`update devices set status = 'OFFLINE' where id = $1 and status <> 'OFFLINE' returning id`, [
      device.id,
    ]);
    if (rows.length) {
      await insertEvent(q, {
        tripId: null,
        deviceId: device.id,
        eventType: 'DEVICE_OFFLINE',
        source: 'WEB_APP',
        payload: { reason: 'HEARTBEAT_TIMEOUT', lastSeenAt: device.lastSeenAt, staleAfterMs: deviceStaleAfterMs() },
      });
      changed = true;
    }
  }

  const expired = await q.query<{ id: string; value: string }>(
    `update device_commands set status = 'TIMED_OUT'
     where device_id = $1 and status = 'PENDING' and created_at < now() - ($2::int * interval '1 millisecond')
     returning id, value`,
    [device.id, COMMAND_TIMEOUT_MS],
  );
  for (const c of expired) {
    await insertEvent(q, {
      tripId: null,
      deviceId: device.id,
      eventType: 'COMMAND_TIMED_OUT',
      source: 'WEB_APP',
      payload: { commandId: c.id, command: 'SET_BRIGHTNESS_MODE', value: c.value, timeoutMs: COMMAND_TIMEOUT_MS },
    });
    changed = true;
  }

  const until = device.mockConfig.networkOutageUntil;
  if (until && Date.parse(until) <= now) {
    const rows = await q.query(
      `update devices set mock_config = jsonb_set(mock_config, '{networkOutageUntil}', 'null'::jsonb)
       where id = $1 and mock_config->>'networkOutageUntil' = $2 returning id`,
      [device.id, until],
    );
    if (rows.length) {
      await insertEvent(q, {
        tripId: null,
        deviceId: device.id,
        eventType: 'NETWORK_OUTAGE_ENDED',
        source: 'SIMULATOR',
        payload: { reason: 'EXPIRED', until },
      });
      changed = true;
    }
  }

  if (changed) await bumpStateVersion(q, device.id);
  return changed;
}

export function outageActive(device: Device, now = Date.now()): boolean {
  const until = device.mockConfig.networkOutageUntil;
  return !!until && Date.parse(until) > now;
}

/** Device-facing endpoints refuse traffic during a simulated network outage. */
export function assertReachable(device: Device) {
  if (outageActive(device)) {
    throw new ApiError(503, 'SIMULATED_NETWORK_OUTAGE', 'Simulated network outage in progress for this device.', {
      until: device.mockConfig.networkOutageUntil,
    });
  }
}

export async function recordHostHeartbeat(
  deviceId: string,
  hb: { hostVersion: string; peripheralState: string; online: boolean },
) {
  const db = await getDb();
  const device = await requireDevice(db, deviceId);
  assertReachable(device);
  const wasStale = !device.hostLastSeenAt || Date.now() - Date.parse(device.hostLastSeenAt) > HOST_STALE_AFTER_MS;
  await touchHost(db, deviceId, hb.hostVersion);
  if (wasStale) {
    await insertEvent(db, {
      tripId: null,
      deviceId,
      eventType: 'HOST_CONNECTED',
      source: 'WEB_APP',
      payload: { hostVersion: hb.hostVersion, peripheralState: hb.peripheralState },
    });
  }
  await reconcileDevice(db, (await getDevice(db, deviceId))!);
  return { serverTime: new Date().toISOString(), pendingCommands: await pendingCommands(db, deviceId) };
}

export async function ingestTelemetry(deviceId: string, reading: TelemetryReading) {
  const db = await getDb();
  const device = await requireDevice(db, deviceId);
  assertReachable(device);
  await db.tx(async (q) => {
    await insertTelemetry(q, deviceId, reading);
    await touchPeripheral(q, deviceId, reading.firmwareVersion);
    if (device.status !== 'ONLINE') {
      await insertEvent(q, {
        tripId: null,
        deviceId,
        eventType: 'DEVICE_ONLINE',
        source: 'DEVICE',
        payload: { previous: device.status, firmwareVersion: reading.firmwareVersion },
      });
      await bumpStateVersion(q, deviceId);
    }
  });
  if (device.status !== 'ONLINE') notifyDevice(deviceId);
}

export const hostEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('PERIPHERAL_CONNECTED'), payload: z.object({ transport: z.string().max(20) }).strict() }).strict(),
  z
    .object({
      type: z.literal('PERIPHERAL_DISCONNECTED'),
      payload: z.object({ transport: z.string().max(20), reason: z.string().max(100) }).strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('HOST_RECONNECTED'),
      payload: z
        .object({
          downtimeMs: z.number().int().min(0).max(86_400_000),
          recoveryMs: z.number().int().min(0).max(600_000),
          cause: z.enum(['NETWORK', 'SERVER', 'UNKNOWN']),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('STALE_STATE_SHOWN'),
      payload: z
        .object({
          shownAfterMs: z.number().int().min(0).max(600_000),
          phase: z.string().max(20),
          staleDurationMs: z.number().int().min(0).max(86_400_000),
        })
        .strict(),
    })
    .strict(),
  z
    .object({
      type: z.literal('DISPLAY_STATE_APPLIED'),
      payload: z.object({ eventId: z.guid(), appliedPhase: z.string().max(20) }).strict(),
    })
    .strict(),
]);
export type HostEventInput = z.infer<typeof hostEventSchema>;

/** Events reported by the display host about itself or its peripheral link. */
export async function recordHostEvent(deviceId: string, input: HostEventInput) {
  const db = await getDb();
  const device = await requireDevice(db, deviceId);
  assertReachable(device);

  if (input.type === 'DISPLAY_STATE_APPLIED') {
    // Latency is measured server-side (ack receipt − event receipt): an upper bound that includes
    // the acknowledgement's own network trip, but is immune to client clock skew.
    const rows = await db.query<{ trip_id: string; event_type: string; received_at: Date | string; payload: unknown }>(
      `select trip_id, event_type, received_at, payload from trip_events where id = $1 and device_id = $2`,
      [input.payload.eventId, deviceId],
    );
    const src = rows[0];
    if (!src) throw new ApiError(404, 'EVENT_NOT_FOUND', 'Referenced event does not exist for this device.');
    const dup = await db.query(
      `select 1 from trip_events where device_id = $1 and event_type = 'DISPLAY_STATE_APPLIED' and payload->>'eventId' = $2 limit 1`,
      [deviceId, input.payload.eventId],
    );
    if (dup.length) return { duplicate: true };
    const p = (typeof src.payload === 'string' ? JSON.parse(src.payload) : src.payload) as { to?: string };
    const expectedPhase = p.to ?? null;
    const latencyMs = Date.now() - new Date(src.received_at).getTime();
    await insertEvent(db, {
      tripId: src.trip_id,
      deviceId,
      eventType: 'DISPLAY_STATE_APPLIED',
      source: 'WEB_APP',
      payload: {
        eventId: input.payload.eventId,
        sourceEventType: src.event_type,
        appliedPhase: input.payload.appliedPhase,
        expectedPhase,
        consistent: expectedPhase === null ? null : expectedPhase === input.payload.appliedPhase,
        latencyMs,
      },
    });
    return { duplicate: false, latencyMs };
  }

  await insertEvent(db, { tripId: null, deviceId, eventType: input.type, source: 'WEB_APP', payload: input.payload });
  if (input.type === 'PERIPHERAL_DISCONNECTED') {
    const rows = await db.query(`update devices set status = 'OFFLINE' where id = $1 and status <> 'OFFLINE' returning id`, [
      deviceId,
    ]);
    if (rows.length) {
      await insertEvent(db, {
        tripId: null,
        deviceId,
        eventType: 'DEVICE_OFFLINE',
        source: 'WEB_APP',
        payload: { reason: 'LINK_LOST', detail: input.payload.reason },
      });
    }
    await bumpStateVersion(db, deviceId);
    notifyDevice(deviceId);
  }
  return { duplicate: false };
}

export async function createCommand(deviceId: string, input: DeviceCommandInput) {
  const db = await getDb();
  await requireDevice(db, deviceId);
  const id = input.commandId?.toLowerCase() ?? randomUUID();
  if (await getCommand(db, id)) throw new ApiError(409, 'DUPLICATE_COMMAND', 'commandId has already been used.');
  const command = await db.tx(async (q) => {
    const c = await insertCommand(q, { id, deviceId, command: input.command, value: input.value });
    await insertEvent(q, {
      tripId: null,
      deviceId,
      eventType: 'COMMAND_SENT',
      source: 'WEB_APP',
      payload: { commandId: id, command: input.command, value: input.value, transport: 'mock' },
    });
    await bumpStateVersion(q, deviceId);
    return c;
  });
  notifyDevice(deviceId);
  return command;
}

export async function acknowledgeCommand(
  deviceId: string,
  commandId: string,
  ack: { ok: boolean; detail?: string; ackedAt: string },
) {
  const db = await getDb();
  const device = await requireDevice(db, deviceId);
  assertReachable(device);
  await reconcileDevice(db, device); // apply any timeout first, so late acks are rejected
  const outcome = await db.tx(async (q) => {
    const cmd = await getCommand(q, commandId, true);
    if (!cmd || cmd.deviceId !== deviceId) return { kind: 'not_found' as const };
    if (cmd.status !== 'PENDING') return { kind: 'not_pending' as const, status: cmd.status };
    const updated = await setCommandStatus(q, commandId, 'ACKNOWLEDGED', ack.detail ?? (ack.ok ? 'OK' : 'REJECTED'));
    if (ack.ok) await setBrightnessMode(q, deviceId, cmd.value);
    await insertEvent(q, {
      tripId: null,
      deviceId,
      eventType: 'COMMAND_ACKNOWLEDGED',
      source: 'DEVICE',
      occurredAt: ack.ackedAt,
      payload: {
        commandId,
        command: cmd.command,
        value: cmd.value,
        ok: ack.ok,
        detail: ack.detail ?? null,
        roundTripMs: Date.now() - Date.parse(cmd.createdAt),
      },
    });
    await bumpStateVersion(q, deviceId);
    return { kind: 'ok' as const, command: updated! };
  });
  if (outcome.kind === 'not_found') throw new ApiError(404, 'COMMAND_NOT_FOUND', 'Command does not exist for this device.');
  if (outcome.kind === 'not_pending') {
    throw new ApiError(409, 'COMMAND_NOT_PENDING', `Command is already ${outcome.status}.`, { status: outcome.status });
  }
  notifyDevice(deviceId);
  return outcome.command;
}

export async function updateMockConfig(
  deviceId: string,
  patch: { peripheralLinked?: boolean; ambientLux?: number; networkOutageSeconds?: number },
) {
  const db = await getDb();
  const result = await db.tx(async (q) => {
    const device = await getDevice(q, deviceId, true);
    if (!device) throw new ApiError(404, 'DEVICE_NOT_FOUND', 'Device does not exist.');
    const before = device.mockConfig;
    const after: MockConfig = {
      peripheralLinked: patch.peripheralLinked ?? before.peripheralLinked,
      ambientLux: patch.ambientLux ?? before.ambientLux,
      networkOutageUntil: before.networkOutageUntil,
    };
    if (patch.networkOutageSeconds !== undefined) {
      after.networkOutageUntil =
        patch.networkOutageSeconds > 0 ? new Date(Date.now() + patch.networkOutageSeconds * 1000).toISOString() : null;
    }
    await setMockConfig(q, deviceId, after);
    if (patch.peripheralLinked !== undefined || patch.ambientLux !== undefined) {
      await insertEvent(q, {
        tripId: null,
        deviceId,
        eventType: 'MOCK_CONFIG_CHANGED',
        source: 'SIMULATOR',
        payload: {
          peripheralLinked: after.peripheralLinked,
          ambientLux: after.ambientLux,
          previous: { peripheralLinked: before.peripheralLinked, ambientLux: before.ambientLux },
        },
      });
    }
    if (patch.networkOutageSeconds !== undefined) {
      if (patch.networkOutageSeconds > 0) {
        await insertEvent(q, {
          tripId: null,
          deviceId,
          eventType: 'NETWORK_OUTAGE_SIMULATED',
          source: 'SIMULATOR',
          payload: { seconds: patch.networkOutageSeconds, until: after.networkOutageUntil },
        });
      } else if (before.networkOutageUntil && Date.parse(before.networkOutageUntil) > Date.now()) {
        await insertEvent(q, {
          tripId: null,
          deviceId,
          eventType: 'NETWORK_OUTAGE_ENDED',
          source: 'SIMULATOR',
          payload: { reason: 'RESTORED_BY_OPERATOR' },
        });
      }
    }
    await bumpStateVersion(q, deviceId);
    return after;
  });
  notifyDevice(deviceId);
  return result;
}

/** Privacy (PRD §14.2): delete all test data recorded for a device. The device record itself is kept. */
export async function purgeDeviceData(deviceId: string) {
  const db = await getDb();
  await requireDevice(db, deviceId);
  return db.tx(async (q) => {
    const events = await q.query(`delete from trip_events where device_id = $1 returning id`, [deviceId]);
    const trips = await q.query(`delete from trips where device_id = $1 returning id`, [deviceId]);
    const telemetry = await q.query(`delete from device_telemetry where device_id = $1 returning id`, [deviceId]);
    const commands = await q.query(`delete from device_commands where device_id = $1 returning id`, [deviceId]);
    await q.query(
      `update devices set status = 'UNKNOWN', last_seen_at = null, firmware_version = null, state_version = state_version + 1 where id = $1`,
      [deviceId],
    );
    return { events: events.length, trips: trips.length, telemetry: telemetry.length, commands: commands.length };
  });
}
