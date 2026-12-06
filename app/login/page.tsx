import type { Metadata } from 'next';
import { Wordmark } from '@/components/ui/operator-shell';
import { authConfig } from '@/lib/auth/session';
import { LoginForm } from './login-form';

export const dynamic = 'force-dynamic';
export const metadata: Metadata = { title: 'Operator sign-in' };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  const cfg = authConfig();
  const safeNext = next && next.startsWith('/') && !next.startsWith('//') ? next : '/simulator';
  return (
    <main className="flex min-h-dvh items-center justify-center bg-subtle p-4">
      <div className="w-full max-w-sm rounded-md border border-line bg-white p-6">
        <Wordmark />
        <h1 className="mt-6 text-xl font-semibold">Operator sign-in</h1>
        {cfg.mode === 'locked' ? (
          <p className="mt-3 text-sm text-danger-ink">{cfg.reason}</p>
        ) : cfg.mode === 'open' ? (
          <p className="mt-3 text-sm text-muted">
            Authentication is disabled in this local environment. <a className="underline" href={safeNext}>Continue</a>
          </p>
        ) : (
          <LoginForm next={safeNext} />
        )}
      </div>
    </main>
  );
}
