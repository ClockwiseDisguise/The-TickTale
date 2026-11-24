import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, rm, rmdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const script = fileURLToPath(new URL('./validate-five-seat.mjs', import.meta.url));

for (const flag of ['--baseline', '--wiki-cache', '--variant', '--old', '--new']) {
  test(`rejects the retired ${flag} flag before loading the room`, () => {
    const result = spawnSync(process.execPath, [script, flag], { encoding: 'utf8', timeout: 5000 });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, /Unknown option/);
    assert.equal(result.stdout, '');
  });
}

test('reserves a live artifact before sampling and rejects concurrent and repeated writes', { timeout: 5000 }, async t => {
  const { saveLiveSample } = await import('./validate-five-seat.mjs');
  const directory = await mkdtemp(join(tmpdir(), 'ticktale-live-sample-'));
  const path = join(directory, 'current-live.json');
  t.after(async () => {
    await rm(path, { force: true });
    await rmdir(directory);
  });
  let begin;
  const started = new Promise(resolve => { begin = resolve; });
  let release;
  const response = new Promise(resolve => { release = resolve; });
  let calls = 0;
  const sample = async () => {
    calls++;
    begin();
    return response;
  };
  const secret = 'synthetic"key';
  const first = saveLiveSample(path, sample, [secret]);
  try {
    await started;
    assert.equal(await readFile(path, 'utf8'), '');
    await assert.rejects(saveLiveSample(path, sample), { code: 'EEXIST' });
  } finally {
    release({ status: 'failed', calls: [{ outcome: 'captured physical request', output: secret }] });
  }
  await first;
  const saved = await readFile(path, 'utf8');
  await assert.rejects(saveLiveSample(path, sample), { code: 'EEXIST' });
  assert.equal(calls, 1);
  assert.equal(await readFile(path, 'utf8'), saved);
  assert.deepEqual(JSON.parse(saved), { status: 'failed', calls: [{ outcome: 'captured physical request', output: '[redacted]' }] });
});
