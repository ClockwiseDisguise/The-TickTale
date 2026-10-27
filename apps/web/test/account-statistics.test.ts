import { expect, it } from 'vitest';
import { summarizeMatches } from '../src/features/account/statistics';

it('excludes aborted matches from all denominators and keeps faction rates separate', () => {
  expect(summarizeMatches([
    { role: '洗衣妇', faction: 'good', result: 'win' },
    { role: '洗衣妇', faction: 'good', result: 'loss' },
    { role: '小恶魔', faction: 'evil', result: 'win' },
    { role: '小恶魔', faction: 'evil', result: 'aborted' },
  ])).toEqual({ total: 3, winRate: 67, goodRate: 50, evilRate: 100, roles: [{ role: '洗衣妇', count: 2, wins: 1, winRate: 50 }, { role: '小恶魔', count: 1, wins: 1, winRate: 100 }] });
});
it('represents no settled games without NaN percentages', () => {
  expect(summarizeMatches([])).toEqual({ total: 0, winRate: 0, goodRate: 0, evilRate: 0, roles: [] });
});
