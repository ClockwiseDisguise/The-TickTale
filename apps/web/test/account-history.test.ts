import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { MatchDetail } from '../src/features/account/ProfilePage';
import type { DemoMatchRecord } from '../src/shared/matchHistory';

const record: DemoMatchRecord = { id: 'local-game-1', time: 1_000, script: '暗流涌动', playerCount: 5, duration: 35, role: '僧侣', faction: 'good', result: 'win' };

it('shows the archived public seats and events instead of inventing sample players', () => {
  const markup = renderToStaticMarkup(createElement(MatchDetail, { match: { ...record, seats: [{ seat: 3, name: '真实本地同伴', role: '士兵', faction: 'good', alive: true }], events: [{ phase: '第三天', text: '五号被处决，善良阵营获胜。' }] }, onClose: () => {} }));
  expect(markup).toContain('真实本地同伴');
  expect(markup).toContain('第三天');
  expect(markup).toContain('五号被处决，善良阵营获胜。');
  expect(markup).not.toContain('晚风');
  expect(markup).not.toContain('示例记录');
});

it('does not manufacture a replay for an older record without archived detail', () => {
  const markup = renderToStaticMarkup(createElement(MatchDetail, { match: record, onClose: () => {} }));
  expect(markup).toContain('该记录未保存玩家详情');
  expect(markup).toContain('暂无已保存的公开事件');
  expect(markup).not.toContain('首轮提名未达处决票数');
});
