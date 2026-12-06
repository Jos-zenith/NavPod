import type { TripSource } from '@/domain/trips/trip.types';
import { manualAdapter } from './manual.adapter';
import { olaAdapter } from './ola.adapter';
import { simulatorAdapter } from './simulator.adapter';
import { ProviderNotAuthorisedError, type TripSourceAdapter } from './trip-source';
import { uberAdapter } from './uber.adapter';

export const TRIP_SOURCE_ADAPTERS: Record<TripSource, TripSourceAdapter> = {
  SIMULATOR: simulatorAdapter,
  MANUAL: manualAdapter,
  UBER_APPROVED: uberAdapter,
  OLA_APPROVED: olaAdapter,
};

export function assertSourceEnabled(source: TripSource): TripSourceAdapter {
  const adapter = TRIP_SOURCE_ADAPTERS[source];
  if (!adapter.enabled) throw new ProviderNotAuthorisedError(source, adapter.disabledReason ?? 'Source disabled.');
  return adapter;
}

export { ProviderNotAuthorisedError };
export type { TripSourceAdapter };
