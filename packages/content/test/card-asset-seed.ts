import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { posix } from 'node:path';
import { contentAssetPaths } from '../src/assets.mjs';

interface CardSelection {
  readonly roleStrategies: readonly string[];
  readonly roleActions: readonly string[];
  readonly storytellerRoles: readonly string[];
  readonly personas: readonly string[];
}

export type CardAssetSeed = Readonly<Record<string, string>>;

export async function createCardAssetSeed(
  cards: CardSelection,
  extraPaths: readonly string[] = [],
  overrides: CardAssetSeed = {},
): Promise<CardAssetSeed> {
  const source = contentAssetPaths().root;
  const paths = [
    'manifest.json',
    'interaction-rules/official.json',
    'knowledge/manifest.json',
    'knowledge/roles-index.json',
    'knowledge/roles/Balloonist.json',
    ...cards.roleStrategies.map(id => `role-strategies/${id}.md`),
    ...cards.roleActions.map(id => `role-actions/${id}.md`),
    ...cards.storytellerRoles.map(id => `storyteller-roles/${id}.md`),
    ...cards.personas.map(id => `personas/${id}.json`),
    ...extraPaths,
  ];
  const assets = Object.fromEntries(await Promise.all(paths.map(async path => [
    path, overrides[path] ?? await readFile(new URL(path, source), 'utf8'),
  ])));
  const manifest = JSON.parse(assets['manifest.json']!);
  const roles = JSON.parse(assets['knowledge/roles-index.json']!) as { id: string }[];

  // Keep the pinned release metadata and just the role edited by the digest tests.
  assets['manifest.json'] = JSON.stringify({ ...manifest, ...cards });
  assets['knowledge/roles-index.json'] = JSON.stringify(roles.filter(role => role.id === 'Balloonist'));
  return Object.freeze(assets);
}

export async function writeCardAssetSeed(root: URL, seed: CardAssetSeed) {
  const directories = new Set(Object.keys(seed).map(path => posix.dirname(path)));
  await Promise.all([...directories].map(path => mkdir(new URL(path + '/', root), { recursive: true })));
  await Promise.all(Object.entries(seed).map(([path, text]) => writeFile(new URL(path, root), text)));
}
