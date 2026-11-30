import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { it } from 'vitest';
import { createOfficialRegistry } from '@ticktale/characters';
import { describePlayerBundle } from '../../../../scripts/ai-release.mjs';
import { createServer } from '../../src/server.js';
import { readServerConfig } from '../../src/infrastructure/env.js';
import { loadRoomPlayerContent, roomPlayerBundle } from '../../src/application/ai-player/runtime/player-content.js';
import { startupPlayerTiming } from '../../src/application/ai-player/runtime/player-timing.js';

const root = fileURLToPath(new URL('../../../../', import.meta.url));

it('matches the independently stamped bundle to the actual startup loaders, including repository roles', async () => {
  const stamped = await describePlayerBundle(root);
  const content = await loadRoomPlayerContent(createOfficialRegistry().all().map(role => role.id));
  const actual = roomPlayerBundle(content, startupPlayerTiming());
  assert.deepEqual(stamped, { playerProtocol: actual.playerProtocol, playerBundleSha256: actual.playerBundleSha256 });
});

it('starts the real server and answers health with the independently stamped release bundle', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'ticktale-release-startup-'));
  let server;
  try {
    const stamp = join(directory, 'release.json');
    const build = { revision: 'a'.repeat(40), serverSha256: 'b'.repeat(64), webSha256: 'c'.repeat(64),
      knowledgeSha256: 'd'.repeat(64), ...await describePlayerBundle(root) };
    await writeFile(stamp, JSON.stringify(build));
    server = await createServer({ config: readServerConfig({ TICKTALE_STORAGE: 'memory' }), releaseStampFile: stamp,
      releaseDrainFile: join(directory, 'drain'), releaseVerificationFile: join(directory, 'verify') });
    await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
    const response = await fetch('http://127.0.0.1:' + server.address().port + '/api/health?release=1');
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.equal(health.ok, true);
    assert.equal(health.storage, 'memory');
    assert.deepEqual(health.release.build, build);
  } finally {
    await server?.shutdown();
    await rm(directory, { recursive: true, force: true });
  }
});
