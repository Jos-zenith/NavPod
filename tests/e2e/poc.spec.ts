import { expect, test } from '@playwright/test';
import { DEVICE, dismissTerminal, openDisplay, resetDevice } from './helpers';

test.beforeEach(async ({ request }) => {
  await resetDevice(request);
});

test('home page identifies the POC and its simulated data', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByText('Demo · simulated data')).toBeVisible();
  for (const name of ['Trip simulator', 'Driver display', 'Device console', 'Test results']) {
    await expect(page.getByRole('link', { name: new RegExp(name) })).toBeVisible();
  }
});

test('Journey A + B: simulator trip drives the display from assigned to completed', async ({ page, browser }) => {
  const { ctx, page: display } = await openDisplay(browser);
  await dismissTerminal(display);
  await expect(display.getByTestId('idle-screen')).toBeVisible();

  await page.goto('/simulator');
  await page.getByText('PRD reference route').click();
  await page.getByTestId('create-trip').click();

  await expect(display.getByTestId('assigned-title')).toBeVisible();
  await expect(display.getByTestId('simulated-label')).toBeVisible();

  await page.getByTestId('trip-controls').getByRole('button', { name: 'Start' }).click();
  await expect(display.getByTestId('phase-label')).toHaveText(/navigating/i);
  await expect(display.getByTestId('maneuver-instruction')).not.toBeEmpty();
  await expect(display.getByTestId('maneuver-distance')).toContainText(/\d/);
  await expect(display.getByTestId('eta')).toContainText(/\d\d:\d\d/);
  await expect(display.getByTestId('gps-indicator')).toHaveText(/^gps$/i);

  // Manoeuvre progression: the instruction changes as the simulated vehicle advances.
  await page.getByRole('radio', { name: '20×' }).click();
  const first = await display.getByTestId('maneuver-instruction').textContent();
  await expect.poll(async () => display.getByTestId('maneuver-instruction').textContent(), { timeout: 30_000 }).not.toBe(first);

  // Pause / resume is reflected on the display.
  await page.getByTestId('trip-controls').getByRole('button', { name: 'Pause' }).click();
  await expect(display.getByTestId('phase-label')).toHaveText(/paused/i);
  await page.getByTestId('trip-controls').getByRole('button', { name: 'Resume' }).click();
  await expect(display.getByTestId('phase-label')).toHaveText(/^navigating$/i);

  // Geofence arrival (route ≈ 5 min of driving; 20× ≈ 15 s).
  await expect(display.getByTestId('arrived-panel')).toBeVisible({ timeout: 60_000 });
  await expect(page.getByTestId('trip-controls').getByRole('button', { name: 'Complete' })).toBeEnabled();
  await page.getByTestId('trip-controls').getByRole('button', { name: 'Complete' }).click();
  await expect(display.getByTestId('terminal-completed')).toBeVisible();
  await expect(display.getByTestId('maneuver-instruction')).toHaveCount(0);

  await display.getByRole('button', { name: 'Return to idle' }).click();
  await expect(display.getByTestId('idle-screen')).toBeVisible();

  // Timeline recorded the lifecycle.
  for (const t of ['Trip assigned', 'Trip started', 'Trip paused', 'Trip resumed', 'Trip arrived', 'Trip completed']) {
    await expect(page.getByTestId('timeline').getByText(t, { exact: true })).toBeVisible();
  }
  await ctx.close();
});

test('Journey D: cancellation clears obsolete guidance', async ({ page, browser }) => {
  const { ctx, page: display } = await openDisplay(browser);
  await page.goto('/simulator');
  await page.getByText('Central station to Marina').click();
  await page.getByTestId('create-trip').click();
  await expect(display.getByTestId('assigned-title')).toBeVisible();
  await page.getByTestId('trip-controls').getByRole('button', { name: 'Start' }).click();
  await expect(display.getByTestId('maneuver-instruction')).toBeVisible();

  await page.getByTestId('trip-controls').getByRole('button', { name: 'Cancel trip' }).click();
  await expect(display.getByTestId('terminal-cancelled')).toBeVisible();
  await expect(display.getByTestId('maneuver-instruction')).toHaveCount(0);
  await expect(display.getByTestId('guidance-panel')).toHaveCount(0);
  await ctx.close();
});

