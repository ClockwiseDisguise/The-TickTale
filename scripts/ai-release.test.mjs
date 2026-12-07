import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { after, test } from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { describePlayerBundle, stampRelease, verifyRelease } from './ai-release.mjs';

test('remote candidate gate accepts the current player contract and rejects older contracts', () => {
  const stage = mkdtempSync(join(tmpdir(), 'ticktale-protocol-gate-'));
  after(() => rmSync(stage, { recursive: true, force: true }));
  const file = join(stage, 'release.json');
  const helper = readFileSync(new URL('./ai-release-remote.sh', import.meta.url), 'utf8');
  // Execute the production inline validator on Windows too; the full shell transaction
  // is covered by ai-release-remote.test.sh on hosts with Bash and rsync.
  const gate = helper.match(/^\s*node -e '([^']+)' "\$root\/apps\/server\/release\.json"\s*$/m)?.[1];
  assert.ok(gate, 'remote candidate validator must be exercised');
  const current = JSON.parse(readFileSync(new URL('../packages/llm/content/player/manifest.json', import.meta.url), 'utf8')).protocolVersion;
  const check = playerProtocol => {
    writeFileSync(file, JSON.stringify({ playerProtocol }));
    const result = spawnSync(process.execPath, ['-e', gate, file], { encoding: 'utf8' });
    assert.ifError(result.error);
    return result.status;
  };
  assert.equal(check(current), 0, 'current stamped candidates must pass the remote gate');
  assert.equal(check('player-turn-v5'), 1, 'previous player contracts must be rejected');
  assert.equal(check('obsolete'), 1);
});

