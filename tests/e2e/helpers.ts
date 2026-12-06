import { expect, type APIRequestContext, type Browser, type Page } from '@playwright/test';

export const DEVICE = '00000000-0000-0000-0000-000000000001';

/** Leaves the demo device idle: no active trip, peripheral linked, no simulated outage. */
export async function resetDevice(request: APIRequestContext) {
  const res = await request.get(`/api/trips?deviceId=${DEVICE}&limit=1`);
  const { trips } = await res.json();
  const t = trips[0];
  if (t && ['ASSIGNED', 'NAVIGATING', 'ARRIVED'].includes(t.status)) {
    await request.post(`/api/trips/${t.id}/events`, { data: { type: 'TRIP_CANCELLED', source: 'SIMULATOR', payload: { reason: 'E2E reset' } } });
  }
  await request.patch(`/api/devices/${DEVICE}/mock`, { data: { peripheralLinked: true, networkOutageSeconds: 0, ambientLux: 5 } });
}

/** Opens the driver display in its own landscape tablet-sized context. */
export async function openDisplay(browser: Browser, viewport = { width: 1280, height: 800 }) {
  const ctx = await browser.newContext({ viewport, baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3200' });
  const page = await ctx.newPage();
  await page.goto(`/display/${DEVICE}`);
  await expect(page.getByTestId('link-indicator')).toHaveText(/live/i);
  return { ctx, page };
}

export async function dismissTerminal(display: Page) {
  const btn = display.getByRole('button', { name: 'Return to idle' });
  if (await btn.isVisible()) await btn.click();
}