test('Journey C: network loss shows an explicit stale state and recovery restores live state', async ({ request, browser }) => {
  const { ctx, page: display } = await openDisplay(browser);
  const created = await request.post('/api/trips', {
    data: { source: 'SIMULATOR', deviceId: DEVICE, pickup: { lat: 13.0604, lng: 80.2496, label: 'Demo pickup' }, dropoff: { lat: 13.0418, lng: 80.2341, label: 'T. Nagar' } },
  });
  expect(created.status()).toBe(201);
  const { tripId } = await created.json();
  await request.post(`/api/trips/${tripId}/events`, { data: { type: 'TRIP_STARTED', source: 'SIMULATOR' } });
  await request.post(`/api/trips/${tripId}/events`, { data: { type: 'LOCATION_UPDATED', source: 'SIMULATOR', payload: { lat: 13.06035, lng: 80.249424 } } });
  await expect(display.getByTestId('maneuver-instruction')).toBeVisible();

  // Client-side network loss.
  await ctx.setOffline(true);
  await expect(display.getByTestId('stale-banner')).toBeVisible({ timeout: 15_000 });
  await expect(display.getByTestId('link-indicator')).toHaveText(/connection lost/i);
  await expect(display.getByTestId('guidance-panel')).toHaveAttribute('data-stale', 'true');
  await expect(display.getByText('ETA unavailable')).toBeVisible();

  // Server-authoritative state changes while the display is offline…
  await request.post(`/api/trips/${tripId}/events`, { data: { type: 'TRIP_CANCELLED', source: 'SIMULATOR' } });
  await ctx.setOffline(false);
  // …and is what the display shows after reconnecting.
  await expect(display.getByTestId('terminal-cancelled')).toBeVisible({ timeout: 15_000 });
  await expect(display.getByTestId('link-indicator')).toHaveText(/live/i);

  // Reconnection and stale indication were reported to the server.
  await expect
    .poll(async () => {
      const r = await request.get(`/api/events?deviceId=${DEVICE}&type=HOST_RECONNECTED,STALE_STATE_SHOWN&limit=10`);
      return new Set((await r.json()).events.map((e: { eventType: string }) => e.eventType)).size;
    })
    .toBe(2);
  await ctx.close();
});

test('simulated server outage from the simulator is shown on the display', async ({ page, browser }) => {
  const { ctx, page: display } = await openDisplay(browser);
  await page.goto('/simulator');
  await page.getByTestId('outage-15').click();
  await expect(display.getByTestId('link-indicator')).toHaveText(/connection lost/i, { timeout: 15_000 });
  await page.getByTestId('restore-network').click();
  await expect(display.getByTestId('link-indicator')).toHaveText(/live/i, { timeout: 15_000 });
  await ctx.close();
});

test('device console: brightness command is acknowledged and link loss reaches the display', async ({ page, browser }) => {
  const { ctx, page: display } = await openDisplay(browser);
  await expect(display.getByTestId('unit-indicator')).toHaveText(/^unit$/i, { timeout: 20_000 });

  await page.goto('/devices');
  await page.getByRole('radio', { name: 'DAY' }).click();
  await page.getByTestId('send-command').click();
  await expect(page.getByTestId('command-table').getByText('Acknowledged').first()).toBeVisible({ timeout: 20_000 });
  await expect(display.locator('.display-root')).toHaveAttribute('data-theme', 'DAY', { timeout: 15_000 });

  await page.getByRole('radio', { name: 'Disconnected' }).click();
  await expect(display.getByTestId('unit-indicator')).toHaveText(/unit offline/i, { timeout: 15_000 });
  await expect(page.getByTestId('peripheral-status')).toHaveText(/offline/i, { timeout: 15_000 });
  await page.getByRole('radio', { name: 'Connected' }).click();
  await expect(display.getByTestId('unit-indicator')).toHaveText(/^unit$/i, { timeout: 20_000 });

  // Return to AUTO so later runs start from the default.
  await page.getByRole('radio', { name: 'AUTO' }).click();
  await page.getByTestId('send-command').click();
  await ctx.close();
});

test('events export as CSV', async ({ request }) => {
  const res = await request.get(`/api/events/export?deviceId=${DEVICE}`);
  expect(res.status()).toBe(200);
  expect(res.headers()['content-type']).toContain('text/csv');
  expect((await res.text()).split('\r\n')[0]).toBe('seq,event_id,occurred_at,received_at,event_type,source,trip_id,device_id,payload_json');
});

for (const viewport of [
  { width: 1280, height: 800 },
  { width: 1024, height: 600 },
]) {
  test(`display fits a ${viewport.width}×${viewport.height} landscape screen without scrolling`, async ({ request, browser }) => {
    const { ctx, page: display } = await openDisplay(browser, viewport);
    const created = await request.post('/api/trips', {
      data: {
        source: 'SIMULATOR',
        deviceId: DEVICE,
        pickup: { lat: 13.0067, lng: 80.2206, label: 'Guindy' },
        dropoff: { lat: 12.9941, lng: 80.1709, label: 'Chennai airport (MAA)' },
        replaceActive: true,
      },
    });
    expect(created.status()).toBe(201);
    const { tripId } = await created.json();
    await request.post(`/api/trips/${tripId}/events`, { data: { type: 'TRIP_STARTED', source: 'SIMULATOR' } });
    await request.post(`/api/trips/${tripId}/events`, { data: { type: 'LOCATION_UPDATED', source: 'SIMULATOR', payload: { lat: 13.0067, lng: 80.2206 } } });
    await expect(display.getByTestId('maneuver-instruction')).toBeVisible();
    const overflow = await display.evaluate(() => ({
      x: document.documentElement.scrollWidth > window.innerWidth,
      y: document.documentElement.scrollHeight > window.innerHeight,
    }));
    expect(overflow).toEqual({ x: false, y: false });
    for (const id of ['maneuver-distance', 'maneuver-instruction', 'eta', 'destination', 'link-indicator', 'gps-indicator']) {
      await expect(display.getByTestId(id)).toBeInViewport();
    }
    await display.screenshot({ path: `test-results/display-${viewport.width}x${viewport.height}.png` });
    await ctx.close();
  });
}
