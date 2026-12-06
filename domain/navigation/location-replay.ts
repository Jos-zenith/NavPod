import { pointAlong, type LngLat } from './geo';
import type { PreparedRoute } from './maneuver-progress';

/**
 * Deterministic simulated GPS along a route. Each step is driven at its own average speed
 * (step distance / step duration from the route service), so the replay respects the route's
 * own timing. The same input time always yields the same position.
 */

export interface ReplaySample {
  simTimeS: number;
  position: LngLat;
  headingDeg: number;
  speedMps: number;
  alongM: number;
  done: boolean;
}

export interface LocationReplay {
  totalTimeS: number;
  sampleAt(simTimeS: number): ReplaySample;
  /** Inverse: simulated time at which the replay reaches a given distance along the route. */
  timeAtAlong(alongM: number): number;
}

const MIN_SPEED_MPS = 1;

export function createLocationReplay(prepared: PreparedRoute): LocationReplay {
  const { route, cumulative, totalM } = prepared;
  const steps = route.steps;
  // Segments between consecutive manoeuvres, each with a start time and speed.
  const segments: { startAlong: number; endAlong: number; startTime: number; duration: number; speed: number }[] = [];
  let t = 0;
  for (let i = 0; i < steps.length - 1; i++) {
    const startAlong = steps[i]!.startAlongM;
    const endAlong = steps[i + 1]!.startAlongM;
    const len = Math.max(0, endAlong - startAlong);
    if (len === 0) continue;
    const speed = Math.max(MIN_SPEED_MPS, steps[i]!.durationS > 0 ? len / steps[i]!.durationS : MIN_SPEED_MPS);
    const duration = len / speed;
    segments.push({ startAlong, endAlong, startTime: t, duration, speed });
    t += duration;
  }
  const totalTimeS = t;

  function sampleAt(simTimeS: number): ReplaySample {
    const time = Math.max(0, Math.min(totalTimeS, simTimeS));
    let seg = segments[segments.length - 1];
    for (const s of segments) {
      if (time < s.startTime + s.duration) {
        seg = s;
        break;
      }
    }
    const alongM = seg ? Math.min(seg.endAlong, seg.startAlong + (time - seg.startTime) * seg.speed) : totalM;
    const { point, headingDeg } = pointAlong(route.geometry, cumulative, alongM);
    const done = time >= totalTimeS;
    return { simTimeS: time, position: point, headingDeg, speedMps: done ? 0 : (seg?.speed ?? 0), alongM, done };
  }

  function timeAtAlong(alongM: number): number {
    for (const s of segments) {
      if (alongM <= s.endAlong) return s.startTime + Math.max(0, alongM - s.startAlong) / s.speed;
    }
    return totalTimeS;
  }

  return { totalTimeS, sampleAt, timeAtAlong };
}
