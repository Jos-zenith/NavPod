import Link from 'next/link';
import type { ReactNode } from 'react';
import { runtimeSummary } from '@/lib/config';
import { OperatorNav } from './operator-nav';
import { Tag } from './primitives';

/** Shared chrome for operator pages (simulator, devices, tests). Never used on the driver display. */
export function OperatorShell({ children, title, subtitle, actions }: { children: ReactNode; title: string; subtitle?: ReactNode; actions?: ReactNode }) {
  const env = runtimeSummary();
  return (
    <div className="min-h-dvh bg-subtle">
      <header className="sticky top-0 z-20 border-b border-line bg-white">
        <div className="mx-auto flex h-14 max-w-[1440px] items-stretch gap-6 px-4 md:px-6">
          <Link href="/" className="flex shrink-0 items-center gap-2.5 text-ink">
            <Wordmark />
          </Link>
          <OperatorNav />
          <div className="ml-auto hidden shrink-0 items-center gap-2 sm:flex">
            <Tag tone="warn">Demo · simulated data</Tag>
          </div>
        </div>
        {env.authMode === 'open' && (
          <div className="border-t border-line bg-[#fff8e8] px-4 py-1.5 text-center text-[12px] text-warn-ink md:px-6">
            Operator authentication is disabled (local development). Set POC_OPERATOR_PASSCODE before deploying.
          </div>
        )}
        {!env.routeProviderReady && (
          <div className="border-t border-line bg-[#fff1f1] px-4 py-1.5 text-center text-[12px] text-danger-ink md:px-6">
            Routing is not configured: {env.routeProviderLabel}. See README → Configuration.
          </div>
        )}
      </header>
      <main className="mx-auto max-w-[1440px] px-4 py-6 md:px-6">
        <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-ink">{title}</h1>
            {subtitle && <p className="mt-1 max-w-3xl text-sm text-muted">{subtitle}</p>}
          </div>
          {actions}
        </div>
        {children}
      </main>
    </div>
  );
}

export function Wordmark({ inverted }: { inverted?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <svg width="22" height="22" viewBox="0 0 22 22" aria-hidden>
        <rect width="22" height="22" rx="4" fill={inverted ? '#fff' : '#111'} />
        <path d="M11 4.5 16.5 17 11 14 5.5 17Z" fill={inverted ? '#111' : '#fff'} />
      </svg>
      <span className="text-[15px] font-semibold tracking-tight">
        Navigation Unit <span className="font-normal text-muted">POC</span>
      </span>
    </span>
  );
}
