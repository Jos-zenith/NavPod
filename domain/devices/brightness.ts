import type { BrightnessMode, DisplayTheme } from './device.types';

/** Hysteresis thresholds (lux) so the theme does not flicker around a single boundary. */
export const NIGHT_BELOW_LUX = 40;
export const DAY_ABOVE_LUX = 120;

export function resolveTheme(mode: BrightnessMode, lux: number | null, current: DisplayTheme): DisplayTheme {
  if (mode === 'DAY' || mode === 'NIGHT') return mode;
  if (lux === null) return current;
  if (current === 'DAY' && lux < NIGHT_BELOW_LUX) return 'NIGHT';
  if (current === 'NIGHT' && lux > DAY_ABOVE_LUX) return 'DAY';
  return current;
}
