'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { cumulativeDistances, pointAlong, type LngLat } from '@/domain/navigation/geo';
import type { RouteMapProps } from './route-map.types';

/**
 * Token-free route renderer (SVG). Draws the route geometry, travelled portion, next manoeuvre,
 * destination and current position. It has no basemap (streets, labels) and says so on screen.
 *  - mode "follow": course-up, vehicle anchored low in the frame (driving view)
 *  - mode "overview": north-up, fitted to the whole route
 */

const FOLLOW_VIEW_HEIGHT_M = 650;

/** Continues an unbounded heading so successive values differ by at most 180°. */
export function unwrapHeading(previous: number, next: number): number {
  const delta = ((((next - previous) % 360) + 540) % 360) - 180;
  return previous + delta;
}

interface Palette {
  bg: string;
  grid: string;
  route: string;
  casing: string;
  done: string;
  marker: string;
  markerStroke: string;
  muted: string;
}

const PALETTES: Record<'display' | 'light', Palette> = {
  display: {
    bg: 'var(--d-bg)',
    grid: 'var(--d-grid)',
    route: 'var(--d-route)',
    casing: 'var(--d-route-casing)',
    done: 'var(--d-route-done)',
    marker: 'var(--d-ok)',
    markerStroke: 'var(--d-bg)',
    muted: 'var(--d-muted)',
  },
  light: {
    bg: '#ffffff',
    grid: '#f0f0f0',
    route: '#111111',
    casing: '#ffffff',
    done: '#c9c9c9',
    marker: '#06c167',
    markerStroke: '#ffffff',
    muted: '#6b7280',
  },
};

