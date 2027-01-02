import type { AdminGameRecordSummaryDto as Game } from '@ticktale/protocol';
import { beijingTime } from '../admin/activity';
import { durationLabel } from './controls';
import './archive-insights.css';

const slotMs = 5 * 60_000;

// 中断时间可能只是服务器清理存档的时间，不能用于估算游玩时长。
function elapsed(game: Game) {
  const end = game.status === 'finished' ? game.endedAt : game.activity?.lastAt;
  return game.startedAt === null || end == null || end < game.startedAt ? null : end - game.startedAt;
}

export function archiveDuration(game: Game) {
  const ms = elapsed(game);
  return ms === null ? '时长未知' : durationLabel(ms);
}

function dayLabel({ depth }: Game) {
  if (!depth) return '阶段未知';
  return depth.day ? '第 ' + depth.day + ' 天' : depth.night ? '首夜' : '已发牌未入夜';
}

export function GameDepth({ game }: { game: Game }) {
  const { depth } = game;
  return <span className="archive-depth">
    <span>{dayLabel(game)}</span>
    {depth && <span>{depth.alive == null ? '存活未知' : '存活 ' + depth.alive + ' 人'} · 提名 {depth.nominations} 次</span>}
  </span>;
}

function lastAction(game: Game) {
  const at = game.activity?.lastAt;
  if (at == null) return game.activity && !Object.keys(game.activity.bins).length ? '无有效操作' : '未知';
  return beijingTime(at);
}

export function GameTimes({ game }: { game: Game }) {
  return <span className="archive-times">
    <time>开局 {beijingTime(game.startedAt)}</time>
    <time>末次操作 {lastAction(game)}</time>
    <span>{archiveDuration(game)}</span>
  </span>;
}

export function ActivityChart({ game, detail = false }: { game: Game; detail?: boolean }) {
  const bins = game.activity?.bins;
  if (!bins) return <span className="admin-table__muted">操作分布未知</span>;
  const entries = Object.entries(bins);
  if (!entries.length) return <span className="admin-table__muted">无有效操作</span>;
  let total = 0, peak = 1, slots = Math.ceil((elapsed(game) ?? 0) / slotMs);
  for (const [index, count] of entries) {
    total += count;
    peak = Math.max(peak, count);
    slots = Math.max(slots, Number(index) + 1);
  }
  // 保留每格五分钟的刻度。长时间隔仅渲染两端，不按空闲时长创建节点。
  const limit = detail ? 48 : 16;
  const skipped = Math.max(0, slots - limit);
  const first = Math.min(slots, limit / 2);
  const hidden = skipped && entries.reduce((sum, [index, count]) =>
    Number(index) >= first && Number(index) < first + skipped ? sum + count : sum, 0);
  const summary = total + ' 次 · ' + entries.length + ' 个时段';
  const gap = '中间省略 ' + skipped + ' 格，含 ' + hidden + ' 次操作';
  const bar = (index: number) => {
    const count = bins[index] ?? 0;
    return <span key={index} className="archive-slot" title={`发牌后 ${index * 5}–${index * 5 + 5} 分钟 · ${count} 次操作`}>
      {count > 0 && <span style={{ height: count / peak * 100 + '%' }} />}
    </span>;
  };
  return <span className={detail ? 'archive-activity archive-activity--detail' : 'archive-activity'}>
    <span>{summary}</span>
    <span className="archive-bars" role="img" aria-label={'有效操作分布，每格 5 分钟，' + summary + (skipped ? '，' + gap : '')}>
      {Array.from({ length: first }, (_, i) => bar(i))}
      {skipped > 0 && <span className="archive-gap" title={gap}>…</span>}
      {Array.from({ length: Math.min(slots, limit) - first }, (_, i) => bar(first + skipped + i))}
    </span>
    {detail && skipped > 0 && <small>{gap}</small>}
  </span>;
}

export function ArchiveInsights({ game }: { game: Game }) {
  const { depth } = game;
  return <section className="archive-insights" aria-label="对局进度和有效操作">
    <h3>对局进度</h3>
    <dl className="archive-facts">
      <div><dt>达到阶段</dt><dd>{dayLabel(game)}</dd></div>
      <div><dt>存活人数</dt><dd>{depth?.alive == null ? '未知' : depth.alive + ' 人'}{depth?.reachedThree && ' · 曾剩 3 人'}</dd></div>
      <div><dt>提名 / 投票 / 处决</dt><dd>{depth ? `${depth.nominations} 次 / ${depth.votes} 轮 / ${depth.executions} 次` : '未知'}</dd></div>
      {game.voiceMembers !== undefined && <div><dt>语音参与人数</dt><dd>{game.voiceMembers} 人</dd></div>}
      <div><dt>最后有效操作</dt><dd>{lastAction(game)}</dd></div>
      <div><dt>{game.status === 'finished' ? '发牌至结算' : '发牌至最后有效操作'}</dt><dd>{archiveDuration(game)}</dd></div>
    </dl>
    <h3>有效操作分布</h3>
    <ActivityChart game={game} detail />
    <p className="records-note">从发牌起每 5 分钟一格，柱高表示有效操作次数。空格表示该时段没有记录到有效操作，无法据此判断玩家是否离开。</p>
  </section>;
}