test('detects split frontend/backend releases and verifies a paired restore on disk', async () => {
  const stage = mkdtempSync(join(tmpdir(), 'ticktale-pair-'));
  after(() => rmSync(stage, { recursive: true, force: true }));
  const live = join(stage, 'live'), backup = join(stage, 'known-good');
  const set = (path, body) => { const file = join(live, path); mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, body); };
  set('package.json', '{"name":"root"}'); set('pnpm-lock.yaml', 'lockfileVersion: 9');
  set('apps/server/package.json', '{"name":"server"}'); set('packages/characters/package.json', '{"name":"characters"}');
  set('packages/characters/src/index.ts', 'export {};');
  set('packages/content/package.json', readFileSync(new URL('../packages/content/package.json', import.meta.url)));
  set('packages/content/src/assets.mjs', readFileSync(new URL('../packages/content/src/assets.mjs', import.meta.url)));
  set('packages/persistence/package.json', '{"name":"persistence"}'); set('packages/persistence/src/index.ts', 'export {};');
  set('packages/persistence/migrations/start.sql', 'SELECT 1;');
  set('apps/web/dist/index.html', '<script src="/assets/game.js"></script>');
  set('apps/web/dist/assets/game.js', 'let edition = 1;');
  set('apps/server/src/server.ts', 'export const edition = 1;');
  set('packages/llm/package.json', '{"name":"llm"}');
  set('packages/llm/src/index.ts', 'export {};');
  const copyAsset = path => {
    const target = join(live, path);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(new URL('../' + path, import.meta.url), target, { recursive: true });
  };
  for (const path of ['packages/llm/content/player', 'packages/llm/content/storyteller', 'packages/content/role-strategies', 'packages/content/role-actions',
    'packages/content/storyteller-roles', 'packages/content/personas', 'packages/content/repository', 'packages/content/interaction-rules',
    'packages/content/manifest.json', 'packages/content/knowledge', 'apps/server/src/application/ai-player/config/timing.json']) copyAsset(path);
  const rolePath = 'packages/content/knowledge/full/roles/Saint.json';
  const roleBytes = readFileSync(join(live, rolePath));
  const old = await stampRelease(live, 'a'.repeat(40));
  assert.deepEqual(Object.keys(old).sort(), ['revision','serverSha256','webSha256','knowledgeSha256','playerProtocol','playerBundleSha256'].sort());
  await verifyRelease(live, old.revision);
  const served = join(stage, 'served');
  cpSync(join(live, 'apps/web/dist'), served, { recursive: true });
  mkdirSync(join(served, 'lobby-demo'));
  writeFileSync(join(served, 'lobby-demo/index.html'), '<main>independent preview</main>');
  writeFileSync(join(served, 'new-lobby.html'), '<main>another preview</main>');
  writeFileSync(join(served, 'assets/game.js'), 'let edition = 99;');
  await assert.rejects(verifyRelease(live, old.revision, served), error => {
    assert.equal(error.code, 'RELEASE_MISMATCH');
    assert.deepEqual(error.fields.map(row => row.field), ['webSha256']);
    assert.deepEqual(error.webDifferences.added, ['lobby-demo/index.html', 'new-lobby.html']);
    assert.deepEqual(error.webDifferences.changed, ['assets/game.js']);
    assert.deepEqual(error.webDifferences.removed, []);
    assert.match(error.message, /webSha256/);
    assert.match(error.message, /lobby-demo\/index\.html/);
    return true;
  });
  rmSync(join(served, 'assets/game.js'));
  await assert.rejects(verifyRelease(live, old.revision, served), error => {
    assert.deepEqual(error.webDifferences.removed, ['assets/game.js']);
    assert.deepEqual(error.webDifferences.changed, []);
    return true;
  });
  set('apps/web/dist/assets/game.js', 'let edition = 88;');
  await assert.rejects(verifyRelease(live, old.revision, served), error => {
    assert.equal(error.code, 'RELEASE_MISMATCH');
    assert.equal(error.webDifferences, null);
    return true;
  });
  set('apps/web/dist/assets/game.js', 'let edition = 1;');
  assert.deepEqual(JSON.parse(readFileSync(join(served, 'release.json'), 'utf8')), old);
  assert.deepEqual(await verifyRelease(live, old.revision), old);
  const repositoryPath = 'packages/content/repository/roles.json';
  const repositoryText = readFileSync(join(live, repositoryPath), 'utf8');
  for (const mutate of [
    repository => { repository.descriptions[0].text += ' Changed release rule.'; },
    repository => { repository.articles.Balloonist.sections.rules[0].text += ' Changed release article.'; },
  ]) {
    const repository = JSON.parse(repositoryText);
    mutate(repository);
    set(repositoryPath, JSON.stringify(repository));
    await assert.rejects(verifyRelease(live, old.revision));
    assert.notEqual((await describePlayerBundle(live)).playerBundleSha256, old.playerBundleSha256);
  }
  rmSync(join(live, repositoryPath));
  await assert.rejects(stampRelease(live, old.revision));
  set(repositoryPath, repositoryText);
  assert.deepEqual(await verifyRelease(live, old.revision), old);
  const interactionPath = 'packages/content/interaction-rules/official.json';
  const interactionText = readFileSync(join(live, interactionPath), 'utf8');
  const contentManifestPath = 'packages/content/manifest.json';
  const contentManifestText = readFileSync(join(live, contentManifestPath), 'utf8');
  const interactions = JSON.parse(interactionText);
  interactions.version += '-test-update';
  interactions.rules[0].publicText += ' Updated interaction.';
  const updatedInteractionText = JSON.stringify(interactions) + '\n';
  set(interactionPath, updatedInteractionText);
  await assert.rejects(stampRelease(live, old.revision), /Interaction rules version or digest mismatch/);
  const contentManifest = JSON.parse(contentManifestText);
  contentManifest.interactionRules = {version: interactions.version,
    digest: createHash('sha256').update(updatedInteractionText).digest('hex')};
  set(contentManifestPath, JSON.stringify(contentManifest));
  assert.notEqual((await describePlayerBundle(live)).playerBundleSha256, old.playerBundleSha256);
  await assert.rejects(verifyRelease(live, old.revision));
  set(interactionPath, interactionText);
  set(contentManifestPath, contentManifestText);
  assert.deepEqual(await verifyRelease(live, old.revision), old);
  const timingPath = 'apps/server/src/application/ai-player/config/timing.json';
  const originalTiming = readFileSync(join(live, timingPath), 'utf8');
  const { typingPauseMs, ...timing } = JSON.parse(originalTiming);
  const reordered = Object.fromEntries(Object.entries(timing.speechDelaysMs).reverse());
  for (const variant of [timing, { ...timing, typingPauseMs: 5000 }, { ...timing, typingPauseMs, speechDelaysMs: reordered }]) {
    set(timingPath, JSON.stringify(variant));
    assert.equal((await describePlayerBundle(live)).playerBundleSha256, old.playerBundleSha256);
  }
  set(timingPath, originalTiming);
  cpSync(live, backup, { recursive: true });
  set('apps/web/dist/assets/game.js', 'let edition = 2;');
  set('apps/server/src/server.ts', 'export const edition = 2;');
  set('apps/web/dist/index.html', '<main id="root"></main><script src="/assets/game.js"></script>');
  const candidate = await stampRelease(live, 'b'.repeat(40));
  await verifyRelease(live, candidate.revision);
  assert.notEqual(candidate.webSha256, old.webSha256);
  assert.notEqual(candidate.serverSha256, old.serverSha256);
  set('apps/web/dist/release.json', readFileSync(join(backup, 'apps/web/dist/release.json')));
  await assert.rejects(verifyRelease(live, candidate.revision));
  cpSync(backup, live, { recursive: true });
  assert.deepEqual(await verifyRelease(live, old.revision), old);
  set('packages/content/knowledge/manifest.json', '{"version":"wiki2"}');
  await assert.rejects(verifyRelease(live, old.revision));
  copyAsset('packages/content/knowledge/manifest.json');
  set(rolePath, '{"revision":4886,"paragraphs":["已经改动的正文"]}\n');
  await assert.rejects(verifyRelease(live, old.revision));
  rmSync(join(live, rolePath));
  await assert.rejects(verifyRelease(live, old.revision));
  set(rolePath, roleBytes);
  assert.deepEqual(await verifyRelease(live, old.revision), old);
  for (const path of ['packages/llm/content/player/shared/common.md', 'packages/llm/content/player/action/common-rules.md',
    'packages/content/role-strategies/imp.md', 'packages/content/role-actions/imp.md', 'packages/content/storyteller-roles/imp.md',
    'packages/content/personas/cold-recorder.json', 'apps/server/src/application/ai-player/config/timing.json']) {
    const original = readFileSync(join(live, path), 'utf8');
    rmSync(join(live, path));
    await assert.rejects(stampRelease(live, old.revision));
    set(path, path.endsWith('timing.json') ? JSON.stringify({ ...JSON.parse(original), ambientTurnsPerDay: 3 }) : original + '\n');
    await assert.rejects(verifyRelease(live, old.revision));
    const changed = await stampRelease(live, old.revision);
    assert.notEqual(changed.playerBundleSha256, old.playerBundleSha256);
    set(path, original);
    assert.deepEqual(await stampRelease(live, old.revision), old);
  }
  for (const path of ['packages/llm/content/storyteller/system.md', 'packages/llm/content/storyteller/scenarios/bluffs.md']) {
    const original = readFileSync(join(live, path), 'utf8');
    set(path, original + '\nChanged storyteller asset.\n');
    await assert.rejects(verifyRelease(live, old.revision));
    const changed = await stampRelease(live, old.revision);
    assert.notEqual(changed.serverSha256, old.serverSha256);
    set(path, original);
    assert.deepEqual(await stampRelease(live, old.revision), old);
  }
  set('apps/server/release.json', JSON.stringify({ ...old, presetsSha256: old.playerBundleSha256 }));
  await assert.rejects(verifyRelease(live, old.revision));
  set('apps/server/release.json', JSON.stringify({ ...old, playerProtocol: 'obsolete' }));
  await assert.rejects(verifyRelease(live, old.revision));
  await stampRelease(live, old.revision);
  set('packages/persistence/migrations/start.sql', 'SELECT 2;');
  await assert.rejects(verifyRelease(live, old.revision));
  set('packages/persistence/migrations/start.sql', 'SELECT 1;');
  set('apps/server/src/server.ts', 'export const edition = 3;');
  await assert.rejects(verifyRelease(live, old.revision));
});
