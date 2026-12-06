import 'server-only';
import { EventEmitter } from 'node:events';

/**
 * In-process wake-up signal for SSE streams. This is an optimisation only: every stream also polls
 * devices.state_version once per second, so updates still arrive (within ~1 s) when the write
 * happened on a different server instance.
 */
type G = typeof globalThis & { __pocBus?: EventEmitter };
const g = globalThis as G;
const bus = (g.__pocBus ??= new EventEmitter().setMaxListeners(1000));

export function notifyDevice(deviceId: string): void {
  bus.emit(`device:${deviceId}`);
}

export function subscribeDevice(deviceId: string, listener: () => void): () => void {
  bus.on(`device:${deviceId}`, listener);
  return () => bus.off(`device:${deviceId}`, listener);
}
