import type { BrightnessMode, TelemetryReading } from './device.types';

/**
 * Link between the display host and its peripheral controller (ESP32).
 * v0.1: MockDeviceTransport (in-browser simulation).
 * v0.2: a BLE/GATT transport implements the same interface — see docs/ble-gatt-mapping.md.
 * Trip and navigation logic never depend on a concrete transport.
 */

export type TransportState = 'disconnected' | 'connecting' | 'connected';

export interface PeripheralCommand {
  commandId: string;
  command: 'SET_BRIGHTNESS_MODE';
  value: BrightnessMode;
}

export interface PeripheralAck {
  commandId: string;
  ok: boolean;
  detail?: string;
  ackedAt: string;
}

export class TransportTimeoutError extends Error {
  constructor(readonly commandId: string) {
    super(`Peripheral did not acknowledge command ${commandId} in time.`);
    this.name = 'TransportTimeoutError';
  }
}

export class TransportDisconnectedError extends Error {
  constructor() {
    super('Peripheral link is not connected.');
    this.name = 'TransportDisconnectedError';
  }
}

export type Unsubscribe = () => void;

export interface DeviceTransport {
  readonly kind: 'mock' | 'ble';
  readonly state: TransportState;
  connect(): Promise<void>;
  disconnect(): Promise<void>;
  onStateChange(listener: (state: TransportState) => void): Unsubscribe;
  onTelemetry(listener: (reading: TelemetryReading) => void): Unsubscribe;
  /** Resolves with the peripheral's acknowledgement, or rejects on timeout / disconnection. */
  sendCommand(command: PeripheralCommand, timeoutMs: number): Promise<PeripheralAck>;
  dispose(): void;
}
