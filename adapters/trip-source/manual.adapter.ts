import type { TripSourceAdapter } from './trip-source';

/** Operator-entered pickup / drop-off. Treated as simulated data: no real passenger or provider. */
export const manualAdapter: TripSourceAdapter = {
  source: 'MANUAL',
  label: 'Manual pickup / drop-off entry',
  enabled: true,
  simulated: true,
};
