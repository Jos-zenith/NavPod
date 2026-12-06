import Link from 'next/link';

export default function NotFound() {
  return (
    <main className="flex min-h-dvh flex-col items-center justify-center gap-3 p-8 text-center">
      <p className="text-2xl font-semibold">Not found</p>
      <p className="text-muted">The page or device does not exist.</p>
      <Link href="/" className="mt-2 underline underline-offset-4">
        Back to POC home
      </Link>
    </main>
  );
}
