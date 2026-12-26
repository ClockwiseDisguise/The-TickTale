import { expect, it } from 'vitest';
import { detectVisibleRiskFlags, parseDecisionAnswer, type PlayerContext } from '../src/player/index.js';
import { snapshotPlayerTask } from '../src/player/context.js';
import { context } from './player-fixtures.js';

const script = ['eviltwin', 'saint', 'goblin', 'vortox', 'mayor'];
const vote = (nominee: number) => ({
  kind: 'vote', nominee, nominator: 2, isDead: false, deadVoteAvailable: true, canRaise: true,
} as const);
function publicLine(from: number, text: string) {
  return { id: String(from), day: 1, phase: 'day' as const, from, text };
}

it('09 D2: checks both sides of the twin claim and ignores a Dreamer alternative and third-party quotes', () => {
  const base = context();
  const input: PlayerContext = {
    ...base, day: 2,
    board: Array.from({ length: 12 }, (_, index) => ({ ...base.board[0]!, seat: index + 1 })),
    publicChat: [
      publicLine(8, '先等等，11号是邪恶双子，这条信息我得直接摊出来。'),
      publicLine(6, '我这边首夜查2号，结果是博学者或邪恶双子。'),
      publicLine(4, '8号说11号是邪恶双子，具体是怎么确认的？'),
    ],
    get truth(): never { throw Error('forbidden'); },
  } as PlayerContext;
  for (const seat of [8, 11]) expect(detectVisibleRiskFlags(input, vote(seat), script).join('')).toContain('善良双子');
  for (const seat of [1, 2, 4, 6]) expect(detectVisibleRiskFlags(input, vote(seat), script)).toEqual([]);
  expect(detectVisibleRiskFlags(input, vote(8), ['saint'])).toEqual([]);
  expect(detectVisibleRiskFlags(input, { kind: 'nominate', candidates: [2, 8] }, script).join('')).toContain('8号');
});

it('recognizes an authorized twin receipt before either twin makes a public statement', () => {
  const input = { ...context(), information: [{ id: 'r', day: 0, phase: 'night' as const, text: '收到能力信息：4号的角色是镜像双子。' }] };
  expect(detectVisibleRiskFlags(input, vote(2), script).join('')).toContain('镜像双子');
  expect(detectVisibleRiskFlags(input, vote(4), script).join('')).toContain('镜像双子');
});

it('09 D1: only the recipient knows the pair until an explicit warning reaches a listener', () => {
  const base = context();
  const table: PlayerContext = {
    ...base, board: [...base.board, { ...base.board[0]!, seat: 11 }], publicChat: [], information: [],
  };
  const self = { ...base.self, role: 'savant', madnessConstraint: '你必须疯狂地证明自己是筑梦师，违背可能被处决。' };
  const receipt = { id: 'setup', day: 0, phase: 'night' as const, text: '收到设置信息：11号的角色是邪恶双子。' };
  const recipient = { ...table, self, information: [receipt] };
  const listener = { ...table, self: { ...base.self, seat: 3 } };
  const riskSeats = (ctx: PlayerContext) => [1, 2, 3, 11].filter(seat => detectVisibleRiskFlags(ctx, vote(seat), script).length);
  expect(riskSeats(recipient)).toEqual([2, 11]);
  expect(riskSeats(listener)).toEqual([]);
  expect(riskSeats({ ...listener, publicChat: [publicLine(2, '我是筑梦师，我有双子风险，处决我好人会输。')] })).toEqual([2]);
  const warning = publicLine(2, '别处决我，我跟11号是双子。');
  expect(riskSeats({ ...listener, currentCourtSpeeches: [warning] })).toEqual([2, 11]);
  expect(riskSeats({ ...listener, publicChat: [publicLine(2, '我和11号有双子风险。')] })).toEqual([2, 11]);
  expect(riskSeats({ ...listener, publicChat: [publicLine(1, '2号有双子风险，先别动。')] })).toEqual([2]);
  expect(riskSeats({ ...listener, privateChat: [{ ...warning, channel: 'direct', to: 3 }] })).toEqual([2, 11]);
  expect(riskSeats({ ...listener, privateChat: [{ ...warning, channel: 'direct', to: 4 }] })).toEqual([]);
  const alerts = detectVisibleRiskFlags(recipient, { kind: 'nominate', candidates: [2, 11] }, script);
  expect(alerts.join('')).toContain('2号、11号');
  expect(alerts.join('')).not.toContain(receipt.text);
});

