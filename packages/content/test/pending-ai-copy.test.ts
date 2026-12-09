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
    Object.assign(manifest, { roleStrategies: ['unknown', 'cultleader'], roleActions: ['imp', 'cultleader'], storytellerRoles: ['mayor'], personas: ['cold-recorder'] });
    for (const path of ['knowledge', 'interaction-rules', 'role-strategies', 'role-actions', 'storyteller-roles', 'personas']) await mkdir(new URL(path + '/', root));
    for (const path of ['knowledge/manifest.json', 'interaction-rules/official.json', 'role-strategies/unknown.md', 'role-actions/imp.md', 'storyteller-roles/mayor.md', 'personas/cold-recorder.json', 'repository']) await cp(new URL(path, source), new URL(path, root), { recursive: true });
    await writeFile(new URL('manifest.json', root), JSON.stringify(manifest));
    await writeFile(new URL('role-strategies/cultleader.md', root), '');
    await writeFile(new URL('role-actions/cultleader.md', root), '');
    await run(root);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

it('loads empty strategy and action cards without requiring a manifest whitelist', () => fixture(async root => {
  const snapshot = await loadContentCards(root);
  expect(snapshot).toMatchObject({ pendingAiCopy: ['cultleader'], strategies: { cultleader: '' }, roleActions: { cultleader: '' } });
  expect(snapshot.strategies.unknown).not.toBe('');
  expect(snapshot.roleActions.imp).not.toBe('');
  expect(Object.isFrozen(snapshot.pendingAiCopy)).toBe(true);
}));

it('allows an empty strategy for a passive role without declaring an action card', () => fixture(async root => {
  const path = new URL('manifest.json', root);
  const manifest = JSON.parse(await readFile(path, 'utf8'));
  manifest.roleActions = ['imp'];
  await writeFile(path, JSON.stringify(manifest));
  const snapshot = await loadContentCards(root);
  expect(snapshot.strategies.cultleader).toBe('');
  expect(snapshot.pendingAiCopy).toEqual(['cultleader']);
  expect(snapshot.roleActions).not.toHaveProperty('cultleader');
  expect(snapshot.roleActions.imp).not.toBe('');
}));

it.each(['role-strategies/unknown.md', 'storyteller-roles/mayor.md'])('keeps the nonempty contract for %s', path => fixture(async root => {
  await writeFile(new URL(path, root), ' \r\n\t');
  await expect(loadContentCards(root)).rejects.toThrow(/Empty asset/);
}));

it('still rejects missing card files and removes a role from pendingAiCopy once copy is written', () => fixture(async root => {
  await writeFile(new URL('role-strategies/cultleader.md', root), '策略正文');
  expect((await loadContentCards(root)).pendingAiCopy).toEqual([]);
  await rm(new URL('role-actions/cultleader.md', root));
  await expect(loadContentCards(root)).rejects.toThrow(/role-actions\/cultleader\.md/);
}));
