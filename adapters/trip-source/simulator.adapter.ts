import type { TripSourceAdapter } from './trip-source';

/** Seeded demo trips replayed by the Trip Simulator. All data is simulated. */
export const simulatorAdapter: TripSourceAdapter = {
  source: 'SIMULATOR',
  label: 'Trip simulator (seeded routes)',
  enabled: true,
  simulated: true,
};
