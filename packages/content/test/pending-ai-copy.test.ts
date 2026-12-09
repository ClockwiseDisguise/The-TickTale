import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { beforeAll, expect, it } from 'vitest';
import { loadContentCards } from '../src/card-assets.js';
import { createCardAssetSeed, writeCardAssetSeed, type CardAssetSeed } from './card-asset-seed.js';

let seed: CardAssetSeed;
beforeAll(async () => {
  seed = await createCardAssetSeed({
    roleStrategies: ['unknown', 'cultleader'],
    roleActions: ['imp', 'cultleader'],
    storytellerRoles: ['mayor'],
    personas: ['cold-recorder'],
  }, [], {
    'role-strategies/cultleader.md': '',
    'role-actions/cultleader.md': '',
  });
});

async function fixture(run: (root: URL) => Promise<void>) {
  const directory = await mkdtemp(join(tmpdir(), 'ticktale-pending-copy-'));
  const root = pathToFileURL(directory + sep);
  try {
    await writeCardAssetSeed(root, seed);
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