export function SchematicMap({
  geometry,
  position,
  alongM,
  nextManeuver,
  mode,
  stale,
  palette = 'display',
  className,
}: RouteMapProps & { palette?: 'display' | 'light' }) {
  const ref = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ w: 800, h: 600 });
  const colors = PALETTES[palette];

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => {
      if (entry) setSize({ w: Math.max(1, entry.contentRect.width), h: Math.max(1, entry.contentRect.height) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Local metric projection around the route's centre.
  const proj = useMemo(() => {
    if (!geometry.length) return null;
    let minLng = Infinity, maxLng = -Infinity, minLat = Infinity, maxLat = -Infinity;
    for (const [lng, lat] of geometry) {
      minLng = Math.min(minLng, lng);
      maxLng = Math.max(maxLng, lng);
      minLat = Math.min(minLat, lat);
      maxLat = Math.max(maxLat, lat);
    }
    const lng0 = (minLng + maxLng) / 2;
    const lat0 = (minLat + maxLat) / 2;
    const kx = Math.cos((lat0 * Math.PI) / 180) * 111_320;
    const ky = 110_540;
    const p = (c: LngLat): [number, number] => [(c[0] - lng0) * kx, -(c[1] - lat0) * ky];
    const pts = geometry.map(p);
    const xs = pts.map((q) => q[0]);
    const ys = pts.map((q) => q[1]);
    return {
      p,
      pts,
      bbox: { minX: Math.min(...xs), maxX: Math.max(...xs), minY: Math.min(...ys), maxY: Math.max(...ys) },
      cumulative: cumulativeDistances(geometry),
    };
  }, [geometry]);

  // Unwrap heading so CSS rotation interpolates the short way (359° → 1° is +2°, not −358°).
  const rawHeading = position?.headingDeg ?? null;
  const [headingState, setHeadingState] = useState<{ raw: number | null; unwrapped: number }>({ raw: null, unwrapped: 0 });
  if (rawHeading !== null && rawHeading !== headingState.raw) {
    setHeadingState({ raw: rawHeading, unwrapped: unwrapHeading(headingState.unwrapped, rawHeading) });
  }
  const heading = headingState.unwrapped;

  if (!proj) return <div ref={ref} className={className} />;

  const pathOf = (pts: [number, number][]) => (pts.length ? `M${pts.map((q) => `${q[0].toFixed(1)},${q[1].toFixed(1)}`).join('L')}` : '');

  // Split into travelled / remaining at alongM.
  let donePts: [number, number][] = [];
  let todoPts = proj.pts;
  if (alongM !== null && alongM !== undefined && alongM > 0) {
    const split = pointAlong(geometry, proj.cumulative, alongM);
    const idx = proj.cumulative.findIndex((c) => c > alongM);
    const cut = idx === -1 ? proj.pts.length : idx;
    const sp = proj.p(split.point);
    donePts = [...proj.pts.slice(0, cut), sp];
    todoPts = [sp, ...proj.pts.slice(cut)];
  }

  const { minX, maxX, minY, maxY } = proj.bbox;
  const pos = position ? proj.p([position.lng, position.lat]) : null;
  const followable = mode === 'follow' && pos;

  let transform: string;
  let scale: number;
  if (followable) {
    scale = size.h / FOLLOW_VIEW_HEIGHT_M;
    transform = `translate(${size.w / 2}px, ${size.h * 0.7}px) rotate(${-heading}deg) scale(${scale}) translate(${-pos[0]}px, ${-pos[1]}px)`;
  } else {
    const pad = 0.12;
    const w = Math.max(maxX - minX, 50);
    const h = Math.max(maxY - minY, 50);
    scale = Math.min((size.w * (1 - 2 * pad)) / w, (size.h * (1 - 2 * pad)) / h);
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    transform = `translate(${size.w / 2}px, ${size.h / 2}px) scale(${scale}) translate(${-cx}px, ${-cy}px)`;
  }

  // 200 m reference grid in world space so motion is perceptible without a basemap.
  const GRID = 200;
  const gx0 = Math.floor((minX - 3000) / GRID) * GRID;
  const gx1 = Math.ceil((maxX + 3000) / GRID) * GRID;
  const gy0 = Math.floor((minY - 3000) / GRID) * GRID;
  const gy1 = Math.ceil((maxY + 3000) / GRID) * GRID;
  let grid = '';
  for (let x = gx0; x <= gx1; x += GRID) grid += `M${x},${gy0}V${gy1}`;
  for (let y = gy0; y <= gy1; y += GRID) grid += `M${gx0},${y}H${gx1}`;

  const next = nextManeuver ? proj.p(nextManeuver) : null;
  const start = proj.pts[0]!;
  const end = proj.pts[proj.pts.length - 1]!;
  const px = (n: number) => n / scale; // screen px → world units inside the scaled group
  const routeW = followable ? 14 : 5;

  return (
    <div ref={ref} className={className} style={{ position: 'relative', overflow: 'hidden', background: colors.bg }}>
      <svg width={size.w} height={size.h} style={{ display: 'block' }} aria-label="Route map (schematic)" role="img">
        <g
          className="no-theme-transition"
          style={{ transform, transformOrigin: '0 0', transition: followable ? 'transform 1s linear' : 'none' }}
        >
          <path d={grid} stroke={colors.grid} strokeWidth={px(1)} fill="none" />
          {donePts.length > 1 && (
            <path d={pathOf(donePts)} stroke={colors.done} strokeWidth={px(routeW)} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          )}
          <path d={pathOf(todoPts)} stroke={colors.casing} strokeWidth={px(routeW + 4)} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          <path d={pathOf(todoPts)} stroke={colors.route} strokeWidth={px(routeW)} fill="none" strokeLinecap="round" strokeLinejoin="round" />
          {mode === 'overview' && <circle cx={start[0]} cy={start[1]} r={px(6)} fill={colors.casing} stroke={colors.route} strokeWidth={px(3)} />}
          {next && followable && (
            <circle cx={next[0]} cy={next[1]} r={px(10)} fill={colors.casing} stroke={colors.route} strokeWidth={px(4)} />
          )}
          <rect x={end[0] - px(8)} y={end[1] - px(8)} width={px(16)} height={px(16)} fill={colors.route} stroke={colors.casing} strokeWidth={px(3)} />
          {pos && !followable && (
            <g transform={`translate(${pos[0]} ${pos[1]}) rotate(${position?.headingDeg ?? 0}) scale(${px(1)})`}>
              <path d="M0,-13 L10,11 L0,5 L-10,11 Z" fill={stale ? colors.muted : colors.marker} stroke={colors.markerStroke} strokeWidth={2.5} strokeLinejoin="round" />
            </g>
          )}
        </g>
        {followable && (
          <g transform={`translate(${size.w / 2} ${size.h * 0.7})`}>
            <path
              d="M0,-22 L17,18 L0,8 L-17,18 Z"
              fill={stale ? 'none' : colors.marker}
              stroke={stale ? colors.muted : colors.markerStroke}
              strokeWidth={stale ? 3 : 3.5}
              strokeLinejoin="round"
              strokeDasharray={stale ? '5 4' : undefined}
            />
          </g>
        )}
      </svg>
      <span
        className="pointer-events-none absolute right-3 bottom-2 text-[10px] font-semibold tracking-[0.08em] uppercase"
        style={{ color: colors.muted }}
      >
        Schematic · no basemap
      </span>
    </div>
  );
}
