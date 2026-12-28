import { expect, it } from 'vitest';
import {
  canReserveMinion, feasibleSetupRoles, randomSetupPresets, scriptPlayerLimit, validateGameSetup, validateSetup,
  type GameId, type RoomId,
} from '@ticktale/core';
import { createOfficialRegistry } from '../../characters/src/registry.js';
import { createGameSession } from '../src/game-session.js';
import { createTestRandom } from './test-kit.js';

const registry = createOfficialRegistry();
const allGood = ['atheist', 'soldier', 'mayor', 'monk', 'recluse', 'saint'];
const ordinary = ['drunk', 'soldier', 'mayor', 'monk', 'poisoner', 'imp'];
const seats = (roles: string[]) => roles.map((role, i) => ({ role, seat: i + 1 }));
const script = {
  roles: [...new Set([...allGood, ...ordinary, 'lil-monsta', 'marionette', 'kazali', 'xizi', 'bountyhunter'])],
  minPlayers: 6, maxPlayers: 6,
};
const session = () => createGameSession({
  registry, roomId: 'atheist-setup' as RoomId, gameId: 'dealt' as GameId, random: createTestRandom(),
  deliveryDelay: { minSeconds: 0, maxSeconds: 0 },
});

it('同一剧本中，真实无神论者和认作无神论者的酒鬼收到相同的发牌信息', async () => {
  const real = session();
  const disguised = session();
  try {
    const start = { script, options: { spectatorVisibility: 'public' as const } };
    await real.start({ ...start, gameId: real.gameId, seats: seats(allGood) });
    await disguised.start({ ...start, gameId: disguised.gameId, seats: seats(ordinary),
      setupChoices: new Map([[1, { disguise: 'atheist' }]]) });
    expect(real.state.players.every(p => p.alignment === 'good')).toBe(true);
    expect(real.state.grantedAbilities?.length ?? 0).toBe(0);
    expect(disguised.state.players.filter(p => p.alignment === 'evil').map(p => p.role)).toEqual(['poisoner', 'imp']);
    expect(real.knownIdentity(1)).toEqual({ role: 'atheist', alignment: 'good' });
    expect(disguised.knownIdentity(1)).toEqual(real.knownIdentity(1));
    for (const viewer of [{ kind: 'player', seat: 1 }, { kind: 'player', seat: 2 }, { kind: 'spectator' }] as const) {
      expect(real.snapshot(viewer)).toEqual(disguised.snapshot(viewer));
      const page = { epoch: real.snapshot(viewer).journalEpoch, afterOffset: 0, limit: 100 };
      expect(real.journalPage(viewer, page)).toEqual(disguised.journalPage(viewer, page));
    }
  } finally { real.close(); disguised.close(); }
});

it('手动配置与提交校验均排除邪恶、延迟分配、预留和整体替换', () => {
  const presets = seats(['atheist']);
  const candidates = feasibleSetupRoles(script, 6, registry, { seat: 2, presets });
  expect(candidates.has('recluse')).toBe(true);
  for (const role of ['imp', 'poisoner', 'kazali', 'xizi']) {
    expect(candidates.has(role), role).toBe(false);
    expect(validateSetup({ script, seats: seats([...allGood.slice(0, 5), role]) }, { registry }).ok, role).toBe(false);
  }
  expect(canReserveMinion(script, 6, presets, registry, 'marionette')).toBe(false);
  expect(validateSetup({ script, seats: seats(allGood), reservedMinion: 'marionette' }, { registry }).ok).toBe(false);
});

it('仅全善良配置可行时，自动分发可用外来者补足座位，告密者不为不存在的爪牙预留伪装', () => {
  const roles = [...allGood.slice(0, 5), 'snitch'];
  const onlyGood = { ...script, roles };
  expect(scriptPlayerLimit(onlyGood, registry)).toBe(6);
  const dealt = randomSetupPresets(onlyGood, 6, registry, createTestRandom())!;
  expect(dealt.map(p => p.role).sort()).toEqual([...roles].sort());
  expect(validateSetup({ script: onlyGood, seats: dealt }, { registry }).actual)
    .toEqual({ townsfolk: 4, outsider: 2, minion: 0, demon: 0 });
});

it('不能通过直接给善良席位指定邪恶阵营绕过全善良配置', async () => {
  const game = session();
  try {
    const players = seats(allGood).map(p => ({ ...p, alignment: p.seat === 2 ? 'evil' as const : 'good' as const }));
    expect(validateGameSetup({ scriptRoles: script.roles, players }, registry).issues)
      .toContainEqual(expect.objectContaining({ code: 'invalid-starting-alignment' }));
    await expect(game.start({ script, gameId: game.gameId, seats: players, options: { spectatorVisibility: 'public' } }))
      .rejects.toThrow(/all-good setup/);
  } finally { game.close(); }
});

it('赏金猎人与无神论者同场不指定邪恶镇民，首夜直接进入说书人选能力', async () => {
  const game = session();
  const players = seats([...allGood.slice(0, 5), 'bountyhunter']).map(p => ({ ...p, alignment: 'good' as const }));
  expect(validateGameSetup({ scriptRoles: script.roles, players }, registry).issues).toEqual([]);
  let night: Promise<unknown> | undefined;
  try {
    const start = { script, gameId: game.gameId, options: { spectatorVisibility: 'public' as const } };
    await game.start({ ...start, seats: players });
    night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    await expect.poll(() => game.pending.length).toBe(1);
    expect(game.pending[0]!.question).toMatchObject({ form: { type: 'abilitySet' } });
    expect(game.state.players.every(p => p.alignment === 'good')).toBe(true);
  } finally { game.close(); await night?.catch(() => {}); }
});
