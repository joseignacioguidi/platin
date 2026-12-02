// One-off correction after the deploy of issue #27 (ADR 0052): the fund prices of ArgentinaDatos
// were 1.000 times the value of one unit. The migration fixed the stored prices; this divides the
// automatic valuations written with them (and the initial balance of funds linked without what
// was paid) and gives every later valuation its yield again. Run it with --dry-run first.
//
//   Local:      pnpm nx run api:fix-fund-scale --args="--dry-run"
//   Production, from a local machine with the deployed version built (pnpm nx build api):
//               DATABASE_URL="<Neon URL>" node scripts/fix-fund-scale.mjs --dry-run
//   (In the image it also lives in /app/scripts, for a service shell.)
//
// It does not repeat the logic: it runs the API bundle (main.js) in task mode, with the same
// services that value investments, against the DATABASE_URL of the environment.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
// Next to the script in the image (/app/scripts → /app/main.js), or the local build.
const candidates = [
  resolve(here, '..', 'main.js'),
  resolve(here, '..', '..', '..', 'dist', 'apps', 'api', 'main.js'),
];
const main = candidates.find((path) => existsSync(path));
if (!main) {
  console.error(`main.js not found (looked in ${candidates.join(', ')}). Build the API first.`);
  process.exit(1);
}

const args = process.argv.slice(2);
const result = spawnSync(process.execPath, [main, '--task=fix-fund-scale', ...args], {
  stdio: 'inherit',
  cwd: join(dirname(main)),
});
process.exit(result.status ?? 1);
