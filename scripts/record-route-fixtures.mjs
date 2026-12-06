// Records REAL route responses from the public OSRM demo server for each seeded trip.
// Output is used by unit tests and by ROUTE_PROVIDER=fixture (offline / deterministic demos).
// Usage: node scripts/record-route-fixtures.mjs
import { readFile, writeFile, mkdir } from 'node:fs/promises';

const data = JSON.parse(await readFile(new URL('../data/demo-places.json', import.meta.url), 'utf8'));
const byId = Object.fromEntries(data.places.map((p) => [p.id, p]));
const outDir = new URL('../tests/fixtures/routes/', import.meta.url);
await mkdir(outDir, { recursive: true });

for (const trip of data.seededTrips) {
  const a = byId[trip.pickupId];
  const b = byId[trip.dropoffId];
  const url = `https://router.project-osrm.org/route/v1/driving/${a.lng},${a.lat};${b.lng},${b.lat}?overview=full&geometries=geojson&steps=true`;
  const res = await fetch(url, { headers: { 'User-Agent': 'ride-navigation-poc/0.1 (fixture recorder)' } });
  if (!res.ok) throw new Error(`${trip.id}: HTTP ${res.status}`);
  const body = await res.json();
  const fixture = {
    _recorded: { provider: 'osrm-demo', url, recordedAt: new Date().toISOString() },
    request: { pickup: { lat: a.lat, lng: a.lng }, dropoff: { lat: b.lat, lng: b.lng } },
    response: body,
  };
  await writeFile(new URL(`${trip.id}.json`, outDir), JSON.stringify(fixture));
  const r = body.routes?.[0];
  console.log(`${trip.id}: code=${body.code} distance=${r?.distance}m duration=${r?.duration}s steps=${r?.legs?.[0]?.steps?.length} points=${r?.geometry?.coordinates?.length}`);
  await new Promise((r) => setTimeout(r, 1200)); // respect the demo server's 1 req/s policy
}
