'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { MockDeviceTransport } from '@/adapters/device/mock-device.adapter';
import { TransportDisconnectedError, type TransportState } from '@/domain/devices/device-transport';
import type { DisplayState } from '@/domain/display/display-state';
import { api } from './api-client';

export const HOST_VERSION = '0.1.0-web';
const HEARTBEAT_MS = 5_000;
const PERIPHERAL_COMMAND_TIMEOUT_MS = 5_000;

type PendingCommand = DisplayState['host']['pendingCommands'][number];

/**
 * The display host's device-side responsibilities (PRD §8.4 "Host responsibilities"):
 *  - owns the peripheral link (MockDeviceTransport in v0.1; BLE in v0.2) and relays its telemetry
 *  - sends host heartbeats
 *  - delivers queued commands to the peripheral and reports acknowledgements
 *  - acknowledges each applied trip-state change (for latency / consistency metrics)
 */
export function useDisplayHost(deviceId: string, state: DisplayState | null, live: boolean) {
  const transport = useRef<MockDeviceTransport | null>(null);
  const [peripheralState, setPeripheralState] = useState<TransportState>('disconnected');
  const [lux, setLux] = useState<number | null>(null);
  const liveRef = useRef(live);
  const handledCommands = useRef(new Set<string>());
  const ackedEvents = useRef(new Set<string>());
  const sessionStartServer = useRef<number | null>(null);

  useEffect(() => {
    liveRef.current = live;
  }, [live]);

  useEffect(() => {
    if (sessionStartServer.current === null && state) sessionStartServer.current = Date.parse(state.serverTime);
  }, [state]);

  // Transport lifecycle.
  useEffect(() => {
    const t = new MockDeviceTransport();
    transport.current = t;
    let wasConnected = false;
    const offState = t.onStateChange((s) => {
      setPeripheralState(s);
      if (s === 'connected') {
        wasConnected = true;
        void api(`/api/devices/${deviceId}/host-events`, { body: { type: 'PERIPHERAL_CONNECTED', payload: { transport: t.kind } } });
      } else if (s === 'disconnected' && wasConnected) {
        wasConnected = false;
        setLux(null);
        void api(`/api/devices/${deviceId}/host-events`, {
          body: { type: 'PERIPHERAL_DISCONNECTED', payload: { transport: t.kind, reason: 'LINK_DOWN' } },
        });
      }
    });
    const offTelemetry = t.onTelemetry((r) => {
      setLux(r.ambientLightLux ?? null);
      if (liveRef.current) void api(`/api/devices/${deviceId}/telemetry`, { body: r });
    });
    return () => {
      offState();
      offTelemetry();
      t.dispose();
      transport.current = null;
    };
  }, [deviceId]);

  // Operator-controlled simulation inputs.
  const linked = state?.host.mockPeripheral.linked;
  const ambientLux = state?.host.mockPeripheral.ambientLux;
  useEffect(() => {
    const t = transport.current;
    if (!t || linked === undefined || ambientLux === undefined) return;
    t.setEnvironment({ linked, ambientLux });
    if (linked) void t.connect();
  }, [linked, ambientLux]);

  // Command delivery: from SSE state and (fallback) from heartbeat responses.
  const deliver = useCallback(
    (cmds: PendingCommand[]) => {
      const t = transport.current;
      if (!t) return;
      for (const c of cmds) {
        if (handledCommands.current.has(c.id)) continue;
        handledCommands.current.add(c.id);
        t.sendCommand({ commandId: c.id, command: c.command, value: c.value }, PERIPHERAL_COMMAND_TIMEOUT_MS)
          .then((ack) =>
            api(`/api/devices/${deviceId}/commands/${c.id}/ack`, { body: { ok: ack.ok, detail: ack.detail, ackedAt: ack.ackedAt } }),
          )
          .catch((err: unknown) => {
            // Link down: allow a retry if the link returns before the server-side timeout.
            if (err instanceof TransportDisconnectedError) handledCommands.current.delete(c.id);
          });
      }
    },
    [deviceId],
  );

  const pending = state?.host.pendingCommands;
  useEffect(() => {
    if (pending?.length && peripheralState === 'connected') deliver(pending);
  }, [pending, peripheralState, deliver]);

  // Host heartbeat.
  useEffect(() => {
    const beat = async () => {
      if (!liveRef.current) return;
      const res = await api<{ pendingCommands: PendingCommand[] }>(`/api/devices/${deviceId}/heartbeat`, {
        body: { hostVersion: HOST_VERSION, peripheralState: transport.current?.state ?? 'disconnected', online: navigator.onLine },
      });
      if (res.ok && res.data?.pendingCommands.length && transport.current?.state === 'connected') {
        deliver(res.data.pendingCommands);
      }
    };
    void beat();
    const id = setInterval(() => void beat(), HEARTBEAT_MS);
    return () => clearInterval(id);
  }, [deviceId, live, deliver]);

  // Acknowledge each newly applied lifecycle event once it has rendered (effects run post-commit).
  const lastEvent = state?.lastTripEvent;
  const phase = state?.phase;
  useEffect(() => {
    if (!lastEvent || !phase || !live || ackedEvents.current.has(lastEvent.id)) return;
    ackedEvents.current.add(lastEvent.id);
    // Only events that happened during this display session measure display latency.
    if (sessionStartServer.current !== null && Date.parse(lastEvent.receivedAt) < sessionStartServer.current - 1000) return;
    void api(`/api/devices/${deviceId}/host-events`, {
      body: { type: 'DISPLAY_STATE_APPLIED', payload: { eventId: lastEvent.id, appliedPhase: phase } },
    });
  }, [deviceId, lastEvent, phase, live]);

  return { peripheralState, lux };
}
