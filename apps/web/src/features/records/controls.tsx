import { useCopy, getCopy } from '../../shared/i18n';
import { compactViewportQuery, useViewportMatch } from '../../shared/useViewportMatch';
import { CompactOptions } from '../../shared/ui/CompactControls';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { AdminGameRecordSummaryDto } from '@ticktale/protocol';
import { LoadingDots } from '../../shared/ui/LoadingDots';

export function ReadState({ loading, error, retry }: { loading: boolean; error?: string; retry(): void }) {
  const { t } = useCopy();
  if (error) return <div className="records-message" role="alert">{error}<button type="button" className="text-button" onClick={retry}>{t('重新加载')}</button></div>;
  if (loading) return <LoadingDots label={t('正在读取…')} />;
  return null;
}
export function Pager({ index, more, busy, previous, next }: { index: number; more: boolean; busy: boolean; previous(): void; next(): void }) {
  const { t } = useCopy();
  if (index === 0 && !more) return null;
  return <nav className="archive-pager" aria-label={t('结果分页')}>
    <button type="button" className="button button--secondary" disabled={busy || !index} onClick={previous}><ChevronLeft size={16} />{t('上一页')}</button>
    <span>第 {index + 1} 页</span>
    <button type="button" className="button button--secondary" disabled={busy || !more} onClick={next}>{t('下一页')}<ChevronRight size={16} /></button>
  </nav>;
}
export function SelectFilter({ label, value, options, change }: { label: string; value: string; options: Record<string, string>; change(value: string): void }) {
  const { t } = useCopy();
  const compact = useViewportMatch(compactViewportQuery);
  if (compact) return <div className="field"><span className="field__label">{label}</span>
    <CompactOptions label={label} options={{ '': '全部', ...options }} value={value} change={change} />
  </div>;
  return <label className="field"><span className="field__label">{label}</span><select value={value} onChange={event => change(event.target.value)}>
    <option value="">{t('全部')}</option>{Object.entries(options).map(([key, name]) => <option key={key} value={key}>{name}</option>)}
  </select></label>;
}
export const roster = { human: '全真人', mixed: '人机混合', ai: '全 AI' };
export const storyteller = { human: '真人', ai: 'AI', unknown: '未知' };
export const status = { running: '进行中', finished: '已结束', interrupted: '已中断' };
export const sourceOptions = { room: '联机对局', 'live-storytelling': '线下说书', simulation: '单人模拟' };
export const source = { ...sourceOptions, result: '个人战绩' };
export const identity = { 'with-guests': '含游客', guest: '纯游客', mixed: '账号与游客混合', account: '无游客' };
export const roomReuseNote = '房号可能被复用，同房号的对局可能来自不同房间。';
export function duration(start: number | null, end: number | null) {
  if (start === null) return '—';
  return durationLabel((end ?? Date.now()) - start);
}
export function durationLabel(ms: number) {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return '不足 1 分钟';
  return minutes < 60 ? minutes + ' 分钟' : Math.floor(minutes / 60) + ' 小时' + (minutes % 60 ? ' ' + minutes % 60 + ' 分钟' : '');
}
export function StarterName({ game }: { game: AdminGameRecordSummaryDto }) {
  const { t } = useCopy();
  if (game.source === 'live-storytelling' && game.guest?.codes.length === 1) {
    return <span className="archive-starter">游客 #{game.guest.codes[0]}</span>;
  }
  if (!game.starterDisplayName && !game.starterUsername) return <span className="admin-table__muted">{t('未记录')}</span>;
  return <span className="archive-starter">{game.starterDisplayName}
    {game.starterUsername && <small>@{game.starterUsername}</small>}
  </span>;
}
export function gameSource(game: AdminGameRecordSummaryDto) {
  if (game.source === 'room' && game.roomId) return `联机对局 · #${game.roomId}`;
  const label = source[game.source];
  return game.title?.includes(label) ? '' : label;
}
export function rosterLabel(game: { source: keyof typeof source; roster: keyof typeof roster }) {
  if (game.source === 'live-storytelling') return '现场玩家';
  if (game.source === 'simulation' && game.roster === 'human') return '模拟座位';
  return roster[game.roster];
}
const formatter = new Intl.DateTimeFormat('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
export const time = (at: number | null) => at === null ? getCopy().t('未知') : formatter.format(at);
