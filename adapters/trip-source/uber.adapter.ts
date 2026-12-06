import type { TripSourceAdapter } from './trip-source';

/**
 * Placeholder for an authorised Uber Driver API integration (INT-03).
 * Disabled: Uber Driver API access is limited and requires an approved application. Do not enable
 * until written partner approval, credentials and scopes exist. Never scrape the Uber app,
 * notifications or accessibility events as a substitute.
 */
export const uberAdapter: TripSourceAdapter = {
  source: 'UBER_APPROVED',
  label: 'Uber (authorised partner integration)',
  enabled: false,
  disabledReason: 'Uber integration is disabled: no authorised partner access has been granted.',
  simulated: false,
};
