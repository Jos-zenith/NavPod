/** Geographic helpers. Coordinates are [lng, lat] tuples (GeoJSON order) unless named otherwise. */

export type LngLat = [number, number];

const EARTH_RADIUS_M = 6_371_008.8;
const toRad = (d: number) => (d * Math.PI) / 180;
const toDeg = (r: number) => (r * 180) / Math.PI;

export function haversineM(a: LngLat, b: LngLat): number {
  const dLat = toRad(b[1] - a[1]);
  const dLng = toRad(b[0] - a[0]);
  const s =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(a[1])) * Math.cos(toRad(b[1])) * Math.sin(dLng / 2) ** 2;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(s)));
}

/** Initial bearing from a to b, degrees clockwise from north in [0, 360). */
export function bearingDeg(a: LngLat, b: LngLat): number {
  const φ1 = toRad(a[1]);
  const φ2 = toRad(b[1]);
  const Δλ = toRad(b[0] - a[0]);
  const y = Math.sin(Δλ) * Math.cos(φ2);
  const x = Math.cos(φ1) * Math.sin(φ2) - Math.sin(φ1) * Math.cos(φ2) * Math.cos(Δλ);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

export function interpolate(a: LngLat, b: LngLat, t: number): LngLat {
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

/** Cumulative distance (m) at each vertex of a polyline. */
export function cumulativeDistances(line: readonly LngLat[]): number[] {
  const out = new Array<number>(line.length);
  let acc = 0;
  for (let i = 0; i < line.length; i++) {
    if (i > 0) acc += haversineM(line[i - 1]!, line[i]!);
    out[i] = acc;
  }
  return out;
}

export interface PolylineProjection {
  /** Distance along the polyline (m) of the closest point. */
  alongM: number;
  /** Distance from the query point to the closest point on the polyline (m). */
  offsetM: number;
  /** Index of the segment start vertex containing the closest point. */
  segmentIndex: number;
  point: LngLat;
}

/**
 * Projects a point onto a polyline using a local equirectangular approximation per segment
 * (accurate to well under a metre at city scale).
 * `hintAlongM` restricts the search to a window ahead/behind the previous position so that
 * routes that pass the same road twice resolve to the correct pass.
 */
export function projectOntoPolyline(
  line: readonly LngLat[],
  cumulative: readonly number[],
  p: LngLat,
  hintAlongM?: number,
  windowM = 400,
): PolylineProjection {
  let best: PolylineProjection = { alongM: 0, offsetM: Infinity, segmentIndex: 0, point: line[0]! };
  const kx = Math.cos(toRad(p[1])) * 111_320;
  const ky = 110_540;
  for (let i = 0; i < line.length - 1; i++) {
    if (hintAlongM !== undefined) {
      if (cumulative[i + 1]! < hintAlongM - windowM) continue;
      if (cumulative[i]! > hintAlongM + windowM) break;
    }
    const a = line[i]!;
    const b = line[i + 1]!;
    const ax = (a[0] - p[0]) * kx;
    const ay = (a[1] - p[1]) * ky;
    const bx = (b[0] - p[0]) * kx;
    const by = (b[1] - p[1]) * ky;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2));
    const cx = ax + dx * t;
    const cy = ay + dy * t;
    const d = Math.hypot(cx, cy);
    if (d < best.offsetM) {
      const segLen = cumulative[i + 1]! - cumulative[i]!;
      best = { alongM: cumulative[i]! + segLen * t, offsetM: d, segmentIndex: i, point: interpolate(a, b, t) };
    }
  }
  // If the windowed search failed to find anything close, fall back to a full search.
  if (hintAlongM !== undefined && best.offsetM > 75) {
    const full = projectOntoPolyline(line, cumulative, p);
    if (full.offsetM < best.offsetM) return full;
  }
  return best;
}

/** Point at a given distance along a polyline, plus the heading of the segment it lies on. */
export function pointAlong(
  line: readonly LngLat[],
  cumulative: readonly number[],
  alongM: number,
): { point: LngLat; headingDeg: number } {
  const total = cumulative[cumulative.length - 1] ?? 0;
  const d = Math.max(0, Math.min(total, alongM));
  // Binary search for the segment.
  let lo = 0;
  let hi = line.length - 1;
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1;
    if (cumulative[mid]! <= d) lo = mid;
    else hi = mid;
  }
  const a = line[lo]!;
  const b = line[Math.min(lo + 1, line.length - 1)]!;
  const segLen = cumulative[Math.min(lo + 1, line.length - 1)]! - cumulative[lo]!;
  const t = segLen === 0 ? 0 : (d - cumulative[lo]!) / segLen;
  return { point: interpolate(a, b, t), headingDeg: bearingDeg(a, b) };
}

export function isValidLat(v: number): boolean {
  return Number.isFinite(v) && v >= -90 && v <= 90;
}
export function isValidLng(v: number): boolean {
  return Number.isFinite(v) && v >= -180 && v <= 180;
}
