import { describe, expect, it } from 'vitest';
import { assertGameSetup, GameSetupError, validateGameSetup } from '../src/index.js';
import type { Alignment, CharacterPlugin, Team } from '../src/index.js';
import { makeRegistry } from './night-test-kit.js';

type Counts = Record<'townsfolk' | 'outsider' | 'minion' | 'demon', number>;
const rows: readonly [number, number, number, number, number][] = [
  [5, 3, 0, 1, 1], [6, 3, 1, 1, 1], [7, 5, 0, 1, 1],
  [8, 5, 1, 1, 1], [9, 5, 2, 1, 1], [10, 7, 0, 2, 1],
  [11, 7, 1, 2, 1], [12, 7, 2, 2, 1], [13, 9, 0, 3, 1],
  [14, 9, 1, 3, 1], [15, 9, 2, 3, 1],
];

function fixture(counts: Counts = { townsfolk: 3, outsider: 0, minion: 1, demon: 1 }) {
  const plugins: CharacterPlugin[] = [];
  const players: { seat: number; role: string; alignment: Alignment }[] = [];
  for (const team of ['townsfolk', 'outsider', 'minion', 'demon'] as const) {
    for (let index = 1; index <= counts[team]; index++) {
      const id = `${team}-${index}`;
      plugins.push({ id, team, hooks: {} });
      players.push({ seat: players.length + 1, role: id, alignment: team === 'minion' || team === 'demon' ? 'evil' : 'good' });
    }
  }
  const registry = makeRegistry(plugins);
  const input = { players, scriptRoles: plugins.map((plugin) => plugin.id) };
  function modify(role: string, setup: CharacterPlugin['setup']) {
    const original = registry.get(role);
    if (!original) throw new Error(`missing fixture role ${role}`);
    registry.register({ ...original, setup });
  }
  function add(role: string, team: Team) {
    registry.register({ id: role, team, hooks: {} });
    input.scriptRoles.push(role);
  }
  return { input, registry, modify, add };
}

function codes(kit: ReturnType<typeof fixture>) {
  return validateGameSetup(kit.input, kit.registry).issues.map((issue) => issue.code);
}

