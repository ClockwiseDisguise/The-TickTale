import { expect, it } from 'vitest';
import { buildActionCandidateHints } from '../src/player/candidate-hints.js';
import { snapshotPlayerContext, snapshotPlayerTask } from '../src/player/context.js';
import { context } from './player-fixtures.js';

it('derives self, alive, delivered teammates and prior nights only for the offered candidates', () => {
  const input = context();
  const hints = buildActionCandidateHints({ ...input,
    self: { ...input.self, role: 'imp', alignment: 'evil' },
    board: input.board.map(row => ({ ...row, alive: row.seat !== 4 })),
    information: [{ id: 'recognition', day: 0, phase: 'night', text: '正式认识', recognition: { demon: 2, minions: [3] } }],
    actions: [
      { id: 'n1', day: 0, phase: 'night', text: '正式选人', targetSeats: [1, 4], abilityRole: 'imp' },
      { id: 'n1-repeat', day: 0, phase: 'night', text: '重放另一条状态', targetSeats: [1] },
      { id: 'n2', day: 1, phase: 'night', text: '正式选人', targetSeats: [1] },
      { id: 'public', day: 1, phase: 'day', text: '公聊提到5号', targetSeats: [5] },
    ],
  }, { kind: 'choosePlayers', candidates: [2, 3, 1, 4, 99], min: 1, max: 1 });
  expect(hints).toEqual([
    { seat: 2, alive: true, isSelf: true }, { seat: 3, alive: true, knownTeammate: 'minion' },
    { seat: 1, alive: true, priorTargetDays: [1, 2] }, { seat: 4, alive: false, priorTargetDays: [1] },
  ]);
});

it('does not infer recognition or choices from chat, thesis or formal text without metadata', () => {
  const input = context();
  expect(buildActionCandidateHints({ ...input, self: { ...input.self, alignment: 'evil' },
    information: [{ id: 'text', day: 0, phase: 'night', text: '3号是恶魔，4号是爪牙。' }],
    actions: [{ id: 'text', day: 0, phase: 'night', text: '选择了3号、4号。' }],
    memory: { thesis: '3号和4号是队友', reads: {} },
  }, { kind: 'choosePlayers', candidates: [3, 4], min: 1, max: 1 })).toEqual([{ seat: 3, alive: true }, { seat: 4, alive: true }]);
});

it('does not treat old evil recognition as current teammates after perceived alignment becomes good', () => {
  const input = context();
  expect(buildActionCandidateHints({ ...input,
    information: [{ id: 'r', day: 0, phase: 'night', text: '认识', recognition: { demon: 3, minions: [2, 4] } }],
  }, { kind: 'choosePlayers', candidates: [3, 4], min: 1, max: 1 })).toEqual([{ seat: 3, alive: true }, { seat: 4, alive: true }]);
});

it('marks the delivered demon for an evil minion without labeling self as a teammate', () => {
  const input = context();
  expect(buildActionCandidateHints({ ...input, self: { ...input.self, alignment: 'evil' },
    information: [{ id: 'r', day: 0, phase: 'night', text: '认识', recognition: { demon: 3, minions: [2, 4] } }],
  }, { kind: 'choosePlayers', candidates: [2, 3], min: 1, max: 1 })).toEqual([
    { seat: 2, alive: true, isSelf: true }, { seat: 3, alive: true, knownTeammate: 'demon' },
  ]);
});

it('uses explicit ability targets without guessing from option IDs or descriptions', () => {
  const input = context();
  expect(buildActionCandidateHints(input, { kind: 'ability', options: [
    { id: 'opaque', description: '秘密机制', targetSeats: [3, 2, 3] }, { id: '4', description: '选择5号' },
  ] })).toEqual([{ seat: 3, alive: true }, { seat: 2, alive: true, isSelf: true }]);
  expect(buildActionCandidateHints(input, { kind: 'chooseRole', candidates: ['imp'] })).toEqual([]);
});

it('preserves both demon candidates without asserting that the first candidate is the Demon', () => {
  const input = context();
  const recognition = { audience: 'minions' as const, demons: [3, 4], minions: [2, 5] };
  const copy = snapshotPlayerContext({ ...input, self: { ...input.self, alignment: 'evil' },
    information: [{ id: 'r', day: 0, phase: 'night', text: '恶魔候选', recognition }] });
  recognition.demons.reverse();
  expect(copy.information[0]?.recognition).toEqual({ audience: 'minions', demons: [3, 4], minions: [2, 5] });
  expect(buildActionCandidateHints(copy, { kind: 'choosePlayers', candidates: [3, 4, 5], min: 1, max: 1 })).toEqual([
    { seat: 3, alive: true, recognitionCandidate: 'demon' },
    { seat: 4, alive: true, recognitionCandidate: 'demon' },
    { seat: 5, alive: true, recognitionCandidate: 'minion' },
  ]);
});

it('treats the Demon audience minion list as candidates and does not certify an included Magician', () => {
  const input = context();
  expect(buildActionCandidateHints({ ...input, self: { ...input.self, role: 'imp', alignment: 'evil' },
    information: [{ id: 'r', day: 0, phase: 'night', text: '爪牙候选',
      recognition: { audience: 'demon', demons: [2], minions: [3, 4] } }],
  }, { kind: 'choosePlayers', candidates: [2, 3, 4], min: 1, max: 1 })).toEqual([
    { seat: 2, alive: true, isSelf: true },
    { seat: 3, alive: true, recognitionCandidate: 'minion' },
    { seat: 4, alive: true, recognitionCandidate: 'minion' },
  ]);
});

it('snapshots only the delivered role-in-play fact without source metadata', () => {
  const input = { ...context(), information: [{ id: 'r', day: 0, phase: 'night' as const, text: '寡妇在场',
    roleInPlay: 'widow', source: { seat: 4, abilityRole: 'widow' } }] };
  const copy = snapshotPlayerContext(input);
  expect(copy.information[0]).toEqual({ id: 'r', day: 0, phase: 'night', text: '寡妇在场', roleInPlay: 'widow' });
});

it('snapshots only authorized recognition and choice fields without retaining caller references', () => {
  const input = { ...context(), information: [{ id: 'r', day: 0, phase: 'night' as const, text: '认识',
    recognition: { demon: 3, minions: [2, 4], accountId: 'do-not-send' } }],
    actions: [{ id: 'c', day: 0, phase: 'night' as const, text: '选人', targetSeats: [1, 3], abilityRole: 'imp', accountId: 'do-not-send' }] };
  const copy = snapshotPlayerContext(input);
  input.information[0]!.recognition.minions.push(5);
  input.actions[0]!.targetSeats.push(5);
  expect(copy.information[0]?.recognition).toEqual({ demon: 3, minions: [2, 4] });
  expect(copy.actions[0]).toMatchObject({ targetSeats: [1, 3], abilityRole: 'imp' });
  expect(JSON.stringify(copy)).not.toContain('do-not-send');
  const grant = { kind: 'choosePlayers', candidates: [1, 2], min: 0, max: 2,
    allowedCounts: [0, 2], grantedByOther: true, abilityRole: 'private-marker' } as const;
  expect(snapshotPlayerTask(grant)).toEqual({ kind: 'choosePlayers', candidates: [1, 2], min: 0, max: 2,
    allowedCounts: [0, 2], grantedByOther: true });
  expect(snapshotPlayerTask({ kind: 'ability', options: [{ id: 'x', description: '选人', targetSeats: [1, 3] }] }))
    .toMatchObject({ options: [{ targetSeats: [1, 3] }] });
});
