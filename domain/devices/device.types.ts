import { z } from 'zod';

export const DEVICE_STATUSES = ['ONLINE', 'OFFLINE', 'UNKNOWN'] as const;
export type DeviceStatus = (typeof DEVICE_STATUSES)[number];

export const BRIGHTNESS_MODES = ['DAY', 'NIGHT', 'AUTO'] as const;
export type BrightnessMode = (typeof BRIGHTNESS_MODES)[number];
export type DisplayTheme = 'DAY' | 'NIGHT';

/** Peripheral heartbeat (telemetry) older than this marks the device OFFLINE. Configurable via env. */
export const DEFAULT_DEVICE_STALE_AFTER_MS = 15_000;
/** Display host heartbeat older than this marks the host disconnected. */
export const HOST_STALE_AFTER_MS = 15_000;
/** A command without acknowledgement after this is TIMED_OUT. */
export const COMMAND_TIMEOUT_MS = 8_000;

const isoTimestamp = z.iso.datetime({ offset: true });

/** DEV-04: validated telemetry. Out-of-range readings are rejected, not clamped. */
export const telemetrySchema = z
  .object({
    firmwareVersion: z.string().trim().min(1).max(32),
    ambientLightLux: z.number().min(0).max(200_000).nullable().optional(),
    /** Only reported when a fuel-gauge circuit exists; the v0.1 mock has none. */
    batteryPercent: z.number().min(0).max(100).nullable().optional(),
    supplyVoltageV: z.number().min(0).max(30).nullable().optional(),
    connectionRssiDbm: z.number().int().min(-127).max(0).nullable().optional(),
    recordedAt: isoTimestamp,
  })
  .strict();
export type TelemetryReading = z.infer<typeof telemetrySchema>;

export const deviceCommandSchema = z
  .object({
    command: z.literal('SET_BRIGHTNESS_MODE'),
    value: z.enum(BRIGHTNESS_MODES),
    commandId: z.guid().optional(),
  })
  .strict();
export type DeviceCommandInput = z.infer<typeof deviceCommandSchema>;

export const COMMAND_STATUSES = ['PENDING', 'ACKNOWLEDGED', 'TIMED_OUT'] as const;
export type CommandStatus = (typeof COMMAND_STATUSES)[number];

export interface DeviceCommand {
  id: string;
  deviceId: string;
  command: 'SET_BRIGHTNESS_MODE';
  value: BrightnessMode;
  status: CommandStatus;
  createdAt: string;
  ackedAt: string | null;
}

export const commandAckSchema = z
  .object({
    ok: z.boolean(),
    detail: z.string().max(200).optional(),
    ackedAt: isoTimestamp,
  })
  .strict();

/** Simulation controls owned by the operator (v0.1 only; isolated from real device data). */
export const mockConfigSchema = z
  .object({
    peripheralLinked: z.boolean(),
    ambientLux: z.number().min(0).max(100_000),
    /** While set and in the future, the server refuses device-facing traffic for this device. */
    networkOutageUntil: z.iso.datetime({ offset: true }).nullable(),
  })
  .strict();
export type MockConfig = z.infer<typeof mockConfigSchema>;
export const DEFAULT_MOCK_CONFIG: MockConfig = { peripheralLinked: true, ambientLux: 800, networkOutageUntil: null };

export const mockConfigPatchSchema = z
  .object({
    peripheralLinked: z.boolean().optional(),
    ambientLux: z.number().min(0).max(100_000).optional(),
    /** Seconds of simulated outage to start (0 ends an outage immediately). */
    networkOutageSeconds: z.number().int().min(0).max(300).optional(),
  })
  .strict();

export const hostHeartbeatSchema = z
  .object({
    hostVersion: z.string().trim().min(1).max(32),
    peripheralState: z.enum(['connected', 'connecting', 'disconnected']),
    online: z.boolean(),
  })
  .strict();

export interface Device {
  id: string;
  label: string;
  status: DeviceStatus;
  firmwareVersion: string | null;
  hostVersion: string | null;
  lastSeenAt: string | null;
  hostLastSeenAt: string | null;
  brightnessMode: BrightnessMode;
  mockConfig: MockConfig;
  stateVersion: number;
  createdAt: string;
}

export function deriveDeviceStatus(lastSeenAt: string | null, now: number, staleAfterMs: number): DeviceStatus {
  if (!lastSeenAt) return 'UNKNOWN';
  return now - Date.parse(lastSeenAt) <= staleAfterMs ? 'ONLINE' : 'OFFLINE';
}
