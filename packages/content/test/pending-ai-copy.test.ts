import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { expect, it } from 'vitest';
import { contentAssetPaths } from '../src/assets.mjs';
import { loadContentCards } from '../src/card-assets.js';

async function fixture(run: (root: URL) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'ticktale-pending-copy-'));
  const root = pathToFileURL(directory + sep);
  try {
    const source = contentAssetPaths().root;
    const manifest = JSON.parse(await readFile(new URL('manifest.json', source), 'utf8'));
    Object.assign(manifest, { roleStrategies: ['unknown', 'cultleader'], roleActions: ['imp', 'cultleader'], storytellerRoles: ['mayor'], personas: ['cold-recorder'], pendingAiCopy: ['cultleader'] });
    for (const path of ['knowledge', 'interaction-rules', 'role-strategies', 'role-actions', 'storyteller-roles', 'personas']) await mkdir(new URL(path + '/', root));
    for (const path of ['knowledge/manifest.json', 'interaction-rules/official.json', 'role-strategies/unknown.md', 'role-actions/imp.md', 'storyteller-roles/mayor.md', 'personas/cold-recorder.json']) await cp(new URL(path, source), new URL(path, root));
    await writeFile(new URL('manifest.json', root), JSON.stringify(manifest));
    await writeFile(new URL('role-strategies/cultleader.md', root), '');
    await writeFile(new URL('role-actions/cultleader.md', root), '');
    await run(root);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

it('loads explicitly pending empty cards and exposes their state without supplying copy', () => fixture(async root => {
  const snapshot = await loadContentCards(root);
  expect(snapshot).toMatchObject({ pendingAiCopy: ['cultleader'], strategies: { cultleader: '' }, roleActions: { cultleader: '' } });
  expect(snapshot.strategies.unknown).not.toBe('');
  expect(snapshot.roleActions.imp).not.toBe('');
  expect(Object.isFrozen(snapshot.pendingAiCopy)).toBe(true);
}));

it.each(['role-strategies/unknown.md', 'role-actions/imp.md', 'storyteller-roles/mayor.md'])('keeps the existing nonempty contract for %s', path => fixture(async root => {
  await writeFile(new URL(path, root), ' \r\n\t');
  await expect(loadContentCards(root)).rejects.toThrow(/Empty asset/);
}));

it('still rejects missing pending files and empty cards whose pending state was removed', () => fixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  await writeFile(path, JSON.stringify({ ...manifest, pendingAiCopy: [] }));
  await expect(loadContentCards(root)).rejects.toThrow(/cultleader\.md.*Empty asset/);
  await writeFile(path, JSON.stringify(manifest));
  await rm(new URL('role-actions/cultleader.md', root));
  await expect(loadContentCards(root)).rejects.toThrow(/role-actions\/cultleader\.md/);
}));

it('rejects pending IDs that do not name a canonical declared strategy and action pair', () => fixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  for (const pendingAiCopy of [['unknown'], ['unregistered'], ['cultleader', 'cultleader'], ['../outside']]) {
    await writeFile(path, JSON.stringify({ ...manifest, pendingAiCopy }));
    await expect(loadContentCards(root)).rejects.toThrow(/pendingAiCopy|Duplicate card ID|Invalid card ID/);
  }
}));

it('accepts older manifests without pending metadata and does not fill pending placeholders', () => fixture(async root => {
  await writeFile(new URL('role-strategies/cultleader.md', root), 'x');
  await expect(loadContentCards(root)).rejects.toThrow(/Pending AI copy must be empty/);
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  delete manifest.pendingAiCopy;
  manifest.roleStrategies = ['unknown'];
  manifest.roleActions = ['imp'];
  await writeFile(path, JSON.stringify(manifest));
  expect((await loadContentCards(root)).pendingAiCopy).toEqual([]);
}));
