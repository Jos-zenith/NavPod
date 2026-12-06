'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { cx } from './primitives';

const LINKS = [
  { href: '/simulator', label: 'Simulator' },
  { href: '/display/00000000-0000-0000-0000-000000000001', label: 'Driver display', match: '/display' },
  { href: '/devices', label: 'Devices' },
  { href: '/tests', label: 'Test results' },
];

export function OperatorNav() {
  const path = usePathname();
  return (
    <nav aria-label="Primary" className="-mb-px flex items-stretch gap-1 overflow-x-auto">
      {LINKS.map((l) => {
        const active = path.startsWith(l.match ?? l.href);
        return (
          <Link
            key={l.href}
            href={l.href}
            target={l.match === '/display' ? '_blank' : undefined}
            className={cx(
              'flex items-center border-b-2 px-3 text-sm whitespace-nowrap transition-colors',
              active ? 'border-ink font-medium text-ink' : 'border-transparent text-muted hover:text-ink',
            )}
          >
            {l.label}
            {l.match === '/display' && <span className="ml-1 text-muted" aria-label="opens in new tab">↗</span>}
          </Link>
        );
      })}
    </nav>
  );
}
