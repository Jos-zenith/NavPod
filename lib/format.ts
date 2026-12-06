/** Display formatting tuned for glanceability: few significant digits, stable widths. */

export function formatDistance(m: number | null | undefined): { value: string; unit: string } {
  if (m === null || m === undefined || !Number.isFinite(m)) return { value: '—', unit: '' };
  if (m < 100) return { value: String(Math.max(0, Math.round(m / 5) * 5)), unit: 'm' };
  if (m < 1000) return { value: String(Math.round(m / 10) * 10), unit: 'm' };
  if (m < 10_000) return { value: (m / 1000).toFixed(1), unit: 'km' };
  return { value: String(Math.round(m / 1000)), unit: 'km' };
}

export const distanceText = (m: number | null | undefined) => {
  const d = formatDistance(m);
  return d.unit ? `${d.value} ${d.unit}` : d.value;
};

export function durationText(s: number | null | undefined): string {
  if (s === null || s === undefined || !Number.isFinite(s)) return '—';
  const min = Math.max(0, Math.round(s / 60));
  if (min < 1) return '<1 min';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

export function clockText(date: Date): string {
  return date.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', hour12: false });
}

export function timeWithSeconds(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
}

export function agoText(ms: number): string {
  if (!Number.isFinite(ms)) return '—';
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s} s ago`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.floor(m / 60);
  return `${h} h ago`;
}

export function shortId(id: string): string {
  return id.slice(0, 8);
}

export function humanize(code: string): string {
  return code.replace(/_/g, ' ').toLowerCase().replace(/^\w/, (c) => c.toUpperCase());
}