it('does not turn alternatives, questions or free-form receipts into twin recognition', () => {
  const base = context();
  const input: PlayerContext = {
    ...base,
    publicChat: [
      publicLine(3, '我查到4号是邪恶双子或博学者。'),
      publicLine(4, '2号和3号是双子吗？'),
      publicLine(5, '我不是双子。'),
      publicLine(1, '我怀疑3号是邪恶双子。'),
    ],
    information: [
      { id: 'dreamer', day: 0, phase: 'night', text: '我当时是筑梦师，收到能力信息：5号是博学者或邪恶双子。' },
      { id: 'savant', day: 1, phase: 'day', text: '我当时是博学者，收到能力信息：第一条：1号是邪恶双子；第二条：恶魔还活着。' },
    ],
  };
  expect(detectVisibleRiskFlags(input, { kind: 'nominate', candidates: [1, 2, 3, 4, 5] }, script)).toEqual([]);
});

it('03: a private Saint claim warrants scrutiny without blocking a vote against an impostor', () => {
  const input = { ...context(),
    publicChat: [publicLine(1, '圣徒在场吗？'), publicLine(4, '我不是圣徒。'), publicLine(5, '1号和3号里有一人是圣徒。')],
    privateChat: [{ ...publicLine(3, '我是圣徒，别把我推上去。'), to: 2, channel: 'direct' as const }],
  };
  const riskAlerts = detectVisibleRiskFlags(input, vote(3), script);
  expect(riskAlerts.join('')).toContain('圣徒');
  for (const seat of [1, 4, 5]) expect(detectVisibleRiskFlags(input, vote(seat), script)).toEqual([]);
  const answer = { kind: 'vote', raised: true, useDeadVote: false };
  expect(parseDecisionAnswer(answer, { ...vote(3), riskAlerts })).toEqual(answer);
});

it('requires a current official Goblin claim, an open Vortox deadline or a live final-three Mayor claim', () => {
  const base = context();
  const input = { ...base, publicChat: [publicLine(3, '我是哥布林。'), publicLine(4, '我认镇长。')],
    board: base.board.map(row => row.seat === 5 ? { ...row, publicFlags: ['claimed_goblin'] } : row),
  };
  expect(detectVisibleRiskFlags(input, vote(3), script)).toEqual([]);
  expect(detectVisibleRiskFlags(input, vote(5), script).join('')).toContain('哥布林');
  expect(detectVisibleRiskFlags(input, vote(3), script, true).join('')).toContain('涡流');
  const finale = { ...input, dayCourt: { ...input.dayCourt!, onBlock: 2, aliveCount: 3 } };
  const alerts = detectVisibleRiskFlags(finale, vote(1), script, true);
  expect(alerts).toHaveLength(1);
  expect(alerts[0]).toContain('镇长');
  expect(detectVisibleRiskFlags({ ...finale, dayCourt: { ...finale.dayCourt, executedToday: 3 } }, vote(3), script, true)).toEqual([]);
});

it('snapshots the alert list and host timing markers without retaining mutable references', () => {
  const riskAlerts = ['提示'];
  const ballot = snapshotPlayerTask({ ...vote(2), prefetched: true, riskAlerts });
  const ask = snapshotPlayerTask({ kind: 'nominate', candidates: [2], nominationFallback: true, riskAlerts });
  riskAlerts.pop();
  expect(ballot).toMatchObject({ prefetched: true, riskAlerts: ['提示'] });
  expect(ask).toMatchObject({ nominationFallback: true, riskAlerts: ['提示'] });
});
