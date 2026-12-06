// Builds and starts the app for E2E with an isolated, freshly created database.
import { rmSync } from 'node:fs';
import { spawnSync, spawn } from 'node:child_process';

const port = process.argv[2] ?? '3200';
const env = {
  ...process.env,
  ROUTE_PROVIDER: 'fixture',
  PGLITE_DATA_DIR: '.data/e2e',
  POC_DEMO_MODE: 'true',
  NEXT_PUBLIC_MAPBOX_PUBLIC_TOKEN: '',
  DATABASE_URL: '',
  POC_OPERATOR_PASSCODE: '',
};
rmSync('.data/e2e', { recursive: true, force: true });
if (!process.env.E2E_SKIP_BUILD) {
  const build = spawnSync('npx', ['next', 'build'], { stdio: 'inherit', env, shell: true });
  if (build.status !== 0) process.exit(build.status ?? 1);
}
const server = spawn('npx', ['next', 'start', '-p', port], { stdio: 'inherit', env, shell: true });
const stop = () => server.kill();
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
server.on('exit', (code) => process.exit(code ?? 0));
