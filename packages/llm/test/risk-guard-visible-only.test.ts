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
