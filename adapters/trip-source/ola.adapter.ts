import type { TripSourceAdapter } from './trip-source';

/**
 * Placeholder for an authorised Ola developer-platform integration (INT-03).
 * Disabled: Ola's platform is invite-only and access is not guaranteed. Do not enable without
 * written approval; never use unofficial scraping as a substitute.
 */
export const olaAdapter: TripSourceAdapter = {
  source: 'OLA_APPROVED',
  label: 'Ola (authorised partner integration)',
  enabled: false,
  disabledReason: 'Ola integration is disabled: no authorised partner access has been granted.',
  simulated: false,
};
