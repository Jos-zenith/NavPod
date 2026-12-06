import type { TripSource } from '@/domain/trips/trip.types';

/**
 * Provider-neutral trip source (INT-01). Every source — the simulator, manual entry, and any future
 * authorised provider — must produce the same canonical trip input + event schema
 * (domain/trips/trip-validation.ts). UI and navigation code never see provider payloads.
 */
export interface TripSourceAdapter {
  readonly source: TripSource;
  readonly label: string;
  /** Whether trips from this source may be created. */
  readonly enabled: boolean;
  /** Why the adapter is disabled (shown to operators and returned by the API). */
  readonly disabledReason?: string;
  /** True when the data is simulated and must be labelled as such (INT-02). */
  readonly simulated: boolean;
}

export class ProviderNotAuthorisedError extends Error {
  constructor(readonly source: TripSource, reason: string) {
    super(reason);
    this.name = 'ProviderNotAuthorisedError';
  }
}
