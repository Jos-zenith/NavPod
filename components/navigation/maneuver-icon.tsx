/**
 * Manoeuvre glyphs drawn for glanceability: one thick stroke, one arrowhead, no decoration.
 * Geometry: a stem rising from the bottom, bending at the junction toward the exit direction.
 */

const ANGLE: Record<string, number> = {
  straight: 0,
  'slight right': 45,
  right: 90,
  'sharp right': 135,
  'slight left': -45,
  left: -90,
  'sharp left': -135,
};

function directionFor(type: string, modifier: string | null): number | 'uturn' | 'arrive' | 'roundabout' {
  if (type === 'arrive') return 'arrive';
  if (type === 'roundabout' || type === 'rotary' || type === 'roundabout turn') return 'roundabout';
  if (modifier === 'uturn') return 'uturn';
  if (type === 'depart' || type === 'new name' || type === 'notification' || type === 'use lane') return 0;
  if (type === 'fork' || type === 'on ramp' || type === 'off ramp' || type === 'merge') {
    if (modifier?.includes('left')) return -45;
    if (modifier?.includes('right')) return 45;
    return 0;
  }
  return ANGLE[modifier ?? 'straight'] ?? 0;
}

function arrowHead(x: number, y: number, deg: number, size: number) {
  const r = (deg * Math.PI) / 180;
  const dx = Math.sin(r);
  const dy = -Math.cos(r);
  const px = -dy;
  const py = dx;
  const tip = [x + dx * size * 0.9, y + dy * size * 0.9];
  const l = [x + px * size * 0.75, y + py * size * 0.75];
  const rr = [x - px * size * 0.75, y - py * size * 0.75];
  return `${tip[0]},${tip[1]} ${l[0]},${l[1]} ${rr[0]},${rr[1]}`;
}

export function ManeuverIcon({
  type,
  modifier,
  exit,
  size = 96,
  className,
  title,
}: {
  type: string;
  modifier: string | null;
  exit?: number | null;
  size?: number;
  className?: string;
  title?: string;
}) {
  const dir = directionFor(type, modifier);
  const stroke = 'currentColor';
  const sw = 5.5;
  let body: React.ReactNode;

  if (dir === 'arrive') {
    body = (
      <>
        <path d="M17 42V7" stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        <path d="M17 8h19l-4.5 7 4.5 7H17z" fill={stroke} />
      </>
    );
  } else if (dir === 'uturn') {
    // Drawn as a right-hand U-turn (left-hand traffic, e.g. India).
    body = (
      <>
        <path d="M16 43V21a8 8 0 0 1 16 0v10" fill="none" stroke={stroke} strokeWidth={sw} strokeLinecap="round" strokeLinejoin="round" />
        <polygon points={arrowHead(32, 33, 180, 8)} fill={stroke} />
      </>
    );
  } else if (dir === 'roundabout') {
    const a = ANGLE[modifier ?? 'straight'] ?? 0;
    const r = (a * Math.PI) / 180;
    const cx = 24;
    const cy = 21;
    const R = 8;
    const sx = cx + Math.sin(r) * R;
    const sy = cy - Math.cos(r) * R;
    const ex = cx + Math.sin(r) * (R + 9);
    const ey = cy - Math.cos(r) * (R + 9);
    body = (
      <>
        <circle cx={cx} cy={cy} r={R} fill="none" stroke={stroke} strokeWidth={4} opacity={0.55} />
        <path d={`M24 44V${cy + R}`} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        <path d={`M${sx} ${sy}L${ex} ${ey}`} stroke={stroke} strokeWidth={sw} strokeLinecap="round" />
        <polygon points={arrowHead(ex, ey, a, 7)} fill={stroke} />
        {exit ? (
          <text x="44" y="46" textAnchor="end" fontSize="11" fontWeight="700" fill={stroke}>
            {exit}
          </text>
        ) : null}
      </>
    );
  } else {
    const a = dir;
    const r = (a * Math.PI) / 180;
    const jx = 24;
    const jy = Math.abs(a) > 100 ? 30 : 24;
    const len = Math.abs(a) > 100 ? 13 : 15;
    const ex = jx + Math.sin(r) * len;
    const ey = jy - Math.cos(r) * len;
    body = (
      <>
        <path
          d={`M24 44L${jx} ${jy}L${ex} ${ey}`}
          fill="none"
          stroke={stroke}
          strokeWidth={sw}
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <polygon points={arrowHead(ex, ey, a, 8)} fill={stroke} />
      </>
    );
  }

  return (
    <svg
      viewBox="0 0 48 48"
      width={size}
      height={size}
      className={className}
      role={title ? 'img' : undefined}
      aria-label={title}
      aria-hidden={title ? undefined : true}
    >
      {body}
    </svg>
  );
}
