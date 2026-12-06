import type { TripStatus, TripTransitionEvent } from './trip.types';

/** Allowed status transitions (PRD §11). Terminal states have no outgoing transitions. */
export const ALLOWED_TRANSITIONS: Readonly<Record<TripStatus, readonly TripStatus[]>> = {
  ASSIGNED: ['NAVIGATING', 'CANCELLED', 'ERROR'],
  NAVIGATING: ['ARRIVED', 'CANCELLED', 'ERROR'],
  ARRIVED: ['COMPLETED', 'CANCELLED'],
  COMPLETED: [],
  CANCELLED: [],
  ERROR: [],
};

export function canTransition(from: TripStatus, to: TripStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

/**
 * Pause/resume is not a trip status in the PRD state machine. It is modelled as a flag on a
 * NAVIGATING trip: the trip remains NAVIGATING and the simulated GPS stream is held.
 */
export interface TripMachineState {
  status: TripStatus;
  paused: boolean;
}

export type TransitionResult =
  | { ok: true; next: TripMachineState; statusChanged: boolean }
  | { ok: false; reason: string };

const EVENT_TARGET: Partial<Record<TripTransitionEvent, TripStatus>> = {
  TRIP_STARTED: 'NAVIGATING',
  TRIP_ARRIVED: 'ARRIVED',
  TRIP_COMPLETED: 'COMPLETED',
  TRIP_CANCELLED: 'CANCELLED',
  TRIP_ERROR: 'ERROR',
};

export function applyTripEvent(state: TripMachineState, event: TripTransitionEvent): TransitionResult {
  if (event === 'TRIP_PAUSED' || event === 'TRIP_RESUMED') {
    if (state.status !== 'NAVIGATING') {
      return { ok: false, reason: `${event} is only valid while NAVIGATING (trip is ${state.status}).` };
    }
    const pausing = event === 'TRIP_PAUSED';
    if (state.paused === pausing) {
      return { ok: false, reason: pausing ? 'Trip is already paused.' : 'Trip is not paused.' };
    }
    return { ok: true, next: { status: 'NAVIGATING', paused: pausing }, statusChanged: false };
  }
  const target = EVENT_TARGET[event];
  if (!target) return { ok: false, reason: `Unknown trip event ${event}.` };
  if (!canTransition(state.status, target)) {
    return { ok: false, reason: `Invalid transition ${state.status} → ${target} (${event}).` };
  }
  return { ok: true, next: { status: target, paused: false }, statusChanged: true };
}
