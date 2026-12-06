'use client';

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-2xl font-semibold">Something went wrong</p>
      <p className="max-w-md text-muted">{error.digest ? `Reference ${error.digest}` : 'An unexpected error occurred.'}</p>
      <button type="button" onClick={reset} className="mt-2 rounded-md border border-line px-4 py-2">
        Try again
      </button>
    </main>
  );
}
