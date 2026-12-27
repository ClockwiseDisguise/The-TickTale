import { describe, expect, it } from 'vitest';
import type { CharacterPlugin } from '../src/plugin/character-plugin.js';
import { expectedSetupComposition, poolPlans, scriptFeasibility, scriptPlayerLimit } from '../src/rules/setup.js';
import type { SetupScript } from '../src/rules/setup.js';
import { makeRegistry } from './night-test-kit.js';

const townsfolk = (count: number): CharacterPlugin[] => Array.from({ length: count }, (_, index) => ({
  id: `town-${index + 1}`, team: 'townsfolk', hooks: {},
}));

const minion: CharacterPlugin = { id: 'minion', team: 'minion', hooks: {} };
const demon: CharacterPlugin = { id: 'demon', team: 'demon', hooks: {} };

const scriptOf = (roles: readonly CharacterPlugin[], minPlayers = 5, maxPlayers = 15): SetupScript => ({
  roles: roles.map((role) => role.id), minPlayers, maxPlayers,
});

describe('scriptPlayerLimit', () => {
  const outsider: CharacterPlugin = { id: 'outsider', team: 'outsider', hooks: {} };
  const limit = (roles: CharacterPlugin[], min = 5, max = 15) => scriptPlayerLimit(scriptOf(roles, min, max), makeRegistry(roles));

  it('只有三名爪牙且一名允许任意外来者时，15 人规划保留所有可分配的配比', () => {
    const roles = [...townsfolk(13), outsider, minion, { ...minion, id: 'second' },
      { ...minion, id: 'flexible', setup: { outsiderDelta: 'any' as const } }, demon];
    const registry = makeRegistry(roles);
    const script = scriptOf(roles);
    expect(expectedSetupComposition(15, ['flexible'], registry)).toBeNull();
    expect(scriptPlayerLimit(script, registry)).toBe(15);
    expect(scriptFeasibility(script, registry).players.at(-1)?.roles).toContain('flexible');
    expect(poolPlans(script, 15, registry).map(plan =>
      plan.pools.find(pool => pool.roles.includes(outsider.id))?.count)).toEqual([0, 1]);
  });

  it('只在能够完成配比并留足三个场外善良身份时开放常规七人以上的局', () => {
    expect(limit([...townsfolk(7), minion, demon])).toBe(5);
    expect(limit([...townsfolk(6), outsider, minion, demon])).toBe(6);
    expect(limit([...townsfolk(7), outsider, minion, demon])).toBe(7);
    expect(limit([...townsfolk(8), outsider, minion, demon])).toBe(8);
    expect(limit([...townsfolk(8), outsider, minion, demon], 5, 6)).toBe(6);
    expect(limit([...townsfolk(6), outsider, minion, demon], 7)).toBeNull();
  });

  it('五六人局若有告密者则仍留出伪装，不发伪装的恶魔不占名额', () => {
    expect(limit([...townsfolk(4), { ...outsider, id: 'snitch' }, minion, demon])).toBe(5);
    expect(limit([...townsfolk(5), minion, { ...demon, recognition: { bluffs: false, project: (_, plan) => plan } }])).toBe(7);
  });
});

