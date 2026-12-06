import { cumulativeDistances, projectOntoPolyline, type LngLat } from './geo';
import type { NormalizedRoute, RouteStep } from './route.types';

/** Within this distance of the end of the route the vehicle is considered to have arrived. */
export const ARRIVAL_RADIUS_M = 30;
/** Further than this from the route line the position is flagged as off-route. */
export const OFF_ROUTE_THRESHOLD_M = 50;

export interface ManeuverSummary {
  stepIndex: number;
  maneuverType: string;
  modifier: string | null;
  instruction: string;
  roadName: string | null;
  exit: number | null;
  /** Distance from the current position to this manoeuvre along the route (m). */
  distanceM: number;
}

export interface NavigationProgress {
  alongM: number;
  offsetM: number;
  offRoute: boolean;
  /** Index of the step currently being travelled. */
  currentStepIndex: number;
  next: ManeuverSummary | null;
  /** The manoeuvre after `next`, for "then …" hints. */
  then: ManeuverSummary | null;
  remainingDistanceM: number;
  /** Remaining time based on the route's own duration estimate (not live traffic). */
  remainingDurationS: number;
  fractionComplete: number;
  arrived: boolean;
}

export interface PreparedRoute {
  route: NormalizedRoute;
  cumulative: number[];
  totalM: number;
}

export function prepareRoute(route: NormalizedRoute): PreparedRoute {
  const cumulative = cumulativeDistances(route.geometry);
  return { route, cumulative, totalM: cumulative[cumulative.length - 1] ?? 0 };
}

function summary(step: RouteStep, alongM: number): ManeuverSummary {
  return {
    stepIndex: step.index,
    maneuverType: step.maneuverType,
    modifier: step.modifier,
    instruction: step.instruction,
    roadName: step.roadName,
    exit: step.exit,
    distanceM: Math.max(0, step.startAlongM - alongM),
  };
}

/** Index of the step being travelled at a given distance along the route. */
export function stepIndexAt(steps: readonly RouteStep[], alongM: number): number {
  let idx = 0;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i]!.startAlongM <= alongM) idx = i;
    else break;
  }
  return idx;
}

export function computeProgress(
  prepared: PreparedRoute,
  position: LngLat,
  hintAlongM?: number,
): NavigationProgress {
  const { route, cumulative, totalM } = prepared;
  const steps = route.steps;
  const proj = projectOntoPolyline(route.geometry, cumulative, position, hintAlongM);
  const alongM = proj.alongM;
  const remainingDistanceM = Math.max(0, totalM - alongM);
  const arrived = remainingDistanceM <= ARRIVAL_RADIUS_M && proj.offsetM <= OFF_ROUTE_THRESHOLD_M;

  const current = stepIndexAt(steps, alongM);
  const lastIndex = steps.length - 1;
  const nextStep = current < lastIndex ? steps[current + 1]! : steps[lastIndex]!;
  const thenStep = nextStep.index < lastIndex ? steps[nextStep.index + 1]! : null;

  // Remaining duration: unfinished fraction of the current step + all later steps.
  const cur = steps[current]!;
  const curEnd = current < lastIndex ? steps[current + 1]!.startAlongM : totalM;
  const curLen = Math.max(0, curEnd - cur.startAlongM);
  const curFractionLeft = curLen > 0 ? Math.max(0, Math.min(1, (curEnd - alongM) / curLen)) : 0;
  let remainingDurationS = cur.durationS * curFractionLeft;
  for (let i = current + 1; i < steps.length; i++) remainingDurationS += steps[i]!.durationS;

  return {
    alongM,
    offsetM: proj.offsetM,
    offRoute: proj.offsetM > OFF_ROUTE_THRESHOLD_M,
    currentStepIndex: current,
    next: summary(nextStep, alongM),
    then: thenStep ? summary(thenStep, alongM) : null,
    remainingDistanceM,
    remainingDurationS: arrived ? 0 : remainingDurationS,
    fractionComplete: totalM > 0 ? Math.min(1, alongM / totalM) : 1,
    arrived,
  };
}
