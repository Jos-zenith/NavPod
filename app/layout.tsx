import type { Metadata, Viewport } from 'next';
// Self-hosted font: no build-time or runtime dependency on a font CDN (tablets may be offline).
import '@fontsource-variable/inter';
import './globals.css';

export const metadata: Metadata = {
  title: { default: 'Navigation Unit POC', template: '%s · Navigation Unit POC' },
  description: 'Dedicated ride-hailing navigation unit — technical proof of concept with simulated trip data.',
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: '#080808',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
