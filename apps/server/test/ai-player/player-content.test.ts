import { fileURLToPath } from 'node:url';
import { createOfficialRegistry } from '@ticktale/characters';
import { publicRoleDescription } from '@ticktale/content/roles';
import { afterEach, expect, it, vi } from 'vitest';
import { loadRoomPlayerContent, playerPublicRoleCards } from '../../src/application/ai-player/runtime/player-content.js';

const edits = vi.hoisted(() => ({ digest: undefined as string | undefined, rulesVersion: undefined as string | undefined }));

vi.mock('@ticktale/content/personas', async load => {
  const actual = await load<typeof import('@ticktale/content/personas')>();
  return {
    ...actual,
    loadPersonas: async () => {
      const snapshot = await actual.loadPersonas();
      if (edits.digest === undefined && edits.rulesVersion === undefined) return snapshot;
      return {
        ...snapshot,
        digest: edits.digest ?? snapshot.digest,
        rulesSource: { ...snapshot.rulesSource, version: edits.rulesVersion ?? snapshot.rulesSource.version },
      };
    },
  };
});

afterEach(() => { edits.digest = undefined; edits.rulesVersion = undefined; });

const roleIds = createOfficialRegistry().all().map(role => role.id);

it('loads one frozen snapshot with exactly the registered role strategies and the formally unknown card', async () => {
  const original = process.cwd();
  let bundles: Awaited<ReturnType<typeof loadRoomPlayerContent>>[];
  try {
    process.chdir(fileURLToPath(new URL('../../../../', import.meta.url)));
    bundles = await Promise.all([loadRoomPlayerContent(roleIds), loadRoomPlayerContent([...roleIds].reverse())]);
  } finally {
    process.chdir(original);
  }
  const [content, reordered] = bundles;
  expect(Object.keys(content!.strategies.cards).sort()).toEqual([...roleIds, 'unknown'].sort());
  expect(content).toEqual(reordered);
  expect(content!.strategies.digest).toBe(content!.personas.digest);
  expect(content!.roleActions.digest).toBe(content!.strategies.digest);
  expect(content!.roleActions.cards).toHaveProperty('imp');
  expect(content!.roleActions.cards).not.toHaveProperty('soldier');
  expect(content!.rulesSource).toEqual(content!.strategies.rulesSource);
  expect(Object.keys(content!.personas.cards['pink-elf']!).sort()).toEqual(['avoid', 'id', 'maxBubbles', 'name', 'nickname', 'rewrites', 'stress', 'style', 'summary', 'traits']);
  for (const item of [content, content!.rulesSource, content!.strategies, content!.strategies.cards,
    content!.roleActions, content!.roleActions.cards, content!.personas,
    content!.personas.cards, content!.personas.cards['pink-elf']]) expect(Object.isFrozen(item)).toBe(true);
});

it('refuses inconsistent shared bundle versions or digests', async () => {
  edits.digest = 'changed-during-read';
  await expect(loadRoomPlayerContent(roleIds)).rejects.toThrow(/manifest\.json.*snapshots/i);
  edits.digest = undefined;
  edits.rulesVersion = 'changed-during-read';
  await expect(loadRoomPlayerContent(roleIds)).rejects.toThrow(/manifest\.json.*snapshots/i);
});

it('requires a strategy for registered IDs and never substitutes the unknown card', async () => {
  await expect(loadRoomPlayerContent([...roleIds, 'unsupported-role'])).rejects.toThrow(/role-strategies\/unsupported-role\.md/);
  await expect(loadRoomPlayerContent([...roleIds, roleIds[0]!])).rejects.toThrow(/manifest\.json.*[Dd]uplicate/);
});

it('rejects a declared strategy card whose role is absent from the registry', async () => {
  const registeredWithoutSoldier = roleIds.filter(id => id !== 'soldier');
  await expect(loadRoomPlayerContent(registeredWithoutSoldier)).rejects.toThrow(/role-strategies\/soldier\.md/);
});

it('uses the catalogue’s public ability and category in script order and omits unknown cards', () => {
  const scriptIds = ['washerwoman', 'balloonist', 'saint', 'scarlet-woman', 'imp'];
  expect(playerPublicRoleCards([...scriptIds, 'custom-role'])).toEqual(scriptIds.map(id => {
    const { name, text, category } = publicRoleDescription(id)!;
    return { id, name, ability: text, category };
  }));
});
