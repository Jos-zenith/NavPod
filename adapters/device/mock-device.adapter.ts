import { BRIGHTNESS_MODES, type TelemetryReading } from '@/domain/devices/device.types';
import {
  TransportDisconnectedError,
  TransportTimeoutError,
  type DeviceTransport,
  type PeripheralAck,
  type PeripheralCommand,
  type TransportState,
  type Unsubscribe,
} from '@/domain/devices/device-transport';

/**
 * v0.1 mock of the ESP32 peripheral, running inside the display host (browser).
 * Simulates: BLE-like link up/down, a 5 s telemetry heartbeat (ambient light, supply voltage,
 * RSSI) and command acknowledgement. It reports NO battery level: the planned hardware has no
 * fuel-gauge circuit, so a value would be invented. All output is labelled with a "-mock" firmware.
 */

export const MOCK_FIRMWARE_VERSION = '0.1.0-mock';
const TELEMETRY_INTERVAL_MS = 5_000;
const CONNECT_DELAY_MS = 400;
const ACK_DELAY_MS = 120;

export interface MockEnvironment {
  linked: boolean;
  ambientLux: number;
}

export class MockDeviceTransport implements DeviceTransport {
  readonly kind = 'mock' as const;
  private _state: TransportState = 'disconnected';
  private env: MockEnvironment = { linked: true, ambientLux: 800 };
  private stateListeners = new Set<(s: TransportState) => void>();
  private telemetryListeners = new Set<(r: TelemetryReading) => void>();
  private telemetryTimer: ReturnType<typeof setInterval> | null = null;
  private connectTimer: ReturnType<typeof setTimeout> | null = null;
  private tick = 0;

  get state() {
    return this._state;
  }

  private setState(s: TransportState) {
    if (s === this._state) return;
    this._state = s;
    for (const l of this.stateListeners) l(s);
  }

  /** Operator-controlled simulation inputs (link up/down, ambient light). */
  setEnvironment(env: MockEnvironment) {
    const linkChanged = env.linked !== this.env.linked;
    this.env = { ...env };
    if (linkChanged) {
      if (env.linked) void this.connect();
      else void this.disconnect();
    }
  }

  async connect(): Promise<void> {
    if (!this.env.linked || this._state !== 'disconnected') return;
    this.setState('connecting');
    await new Promise<void>((resolve) => {
      this.connectTimer = setTimeout(resolve, CONNECT_DELAY_MS);
    });
    if (!this.env.linked) {
      this.setState('disconnected');
      return;
    }
    this.setState('connected');
    this.emitTelemetry();
    this.telemetryTimer = setInterval(() => this.emitTelemetry(), TELEMETRY_INTERVAL_MS);
  }

  async disconnect(): Promise<void> {
    if (this.connectTimer) clearTimeout(this.connectTimer);
    if (this.telemetryTimer) clearInterval(this.telemetryTimer);
    this.connectTimer = null;
    this.telemetryTimer = null;
    this.setState('disconnected');
  }

  onStateChange(listener: (state: TransportState) => void): Unsubscribe {
    this.stateListeners.add(listener);
    return () => this.stateListeners.delete(listener);
  }

  onTelemetry(listener: (reading: TelemetryReading) => void): Unsubscribe {
    this.telemetryListeners.add(listener);
    return () => this.telemetryListeners.delete(listener);
  }

  /** Small deterministic variation so readings look like a sensor without being random. */
  reading(): TelemetryReading {
    const t = this.tick++;
    const wobble = Math.sin(t / 3);
    return {
      firmwareVersion: MOCK_FIRMWARE_VERSION,
      ambientLightLux: Math.max(0, Math.round(this.env.ambientLux * (1 + 0.03 * wobble))),
      batteryPercent: null,
      supplyVoltageV: Math.round((5.03 + 0.03 * wobble) * 100) / 100,
      connectionRssiDbm: Math.round(-58 + 3 * Math.sin(t / 5)),
      recordedAt: new Date().toISOString(),
    };
  }

  private emitTelemetry() {
    if (this._state !== 'connected') return;
    const r = this.reading();
    for (const l of this.telemetryListeners) l(r);
  }

  sendCommand(command: PeripheralCommand, timeoutMs: number): Promise<PeripheralAck> {
    if (this._state !== 'connected') return Promise.reject(new TransportDisconnectedError());
    return new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(new TransportTimeoutError(command.commandId)), timeoutMs);
      setTimeout(() => {
        if (this._state !== 'connected') return; // link dropped mid-command → caller times out
        clearTimeout(timeout);
        const valid = command.command === 'SET_BRIGHTNESS_MODE' && BRIGHTNESS_MODES.includes(command.value);
        resolve({
          commandId: command.commandId,
          ok: valid,
          detail: valid ? `Brightness mode set to ${command.value}` : 'Unsupported command',
          ackedAt: new Date().toISOString(),
        });
      }, ACK_DELAY_MS);
    });
  }

  dispose() {
    void this.disconnect();
    this.stateListeners.clear();
    this.telemetryListeners.clear();
  }
}
