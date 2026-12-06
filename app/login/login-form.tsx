'use client';

import { useState } from 'react';
import { Button, Notice, inputClass } from '@/components/ui/primitives';
import { api } from '@/lib/client/api-client';

export function LoginForm({ next }: { next: string }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  return (
    <form
      className="mt-4 flex flex-col gap-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        setError(null);
        const res = await api('/api/auth/login', { body: { passcode } });
        setBusy(false);
        if (res.ok) window.location.assign(next);
        else setError(res.error?.message ?? 'Sign-in failed.');
      }}
    >
      <label htmlFor="passcode" className="text-[12px] font-medium text-muted">
        Passcode
      </label>
      <input id="passcode" type="password" autoComplete="current-password" className={inputClass} value={passcode} onChange={(e) => setPasscode(e.target.value)} required />
      {error && <Notice tone="danger" title={error} />}
      <Button variant="primary" type="submit" disabled={busy || !passcode}>
        {busy ? 'Signing in…' : 'Sign in'}
      </Button>
    </form>
  );
}