describe('validateGameSetup', () => {
  it.each(rows)('accepts the documented %i-player distribution', (_size, townsfolk, outsider, minion, demon) => {
    const counts = { townsfolk, outsider, minion, demon };
    const kit = fixture(counts);
    expect(validateGameSetup(kit.input, kit.registry)).toEqual({ ok: true, issues: [], actual: counts, expected: [counts] });
    expect(assertGameSetup(kit.input, kit.registry)).toBeUndefined();
  });

  it.each([4, 16])('rejects %i base players rather than using a fallback table row', (count) => {
    const kit = fixture({ townsfolk: count - 2, outsider: 0, minion: 1, demon: 1 });
    expect(codes(kit)).toContain('invalid-player-count');
  });

  it('reports a wrong composition instead of accepting only the total', () => {
    const kit = fixture({ townsfolk: 2, outsider: 1, minion: 1, demon: 1 });
    expect(codes(kit)).toContain('composition-mismatch');
  });

  it.each([0, -1, 1.5, NaN, Infinity])('rejects invalid seat %s', (seat) => {
    const kit = fixture();
    kit.input.players[0]!.seat = seat;
    expect(codes(kit)).toContain('invalid-seat');
  });

  it('rejects duplicate seats, duplicate roles and unknown roles', () => {
    const kit = fixture();
    kit.input.players[1]!.seat = 1;
    kit.input.players[1]!.role = 'townsfolk-1';
    kit.input.players[2]!.role = 'missing';
    expect(codes(kit)).toEqual(expect.arrayContaining(['duplicate-seat', 'duplicate-role', 'unknown-role']));
    expect(() => assertGameSetup(kit.input, kit.registry)).toThrow(GameSetupError);
  });

  it('rejects a registered role outside the script', () => {
    const kit = fixture();
    kit.input.scriptRoles.splice(0, 1);
    expect(codes(kit)).toContain('role-not-in-script');
  });

  it('rejects unknown and duplicate script roles', () => {
    const kit = fixture();
    kit.input.scriptRoles.push('missing', 'townsfolk-1');
    expect(codes(kit)).toEqual(expect.arrayContaining(['unknown-script-role', 'duplicate-script-role']));
  });

  it('counts travelers outside the base distribution and accepts either alignment', () => {
    const kit = fixture();
    kit.add('traveler', 'traveler');
    kit.input.players.push({ seat: 20, role: 'traveler', alignment: 'evil' });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
  });

  it('rejects seating a fabled character', () => {
    const kit = fixture();
    kit.add('fabled', 'fabled');
    kit.input.players.push({ seat: 6, role: 'fabled', alignment: 'good' });
    expect(codes(kit)).toContain('unseatable-role');
  });

  it('counts the real outsider category, without counting a believed townsfolk role', () => {
    const kit = fixture({ townsfolk: 3, outsider: 1, minion: 1, demon: 1 });
    Object.assign(kit.input.players[3]!, { believedRole: 'townsfolk-1' });
    expect(validateGameSetup(kit.input, kit.registry).actual).toEqual({ townsfolk: 3, outsider: 1, minion: 1, demon: 1 });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
  });

  it('activates setup modifiers only for assigned roles', () => {
    const kit = fixture();
    kit.add('unused', 'minion');
    kit.modify('unused', { outsiderDelta: 2 });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
  });

  it('conserves seats for fixed outsider and minion adjustments', () => {
    const kit = fixture({ townsfolk: 3, outsider: 1, minion: 2, demon: 1 });
    kit.modify('minion-1', { outsiderDelta: 1 });
    kit.modify('demon-1', { minionDelta: 1 });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
  });

  it('sums adjustments before clamping outsiders at zero', () => {
    const kit = fixture({ townsfolk: 4, outsider: 1, minion: 1, demon: 1 });
    kit.modify('townsfolk-1', { outsiderDelta: 2 });
    kit.modify('demon-1', { outsiderDelta: -1 });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    const zero = fixture();
    zero.modify('demon-1', { outsiderDelta: -1 });
    expect(validateGameSetup(zero.input, zero.registry).ok).toBe(true);
  });

  it('requires an explicit permitted choice for variable adjustments', () => {
    const kit = fixture({ townsfolk: 4, outsider: 1, minion: 1, demon: 1 });
    kit.modify('minion-1', { outsiderDelta: [-1, 1] });
    expect(codes(kit)).toContain('setup-choice-required');
    expect(validateGameSetup(kit.input, kit.registry).expected).toEqual([
      { townsfolk: 5, outsider: 0, minion: 1, demon: 1 },
      { townsfolk: 4, outsider: 1, minion: 1, demon: 1 },
    ]);
    const seat = kit.input.players.find((player) => player.role === 'minion-1')!.seat;
    const result = validateGameSetup({ ...kit.input, outsiderChoices: new Map([[seat, 1]]) }, kit.registry);
    expect(result.ok).toBe(true);
    const bad = validateGameSetup({ ...kit.input, outsiderChoices: new Map([[seat, 0]]) }, kit.registry);
    expect(bad.issues.map((issue) => issue.code)).toContain('invalid-setup-choice');
  });

  it('rejects choices for a seat with no variable adjustment', () => {
    const kit = fixture();
    const result = validateGameSetup({ ...kit.input, outsiderChoices: new Map([[99, 1]]) }, kit.registry);
    expect(result.issues.map((issue) => issue.code)).toContain('invalid-setup-choice');
  });

  it('enumerates any outsider count without relaxing minion or demon counts', () => {
    const kit = fixture({ townsfolk: 1, outsider: 4, minion: 1, demon: 1 });
    kit.modify('minion-1', { outsiderDelta: 'any' });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    const bad = fixture({ townsfolk: 1, outsider: 4, minion: 0, demon: 2 });
    bad.modify('townsfolk-1', { outsiderDelta: 'any' });
    expect(codes(bad)).toContain('composition-mismatch');
  });

  it('requires extra roles even outside the original script without adding a seat', () => {
    const kit = fixture({ townsfolk: 2, outsider: 1, minion: 1, demon: 1 });
    kit.modify('townsfolk-1', { extraRoles: ['outsider-1'] });
    kit.input.scriptRoles = kit.input.scriptRoles.filter((role) => role !== 'outsider-1');
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
  });

  it('does not add another outsider when an extra role already fits the base outsider slot', () => {
    const kit = fixture({ townsfolk: 3, outsider: 1, minion: 1, demon: 1 });
    kit.modify('townsfolk-1', { extraRoles: ['outsider-1'] });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
  });

  it('reports absent and unregistered required extra roles', () => {
    const kit = fixture();
    kit.add('required', 'outsider');
    kit.modify('townsfolk-1', { extraRoles: ['required', 'missing'] });
    expect(codes(kit)).toEqual(expect.arrayContaining(['missing-extra-role', 'unknown-extra-role']));
  });

  it('does not let off-script roles authorize one another through circular extra roles', () => {
    const kit = fixture();
    kit.modify('townsfolk-1', { extraRoles: ['townsfolk-2'] });
    kit.modify('townsfolk-2', { extraRoles: ['townsfolk-1'] });
    kit.input.scriptRoles = kit.input.scriptRoles.filter((role) => !['townsfolk-1', 'townsfolk-2'].includes(role));
    expect(codes(kit).filter((code) => code === 'role-not-in-script')).toHaveLength(2);
  });

  it('fails impossible adjustments instead of clamping townsfolk or inventing seats', () => {
    const kit = fixture();
    kit.modify('minion-1', { outsiderDelta: 5, minionDelta: 5 });
    expect(codes(kit)).toContain('impossible-composition');
  });

  it('requires ordinary starting alignments', () => {
    const kit = fixture();
    kit.input.players[0]!.alignment = 'evil';
    kit.input.players[4]!.alignment = 'good';
    expect(codes(kit)).toContain('invalid-starting-alignment');
  });

  it('permits exactly one evil real townsfolk when the declaration requires it', () => {
    const kit = fixture();
    kit.modify('townsfolk-1', { rules: ['one-evil-townsfolk'] });
    expect(codes(kit)).toContain('evil-townsfolk-count');
    kit.input.players[1]!.alignment = 'evil';
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    kit.input.players[2]!.alignment = 'evil';
    expect(codes(kit)).toContain('evil-townsfolk-count');
  });

  it('checks true demon adjacency including wraparound and sparse seat numbers', () => {
    const kit = fixture();
    kit.modify('minion-1', { rules: ['demon-neighbor'] });
    // 排序后的圈：恶魔 10 → 木偶 20 → 镇民 30/40/50，输入数组不重排。
    kit.input.players[4]!.seat = 10;
    kit.input.players[3]!.seat = 20;
    kit.input.players[0]!.seat = 30;
    kit.input.players[1]!.seat = 40;
    kit.input.players[2]!.seat = 50;
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    kit.input.players[3]!.seat = 60;
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    kit.input.players[3]!.seat = 35;
    expect(codes(kit)).toContain('demon-neighbor-required');
  });

  it('does not skip a traveler when checking immediate neighbors', () => {
    const kit = fixture();
    kit.modify('minion-1', { rules: ['demon-neighbor'] });
    kit.add('traveler', 'traveler');
    for (const player of kit.input.players) player.seat *= 2;
    kit.input.players.push({ seat: 9, role: 'traveler', alignment: 'good' });
    expect(codes(kit)).toContain('demon-neighbor-required');
  });

  it('supports no evil characters with conserved good seats', () => {
    const kit = fixture({ townsfolk: 5, outsider: 0, minion: 0, demon: 0 });
    kit.modify('townsfolk-1', { rules: ['no-evil-characters'] });
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    kit.input.players[1]!.alignment = 'evil';
    expect(codes(kit)).toContain('invalid-starting-alignment');
  });

  it('replaces minions with copies of the declaring demon', () => {
    const kit = fixture({ townsfolk: 3, outsider: 0, minion: 0, demon: 2 });
    kit.modify('demon-1', { rules: ['replace-minions-with-self'] });
    kit.input.players[4]!.role = 'demon-1';
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    kit.input.players[4]!.role = 'demon-2';
    expect(codes(kit)).toContain('replacement-role-required');
  });

  it('requires more than half the non-travelers to be the majority role with good remaining categories', () => {
    const kit = fixture({ townsfolk: 3, outsider: 0, minion: 0, demon: 3 });
    kit.modify('demon-1', { rules: ['majority-self'] });
    for (const player of kit.input.players.slice(2)) { player.role = 'demon-1'; player.alignment = 'evil'; }
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);
    kit.input.players[3]!.role = 'townsfolk-3';
    kit.input.players[2]!.role = 'demon-2';
    kit.input.players[2]!.alignment = 'evil';
    kit.input.players[3]!.alignment = 'good';
    expect(codes(kit)).toContain('majority-role-required');
  });

  it('rejects conflicting whole-composition modes', () => {
    const kit = fixture();
    kit.modify('townsfolk-1', { rules: ['no-evil-characters'] });
    kit.modify('demon-1', { rules: ['majority-self'] });
    expect(codes(kit)).toContain('conflicting-setup-rules');
  });

  it('rejects undocumented majority/count-modifier combinations even when deltas cancel', () => {
    const kit = fixture({ townsfolk: 1, outsider: 0, minion: 0, demon: 4 });
    kit.modify('demon-1', { rules: ['majority-self'] });
    for (const player of kit.input.players.slice(1, 4)) player.role = 'demon-1';
    kit.modify('townsfolk-1', { outsiderDelta: 1 });
    kit.modify('demon-4', { outsiderDelta: -1 });
    expect(codes(kit)).toContain('conflicting-setup-rules');
  });

  it('does not let traveler copies satisfy a majority of non-traveler seats', () => {
    const kit = fixture();
    kit.add('majority-traveler', 'traveler');
    kit.modify('majority-traveler', { rules: ['majority-self'] });
    for (const seat of [6, 7, 8]) {
      kit.input.players.push({ seat, role: 'majority-traveler', alignment: 'good' });
    }
    expect(codes(kit)).toContain('majority-role-required');
  });

  it('rejects invalid active plugin declarations before interpreting setup', () => {
    const kit = fixture();
    kit.modify('minion-1', { outsiderDelta: 99 });
    expect(codes(kit)).toContain('invalid-character-contract');
  });

  it('validates setup requirement choices only when a choices map is supplied', () => {
    const kit = fixture();
    kit.modify('townsfolk-1', {
      requirements: [
        { id: 'disguise', kind: 'role', prompt: '选择伪装', candidates: () => ['outsider-1'] },
      ],
    });
    const seat = kit.input.players.find((player) => player.role === 'townsfolk-1')!.seat;

    // 不提供 Map：CLI 手玩在发牌阶段回退提问。
    expect(validateGameSetup(kit.input, kit.registry).ok).toBe(true);

    const missing = validateGameSetup(
      { ...kit.input, setupChoices: new Map() },
      kit.registry,
    );
    expect(missing.issues.map((issue) => issue.code)).toContain('setup-choice-required');

    const outOfRange = validateGameSetup(
      { ...kit.input, setupChoices: new Map([[seat, { disguise: 'townsfolk-2' }]]) },
      kit.registry,
    );
    expect(outOfRange.issues.map((issue) => issue.code)).toContain('invalid-setup-choice');

    const undeclared = validateGameSetup(
      { ...kit.input, setupChoices: new Map([[seat, { other: 'outsider-1' }]]) },
      kit.registry,
    );
    expect(undeclared.issues.map((issue) => issue.code)).toContain('invalid-setup-choice');

    const emptyCandidates = fixture();
    emptyCandidates.modify('townsfolk-1', {
      requirements: [
        { id: 'disguise', kind: 'role', prompt: '选择伪装', candidates: () => [] },
      ],
    });
    expect(validateGameSetup(
      { ...emptyCandidates.input, setupChoices: new Map() },
      emptyCandidates.registry,
    ).issues.map((issue) => issue.code)).toContain('unsatisfiable-setup-requirement');

    const valid = validateGameSetup(
      { ...kit.input, setupChoices: new Map([[seat, { disguise: 'outsider-1' }]]) },
      kit.registry,
    );
    expect(valid.ok).toBe(true);
  });

  it('reports a throwing requirement candidate as an invalid character contract', () => {
    const kit = fixture();
    kit.modify('townsfolk-1', {
      requirements: [
        {
          id: 'disguise', kind: 'role', prompt: '选择伪装',
          candidates: () => { throw new Error('boom'); },
        },
      ],
    });
    const result = validateGameSetup({ ...kit.input, setupChoices: new Map() }, kit.registry);
    expect(result.issues.map((issue) => issue.code)).toContain('invalid-character-contract');
    expect(result.issues.find((issue) => issue.code === 'invalid-character-contract')?.message)
      .toContain('threw');
  });

  it('rejects choices for a seat that has no assigned role', () => {
    const kit = fixture();
    const result = validateGameSetup(
      { ...kit.input, setupChoices: new Map([[99, { disguise: 'outsider-1' }]]) },
      kit.registry,
    );
    expect(result.issues.map((issue) => issue.code)).toContain('invalid-setup-choice');
    expect(result.issues.map((issue) => issue.path)).toContain('setup[99].choices');
  });

  it('leaves assignments, ordering and setup metadata unchanged', () => {
    const kit = fixture();
    kit.input.players.reverse();
    const before = structuredClone(kit.input);
    const first = validateGameSetup(kit.input, kit.registry);
    const second = validateGameSetup(kit.input, kit.registry);
    expect(first).toEqual(second);
    expect(kit.input).toEqual(before);
  });
});
