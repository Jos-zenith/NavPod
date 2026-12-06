'use client';

import dynamic from 'next/dynamic';
import { useState } from 'react';
import type { RouteMapProps } from './route-map.types';
import { SchematicMap } from './schematic-map';

const MapboxRouteMap = dynamic(() => import('./mapbox-map'), { ssr: false });
const HAS_TOKEN = !!process.env.NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN;

/**
 * Chooses the renderer: Mapbox GL when a public token is configured, otherwise the schematic SVG
 * renderer. If Mapbox fails at runtime (invalid token, blocked tiles) it falls back to schematic
 * rather than showing a blank map.
 */
export function RouteMap(props: RouteMapProps & { palette?: 'display' | 'light' }) {
  const [failed, setFailed] = useState<string | null>(null);
  if (!HAS_TOKEN || failed) return <SchematicMap {...props} />;
  return <MapboxRouteMap {...props} onFailure={setFailed} />;
}