describe('scriptFeasibility', () => {
  it('keeps the manual limit when a script exceeds the automatic modifier search budget', () => {
    const modifiers = townsfolk(11).map(role => ({ ...role, setup: { outsiderDelta: 0 } }));
    const roles = [...modifiers, minion, demon];
    const script = scriptOf(roles, 5, 7);
    const result = scriptFeasibility(script, makeRegistry(roles));
    expect(result.players.some(row => row.playable)).toBe(false);
    expect(result.players.filter(row => row.manualOnly).map(row => row.players)).toEqual([5, 6, 7]);
    expect(result.playerLimit).toBe(7);
  });

  it('reports the highest supported count across gaps and null for impossible scripts', () => {
    const roles = [...townsfolk(8), minion, demon];
    const registry = makeRegistry(roles);
    const result = scriptFeasibility(scriptOf(roles), registry);
    expect(result.players.filter(row => row.playable).map(row => row.players)).toEqual([5, 7]);
    expect(result.playerLimit).toBe(7);
    expect(scriptFeasibility(scriptOf(roles, 8), registry).playerLimit).toBeNull();
  });

  it('reports every 5–15 count with a legal composition and its seatable roles', () => {
    const roles = [...townsfolk(3), minion, demon];
    const result = scriptFeasibility(scriptOf(roles), makeRegistry(roles));

    expect(result.players.map((entry) => entry.players)).toEqual([5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(result.players[0]).toEqual({
      players: 5, playable: true, roles: ['town-1', 'town-2', 'town-3', 'minion', 'demon'],
    });
    expect(result.players[1]).toMatchObject({ players: 6, playable: false });
    expect(result.players[1]!.reason).toContain('外来者角色不足');
  });

  it('names the short teams when no composition fits', () => {
    const roles = [...townsfolk(3), minion, demon];
    const result = scriptFeasibility(scriptOf(roles), makeRegistry(roles));
    const ten = result.players.find((entry) => entry.players === 10)!;

    expect(ten.playable).toBe(false);
    expect(ten.reason).toContain('镇民角色不足（至少需要 7 名，可分配 3 名）');
    expect(ten.reason).toContain('爪牙角色不足（至少需要 2 名，可分配 1 名）');
    expect(ten.shortages).toEqual([
      { team: 'townsfolk', required: 7, available: 3 },
      { team: 'minion', required: 2, available: 1 },
    ]);
    expect(ten.roles).toEqual([]);
  });

  it('marks counts outside the script range without probing compositions', () => {
    const outsider: CharacterPlugin = { id: 'outsider', team: 'outsider', hooks: {} };
    const roles = [...townsfolk(3), outsider, minion, demon];
    const result = scriptFeasibility(scriptOf(roles, 6, 8), makeRegistry(roles));

    expect(result.players[0]).toMatchObject({
      players: 5, playable: false, reason: '剧本人数范围为 6–8', roles: [],
    });
    expect(result.players[1]).toMatchObject({ players: 6, playable: true });
    expect(result.players.at(-1)).toMatchObject({ players: 15, playable: false, reason: '剧本人数范围为 6–8' });
  });

  it('collects role requirements that have no candidate in the script', () => {
    const drunk: CharacterPlugin = {
      id: 'drunk', team: 'outsider', hooks: {},
      setup: { requirements: [{
        id: 'disguise', kind: 'role', prompt: '选择镇民伪装',
        candidates: (view) => view.scriptRoles.filter((role) => role === 'town-1'),
      }] },
    };
    const lunatic: CharacterPlugin = {
      id: 'lunatic', team: 'outsider', hooks: {},
      setup: { requirements: [{
        id: 'disguise', kind: 'role', prompt: '选择恶魔伪装',
        candidates: (view) => view.scriptRoles.filter((role) => role === 'demon'),
      }] },
    };
    const missing = [drunk, lunatic, minion];
    expect(scriptFeasibility(scriptOf(missing), makeRegistry(missing)).requirementGaps).toEqual([
      { role: 'drunk', requirement: 'disguise', prompt: '选择镇民伪装' },
      { role: 'lunatic', requirement: 'disguise', prompt: '选择恶魔伪装' },
    ]);

    const satisfied = [drunk, lunatic, minion, demon, ...townsfolk(1)];
    expect(scriptFeasibility(scriptOf(satisfied), makeRegistry(satisfied)).requirementGaps).toEqual([]);
  });

  it('ignores unregistered script roles when listing seatable roles', () => {
    const roles = [...townsfolk(3), minion, demon];
    const script = { ...scriptOf(roles), roles: [...scriptOf(roles).roles, 'future-role'] };
    const result = scriptFeasibility(script, makeRegistry(roles));

    expect(result.players[0]!.roles).not.toContain('future-role');
    expect(result.players[0]!.playable).toBe(true);
  });
});
