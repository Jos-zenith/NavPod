'use client';

import 'mapbox-gl/dist/mapbox-gl.css';
import { useEffect, useRef, useState } from 'react';
import type { GeoJSONSource, Map as MapboxMap, Marker } from 'mapbox-gl';
import { cumulativeDistances } from '@/domain/navigation/geo';
import type { RouteMapProps } from './route-map.types';

/**
 * Mapbox GL JS renderer, used when NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN is set. Loaded lazily so the
 * schematic renderer (no token) does not ship mapbox-gl. If the map fails to load (bad token,
 * blocked network) it reports the failure via onFailure so the caller can fall back.
 */
export default function MapboxRouteMap({
  geometry,
  position,
  alongM,
  mode,
  stale,
  theme = 'NIGHT',
  className,
  onFailure,
}: RouteMapProps & { onFailure: (reason: string) => void }) {
  const container = useRef<HTMLDivElement>(null);
  const map = useRef<MapboxMap | null>(null);
  const marker = useRef<Marker | null>(null);
  const [ready, setReady] = useState(false);
  const token = process.env.NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN!;
  const style = theme === 'DAY' ? 'mapbox://styles/mapbox/navigation-day-v1' : 'mapbox://styles/mapbox/navigation-night-v1';

  useEffect(() => {
    let cancelled = false;
    let instance: MapboxMap | null = null;
    (async () => {
      const mapboxgl = (await import('mapbox-gl')).default;
      if (cancelled || !container.current) return;
      mapboxgl.accessToken = token;
      instance = new mapboxgl.Map({
        container: container.current,
        style,
        center: geometry[0] ?? [80.25, 13.06],
        zoom: 13,
        attributionControl: true,
        interactive: mode === 'overview',
      });
      instance.on('error', (e) => {
        const msg = (e?.error as Error | undefined)?.message ?? 'Map failed to load';
        if (/401|403|token/i.test(msg)) onFailure(msg);
      });
      instance.on('style.load', () => {
        if (cancelled || !instance) return;
        instance.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } } });
        instance.addSource('route-done', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: [] } } });
        instance.addLayer({ id: 'route-casing', type: 'line', source: 'route', paint: { 'line-color': theme === 'DAY' ? '#ffffff' : '#000000', 'line-width': 12 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
        instance.addLayer({ id: 'route-line', type: 'line', source: 'route', paint: { 'line-color': theme === 'DAY' ? '#111111' : '#ffffff', 'line-width': 7 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
        instance.addLayer({ id: 'route-done', type: 'line', source: 'route-done', paint: { 'line-color': '#6b7280', 'line-width': 6 }, layout: { 'line-cap': 'round', 'line-join': 'round' } });
        setReady(true);
      });
      const el = document.createElement('div');
      el.style.cssText = 'width:28px;height:28px';
      el.innerHTML = '<svg viewBox="-20 -24 40 46" width="28" height="28"><path d="M0,-22 L17,18 L0,8 L-17,18 Z" fill="#06c167" stroke="#080808" stroke-width="3" stroke-linejoin="round"/></svg>';
      marker.current = new mapboxgl.Marker({ element: el, rotationAlignment: 'map' });
      map.current = instance;
    })().catch((err: unknown) => onFailure(err instanceof Error ? err.message : 'Map failed to initialise'));
    return () => {
      cancelled = true;
      setReady(false);
      marker.current?.remove();
      instance?.remove();
      map.current = null;
    };
    // Recreate only when the theme (style) changes; data updates are handled below.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [style]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !geometry.length) return;
    const cum = cumulativeDistances(geometry);
    const cut = alongM ? cum.findIndex((c) => c > alongM) : 0;
    const idx = cut === -1 ? geometry.length : Math.max(0, cut);
    (m.getSource('route') as GeoJSONSource | undefined)?.setData({
      type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geometry.slice(Math.max(0, idx - 1)) },
    });
    (m.getSource('route-done') as GeoJSONSource | undefined)?.setData({
      type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: geometry.slice(0, Math.max(1, idx)) },
    });
    if (mode === 'overview' || !position) {
      const lngs = geometry.map((c) => c[0]);
      const lats = geometry.map((c) => c[1]);
      m.fitBounds([[Math.min(...lngs), Math.min(...lats)], [Math.max(...lngs), Math.max(...lats)]], { padding: 48, duration: 0 });
    }
  }, [ready, geometry, alongM, mode, position]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m || !position || !marker.current) return;
    marker.current.setLngLat([position.lng, position.lat]).setRotation(position.headingDeg ?? 0).addTo(m);
    marker.current.getElement().style.opacity = stale ? '0.45' : '1';
    if (mode === 'follow') {
      m.easeTo({
        center: [position.lng, position.lat],
        bearing: position.headingDeg ?? m.getBearing(),
        zoom: 16.2,
        pitch: 45,
        offset: [0, (container.current?.clientHeight ?? 600) * 0.2],
        duration: 1000,
        easing: (t) => t,
      });
    }
  }, [ready, position, mode, stale]);

  return <div ref={container} className={className} />;
}
