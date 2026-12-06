import { describe, expect, it } from 'vitest';
import { ALLOWED_TRANSITIONS, applyTripEvent, canTransition } from '@/domain/trips/trip-state-machine';
import { TRIP_STATUSES, TRIP_TRANSITION_EVENTS, type TripStatus } from '@/domain/trips/trip.types';

describe('trip state machine (PRD §11)', () => {
  const expected: Record<TripStatus, TripStatus[]> = {
    ASSIGNED: ['NAVIGATING', 'CANCELLED', 'ERROR'],
    NAVIGATING: ['ARRIVED', 'CANCELLED', 'ERROR'],
    ARRIVED: ['COMPLETED', 'CANCELLED'],
    COMPLETED: [],
    CANCELLED: [],
    ERROR: [],
  };

  it('matches the PRD transition table exactly', () => {
    expect(ALLOWED_TRANSITIONS).toEqual(expected);
  });

  it.each(TRIP_STATUSES.flatMap((from) => TRIP_STATUSES.map((to) => [from, to] as const)))(
    'canTransition(%s → %s) follows the table',
    (from, to) => {
      expect(canTransition(from, to)).toBe(expected[from].includes(to));
    },
  );

  it('terminal states reject every event', () => {
    for (const status of ['COMPLETED', 'CANCELLED', 'ERROR'] as const) {
      for (const event of TRIP_TRANSITION_EVENTS) {
        expect(applyTripEvent({ status, paused: false }, event).ok).toBe(false);
      }
    }
  });

  it('walks the happy path', () => {
    let s = { status: 'ASSIGNED' as TripStatus, paused: false };
    for (const [event, to] of [
      ['TRIP_STARTED', 'NAVIGATING'],
      ['TRIP_ARRIVED', 'ARRIVED'],
      ['TRIP_COMPLETED', 'COMPLETED'],
    ] as const) {
      const r = applyTripEvent(s, event);
      expect(r.ok).toBe(true);
      if (r.ok) {
        expect(r.next.status).toBe(to);
        expect(r.statusChanged).toBe(true);
        s = r.next;
      }
    }
  });

  it('pause/resume only while NAVIGATING and never changes status', () => {
    expect(applyTripEvent({ status: 'ASSIGNED', paused: false }, 'TRIP_PAUSED').ok).toBe(false);
    const paused = applyTripEvent({ status: 'NAVIGATING', paused: false }, 'TRIP_PAUSED');
    expect(paused).toEqual({ ok: true, next: { status: 'NAVIGATING', paused: true }, statusChanged: false });
    expect(applyTripEvent({ status: 'NAVIGATING', paused: true }, 'TRIP_PAUSED').ok).toBe(false);
    expect(applyTripEvent({ status: 'NAVIGATING', paused: false }, 'TRIP_RESUMED').ok).toBe(false);
    const resumed = applyTripEvent({ status: 'NAVIGATING', paused: true }, 'TRIP_RESUMED');
    expect(resumed.ok && resumed.next).toEqual({ status: 'NAVIGATING', paused: false });
  });

  it('cancelling a paused trip clears the pause flag', () => {
    const r = applyTripEvent({ status: 'NAVIGATING', paused: true }, 'TRIP_CANCELLED');
    expect(r.ok && r.next).toEqual({ status: 'CANCELLED', paused: false });
  });

  it('ARRIVED cannot move to ERROR (not in PRD table)', () => {
    expect(applyTripEvent({ status: 'ARRIVED', paused: false }, 'TRIP_ERROR').ok).toBe(false);
  });
});
