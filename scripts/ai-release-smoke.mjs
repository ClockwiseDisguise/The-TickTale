import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from '../apps/server/src/server.ts';
import { readServerConfig } from '../apps/server/src/infrastructure/env.ts';

// Run inside the runner artifact, before SSH. No production database or credentials are loaded.
const revision = process.argv[2];
assert.match(revision ?? '', /^[a-f0-9]{40}$/, 'Expected full git revision');
const build = JSON.parse(await readFile(new URL('../apps/server/release.json', import.meta.url), 'utf8'));
assert.equal(build.revision, revision);
const server = await createServer({ config: readServerConfig({ TICKTALE_STORAGE: 'memory' }) });
try {
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/health?release=1`,
    { signal: AbortSignal.timeout(10_000) });
  assert.equal(response.status, 200);
  const health = await response.json();
  assert.equal(health.ok, true);
  assert.equal(health.storage, 'memory');
  assert.deepEqual(health.release.build, build);
  console.log('RUNNER_STARTUP_SMOKE_VERIFIED ' + revision);
} finally {
  await server.shutdown();
}
