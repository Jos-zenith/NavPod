// Test environment: in-memory embedded Postgres + recorded route fixtures. No network access.
process.env.PGLITE_DATA_DIR = 'memory://';
process.env.ROUTE_PROVIDER = 'fixture';
delete process.env.DATABASE_URL;
delete process.env.POC_OPERATOR_PASSCODE;
delete process.env.POC_SESSION_SECRET;
delete process.env.POC_DEVICE_KEY;
delete process.env.VERCEL;
