import { describe, expect, it } from 'vitest';
import { officialCharacters, createOfficialRegistry } from '@ticktale/characters';
import { outsiderChoicesFromPresets, validateSetup } from '@ticktale/core';
import { startConfigurationSchema } from '@ticktale/protocol';
import { createPreparationDraft } from '../../src/features/game/preparation/draft';
import { networkSnapshot } from '../fixtures/snapshots';

function lobby(count: number) {
  const snapshot = structuredClone(networkSnapshot());
  snapshot.room.seatCount = snapshot.setup.seatCount = count;
  snapshot.room.seatIds = Array.from({ length: count }, (_, i) => `seat-${i + 1}`);
  snapshot.room.members = Array.from({ length: count }, (_, i) => ({ accountId: `p${i}`, displayName: `玩家${i}`, seat: i + 1, joinedAt: 1 }));
  snapshot.roles = officialCharacters.map(role => ({ id: role.id, name: role.id, icon: role.id, team: role.team as 'townsfolk', enabled: true }));
  snapshot.setup.script = { id: 'tb', name: '暗流涌动', roles: snapshot.roles.map(role => role.id), minPlayers: 5, maxPlayers: 15 };
  return snapshot;
}

describe('local preparation boundary', () => {
  it('预留提线木偶时随机配牌不占座，恢复草稿保留名额，换剧本清空预留', () => {
    const snapshot = lobby(5);
    snapshot.setup.script!.roles = ['soldier', 'mayor', 'virgin', 'slayer', 'chef', 'empath', 'washerwoman',
      'poisoner', 'marionette', 'lil-monsta', 'imp'];
    const draft = createPreparationDraft(snapshot);
    expect(draft.inspect().canReserveMarionette).toBe(true);
    draft.reserveMarionette(true);
    const preparation = draft.inspect();
    expect(preparation.distribution?.target).toEqual({ townsfolk: 4, outsider: 0, minion: 1, demon: 0 });
    expect(preparation.canRandomize).toBe(true);
    draft.randomize();
    const restored = createPreparationDraft(snapshot, draft.read());
    const deal = startConfigurationSchema.parse(restored.submission());
    expect(deal.reservedMinion).toBe('marionette');
    expect(deal.rolePresets.map(preset => preset.role)).toContain('poisoner');
    expect(deal.rolePresets.some(preset => ['marionette', 'imp', 'lil-monsta'].includes(preset.role))).toBe(false);
    expect(restored.inspect().pendingChoices).toEqual([]);

    restored.script({ ...snapshot.setup.script!, roles: snapshot.setup.script!.roles.filter(id => id !== 'lil-monsta') });
    expect(restored.inspect().reservedMinion).toBeUndefined();
    expect(restored.inspect().canReserveMarionette).toBeFalsy();
    expect(restored.inspect().presetCandidates?.[0]?.roles).toContain('marionette');
  });

  it('赏金猎人发牌前无需指定邪恶镇民，恢复旧草稿也会清除该选择', () => {
    const snapshot = lobby(5);
    const roles = ['bountyhunter', 'soldier', 'mayor', 'poisoner', 'imp'];
    snapshot.setup.script!.roles = [...roles, 'chef', 'washerwoman', 'empath'];
    const draft = createPreparationDraft(snapshot);
    roles.forEach((role, i) => draft.preset(i + 1, role));
    const result = draft.inspect();
    expect(result.rolePresets[0]).toMatchObject({ role: 'bountyhunter', requirements: [] });
    expect(result.pendingChoices).toEqual([]);
    expect(result.readiness.canStart).toBe(true);

    const legacy = draft.read();
    legacy.rolePresets[0] = { ...legacy.rolePresets[0]!, choices: { evilTownsfolk: '2' } };
    const restored = createPreparationDraft(snapshot, legacy);
    expect(restored.submission().rolePresets[0]).toEqual({ seat: 1, role: 'bountyhunter' });
  });

  it('限允许多种外来者人数时，只提示确定超额的爪牙', () => {
    const snapshot = lobby(7);
    const roles = ['washerwoman', 'investigator', 'empath', 'butler', 'xaan', 'poisoner', 'imp'];
    snapshot.setup.script!.roles = [...roles, 'chef', 'librarian', 'soldier', 'mayor'];
    const draft = createPreparationDraft(snapshot, { seatCount: 7, script: snapshot.setup.script!,
      times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
      rolePresets: roles.map((role, i) => ({ seat: i + 1, role })) });
    const result = draft.inspect();
    expect(result.readiness.canStart).toBe(false);
    expect(result.setupIssues).toMatchObject([{ code: 'team-count-mismatch', team: 'minion', expected: 1, actual: 2 }]);
  });

  it('checks actual Heretic conflicts in both directions and releases a replaced seat', () => {
    const snapshot = lobby(6);
    snapshot.setup.script!.roles = ['washerwoman', 'investigator', 'empath', 'heretic', 'butler', 'spy', 'poisoner', 'imp', 'lleech'];
    const draft = createPreparationDraft(snapshot);
    const options = (seat: number) => draft.inspect().presetCandidates![seat - 1]!.roles;
    expect(options(1)).toEqual(expect.arrayContaining(['heretic', 'spy', 'lleech']));
    draft.preset(1, 'heretic');
    expect(options(2)).not.toContain('spy');
    expect(options(2)).not.toContain('lleech');
    draft.preset(2, 'spy');
    expect(draft.read().rolePresets).toEqual([{seat: 1, role: 'heretic'}]);
    draft.preset(1, 'spy');
    expect(options(2)).not.toContain('heretic');
    draft.preset(1, 'poisoner');
    expect(options(2)).toContain('heretic');
  });

  it('offers three Village Idiot tokens and validates the resulting assignment', () => {
    const snapshot = lobby(8);
    // 预设三枚村夫标记，剧本仍须为不重复的随机分配预留三个恶魔伪装。
    snapshot.setup.script!.roles = ['villageidiot', 'investigator', 'empath', 'washerwoman', 'butler', 'poisoner', 'imp',
      'monk', 'chef', 'librarian', 'soldier'];
    const draft = createPreparationDraft(snapshot);
    ['villageidiot', 'villageidiot', 'villageidiot', 'investigator', 'empath', 'butler', 'poisoner', 'imp']
      .forEach((role, i) => draft.preset(i + 1, role));
    expect(draft.inspect().presetCandidates![3]!.roles).not.toContain('villageidiot');
    expect(draft.inspect().readiness.canStart).toBe(true);
  });
  it('matches the Godfather adjustment to a five-seat roster even when -1 floors at zero', () => {
    const snapshot = lobby(5);
    snapshot.setup.script!.roles = ['washerwoman', 'investigator', 'butler', 'godfather', 'imp'];
    const draft = createPreparationDraft(snapshot);
    draft.preset(4, 'godfather');
    expect(draft.inspect().rolePresets[0]?.outsiderAdjustment).toBe(-1);
    draft.preset(1, 'washerwoman');
    draft.preset(2, 'investigator');
    draft.preset(3, 'butler');
    draft.preset(5, 'imp');
    expect(draft.inspect().distribution).toMatchObject({ current: { outsider: 1 }, target: { outsider: 1 } });
    expect(draft.submission().rolePresets[3]).toEqual({ seat: 4, role: 'godfather', outsiderAdjustment: 1 });
    draft.preset(3);
    expect(draft.inspect().rolePresets.find(preset => preset.seat === 4)?.outsiderAdjustment).toBe(-1);
  });
  it('automatically adjusts a prepared Alchemist Godfather and clears it when changing ability', () => {
    const snapshot = lobby(6);
    snapshot.setup.script!.roles = ['alchemist', 'godfather', 'xaan', 'baron', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp', 'butler', 'saint'];
    const draft = createPreparationDraft(snapshot, { seatCount: 6, script: snapshot.setup.script!,
      times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
      rolePresets: ['alchemist', 'washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({
        seat: i + 1, role, ...(i === 0 ? { choices: { ability: 'godfather' } } : {}),
      })) });
    expect(draft.inspect().rolePresets[0]).toMatchObject({ outsiderAdjustmentOptions: [-1, 1], outsiderAdjustment: -1,
      requirements: [{ id: 'ability', candidates: ['godfather', 'xaan', 'baron'] }] });
    expect(draft.inspect().readiness.canStart).toBe(true);
    draft.outsiderAdjustment(1, 1);
    expect(draft.inspect().readiness.canStart).toBe(false);
    draft.choice(1, 'ability', 'baron');
    expect(draft.read().rolePresets[0]).not.toHaveProperty('outsiderAdjustment');
    draft.choice(1, 'ability', '');
    expect(draft.read().rolePresets[0]).not.toHaveProperty('choices');
    expect(draft.inspect().pendingChoices).toEqual([]);
  });
  it('keeps the cached wire speech configuration isolated from inspected data', () => {
    const snapshot = lobby(7);
    snapshot.setup.aiSpeech = { preset: 'relaxed', publicGap: { minSeconds: 2, maxSeconds: 6 }, ambientGap: { minSeconds: 12, maxSeconds: 21 } };
    const draft = createPreparationDraft(snapshot);
    const inspected = draft.inspect().aiSpeech;
    inspected.preset = 'brisk';
    inspected.publicGap!.minSeconds = 5;
    inspected.ambientGap!.maxSeconds = 20;
    expect(draft.inspect().aiSpeech).toEqual({ preset: 'relaxed', publicGap: { minSeconds: 2, maxSeconds: 6 }, ambientGap: { minSeconds: 12, maxSeconds: 21 } });
  });

  it.each(['tail', 'first', 'middle', 'remove-and-add'] as const)('preserves surviving seat presets and choices after %s removal', mode => {
    const draft = createPreparationDraft(lobby(7));
    ['baron', 'drunk', 'butler', 'empath', 'soldier', 'librarian', 'imp'].forEach((role, i) => draft.preset(i + 1, role));
    draft.choice(2, 'disguise', 'washerwoman');
    const before = draft.read();
    const next = lobby(mode === 'tail' ? 5 : mode === 'remove-and-add' ? 7 : 6);
    next.room.seatIds = mode === 'tail'
      ? ['seat-1', 'seat-2', 'seat-3', 'seat-4', 'seat-5']
      : mode === 'middle' ? ['seat-1', 'seat-2', 'seat-3', 'seat-5', 'seat-6', 'seat-7']
      : ['seat-2', 'seat-3', 'seat-4', 'seat-5', 'seat-6', 'seat-7', ...(mode === 'remove-and-add' ? ['new-seat'] : [])];
    const removedSeat = mode === 'middle' ? 4 : 1;
    const expected = mode === 'tail' ? before.rolePresets.slice(0, 5)
      : before.rolePresets.filter(preset => preset.seat !== removedSeat).map(preset => ({ ...preset, seat: preset.seat > removedSeat ? preset.seat - 1 : preset.seat }));

    draft.sync(next);
    expect(draft.read().rolePresets).toEqual(expected);
    expect(createPreparationDraft(next, before).read().rolePresets).toEqual(expected);
    expect(draft.inspect().readiness.canStart).toBe(false);
    if (mode === 'middle' || mode === 'first') {
      expect(draft.inspect().distribution).toMatchObject({ current: { outsider: 2 }, target: { outsider: mode === 'middle' ? 3 : 1 } });
      expect(draft.inspect().setupIssues).toEqual(expect.arrayContaining([expect.objectContaining({ code: 'team-count-mismatch' })]));
    }
  });

  it('retains numbered presets when restoring a legacy draft without seat identities', () => {
    const draft = createPreparationDraft(lobby(7));
    draft.randomize();
    const before = draft.read(); delete before.seatIds;
    const next = lobby(6);
    expect(createPreparationDraft(next, before).read().rolePresets).toEqual(before.rolePresets.filter(preset => preset.seat <= 6));
  });

  it.each(Array.from({ length: 11 }, (_, i) => i + 5))('checks %i seats and only generates valid complete assignments', count => {
    const snapshot = lobby(count);
    // A submittable script with fixed and variable modifiers, and no repeatable roles.
    // The full registry exceeds the script limit and includes Legion and Village Idiot.
    snapshot.setup.script!.roles = [
      'washerwoman', 'librarian', 'investigator', 'chef', 'empath', 'undertaker', 'monk', 'virgin',
      'slayer', 'soldier', 'mayor', 'farmer', 'sage', 'clockmaker', 'ravenkeeper', 'chambermaid',
      'butler', 'drunk', 'recluse', 'saint', 'plaguedoctor', 'heretic',
      'poisoner', 'spy', 'baron', 'godfather', 'assassin', 'imp', 'lleech', 'leviathan',
    ];
    const draft = createPreparationDraft(snapshot);
    expect(draft.inspect().canRandomize).toBe(true);
    for (let i = 0; i < 30; i++) {
      draft.randomize();
      const config = draft.inspect();
      expect(config.readiness.canStart).toBe(true);
      expect(config.rolePresets).toHaveLength(count);
      expect(new Set(config.rolePresets.map(preset => preset.role)).size).toBe(count);
      const payload = draft.submission();
      expect(startConfigurationSchema.safeParse(payload).success).toBe(true);
      expect(validateSetup({ script: payload.script, seats: payload.rolePresets,
        setupChoices: new Map(payload.rolePresets.map(preset => [preset.seat, preset.choices ?? {}])),
        outsiderChoices: outsiderChoicesFromPresets(payload.rolePresets),
      }, { registry: createOfficialRegistry() }).ok).toBe(true);
    }
  });

  it('allows a random Legion majority while still checking the assignment and transport limits', () => {
    const snapshot = lobby(7);
    snapshot.setup.script!.roles = ['legion', 'soldier', 'monk', 'empath', 'investigator'];
    const draft = createPreparationDraft(snapshot);
    draft.randomize();
    const payload = draft.submission();
    expect(payload.rolePresets).toHaveLength(7);
    expect(payload.rolePresets.filter(preset => preset.role === 'legion').length).toBeGreaterThan(3);
    expect(startConfigurationSchema.safeParse(payload).success).toBe(true);
    expect(validateSetup({ script: payload.script, seats: payload.rolePresets }, { registry: createOfficialRegistry() }).ok).toBe(true);
  });

  it('offers Baron once the outsider pool can satisfy its extra outsiders', () => {
    const draft = createPreparationDraft(lobby(9));
    expect(draft.inspect().presetCandidates?.[0]?.roles).toContain('baron');
    draft.preset(1, 'baron');
    expect(draft.inspect().rolePresets).toEqual([expect.objectContaining({ seat: 1, role: 'baron' })]);
  });

  it('updates Drunk choices and prunes an invalid perception when another seat uses that role', () => {
    const draft = createPreparationDraft(lobby(7));
    draft.preset(1, 'baron'); draft.preset(2, 'drunk'); draft.preset(3, 'butler');
    draft.choice(2, 'disguise', 'washerwoman');
    expect(draft.inspect().rolePresets[1]?.choices?.disguise).toBe('washerwoman');
    draft.preset(4, 'washerwoman');
    expect(draft.inspect().rolePresets[1]?.choices).toBeUndefined();
    expect(draft.inspect().rolePresets[1]?.requirements[0]?.candidates).not.toContain('washerwoman');
    draft.choice(2, 'disguise', 'librarian');
    draft.preset(5, 'empath'); draft.preset(6, 'soldier'); draft.preset(7, 'imp');
    expect(draft.inspect().readiness.canStart).toBe(true);
    expect(draft.submission().rolePresets[1]?.choices).toEqual({ disguise: 'librarian' });
  });

  it('rechecks occupancy and preserves existing presets when adding seats', () => {
    const snapshot = lobby(7); const draft = createPreparationDraft(snapshot);
    draft.randomize(); draft.time('chat', 180);
    const roles = draft.inspect().rolePresets;
    const left = structuredClone(snapshot); left.room.members[0]!.seat = null;
    draft.sync(left);
    expect(draft.inspect().readiness.canStart).toBe(false);
    expect(draft.inspect().rolePresets).toEqual(roles);
    draft.sync(snapshot);
    expect(draft.inspect().readiness.canStart).toBe(true);
    draft.sync(lobby(8));
    expect(draft.inspect().rolePresets).toEqual(roles);
    expect(draft.inspect().readiness).toMatchObject({ allSeatsPreset: false, canStart: false });
    expect(draft.inspect().times?.chat).toBe(180);
  });

  it('keeps valid Drunk choices on added seats and rechecks the new composition locally', () => {
    const draft = createPreparationDraft(lobby(7));
    ['baron', 'drunk', 'butler', 'empath', 'soldier', 'librarian', 'imp'].forEach((role, i) => draft.preset(i + 1, role));
    draft.choice(2, 'disguise', 'washerwoman');
    const presets = draft.read().rolePresets;
    expect(draft.inspect().readiness.canStart).toBe(true);

    draft.sync(lobby(8));
    expect(draft.read().rolePresets).toEqual(presets);
    expect(draft.inspect().distribution).toMatchObject({ current: { outsider: 2 }, target: { outsider: 3 } });
    expect(() => draft.submission()).toThrow();
    draft.preset(8, 'saint');
    expect(draft.submission().rolePresets).toEqual([...presets, { seat: 8, role: 'saint' }]);

    const restored = createPreparationDraft(lobby(9), draft.read());
    expect(restored.read().rolePresets).toEqual(draft.read().rolePresets);
    expect(restored.inspect().readiness.canStart).toBe(false);
  });
});
