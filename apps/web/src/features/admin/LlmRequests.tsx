import { CompactGroup } from '../../shared/ui/CompactControls';
import { useCallback, useRef, useState } from 'react';
import { isOffset, isOption, isRecord, isString, stringFields, useViewState } from '../../shared/pageState';
import { ChevronRight, Search } from 'lucide-react';
import type { LlmRequestListDto, LlmRequestMetadataDto } from '@ticktale/protocol';
import { Pager, ReadState, SelectFilter, time } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { listAttempts } from './llmTransport';
import { AttemptDetail, attemptKind, executionStatus, parseStatus, taskLabel, transportStatus } from './AttemptDetail';

const initial = { gameId: '', actorId: '', actorKind: '', roleId: '', seat: '', task: '', model: '', status: '', startedFrom: '', startedTo: '' };
const fields = { gameId: '对局 ID', model: '模型', task: '任务', actorId: '发起方 ID', roleId: '角色 ID', seat: '座位' };
const validFilterFields = stringFields(initial);
const validFilter = (value: unknown): value is typeof initial => validFilterFields(value)
  && isOption(value.status, transportStatus) && ['', 'player', 'storyteller'].includes(value.actorKind)
  && (!value.startedFrom || Number.isFinite(Date.parse(value.startedFrom)))
  && (!value.startedTo || Number.isFinite(Date.parse(value.startedTo)));
type TracePages = NonNullable<LlmRequestListDto['nextCursor']>[];
const validPages = (value: unknown): value is TracePages => Array.isArray(value)
  && value.every(cursor => isRecord(cursor) && isOffset(cursor.startedAt) && isString(cursor.attemptId));

function formatDuration(ms: number | null) {
  if (ms === null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatUsage(usage: LlmRequestMetadataDto['usage']) {
  if (!usage) return '—';
  return `${usage.inputTokens}/${usage.outputTokens}`;
}

function statusTone(status: LlmRequestMetadataDto['status']) {
  if (status === 'succeeded') return 'admin-badge admin-badge--ok';
  if (status === 'failed') return 'admin-badge admin-badge--fail';
  if (status === 'pending') return 'admin-badge admin-badge--active';
  return 'admin-badge admin-badge--muted';
}

export function LlmRequests({ gameId, onGame, onDenied }: { gameId: string; onGame(id: string): void; onDenied(): void }) {
  const [filter, setFilter] = useViewState('traces.filter', { ...initial, gameId }, validFilter, !gameId);
  const [draft, setDraft] = useState(filter);
  const [filterError, setFilterError] = useState('');
  const [pages, setPages] = useViewState<TracePages>('traces.pages', [], validPages, !gameId);
  const [selected, setSelected] = useViewState('traces.selected', '', isString, !gameId);
  const revoked = useRef(false);
  const revoke = useCallback(() => { revoked.current = true; onDenied(); }, [onDenied]);
  const cursor = pages.at(-1);
  const timestamp = (value: string) => value ? new Date(value).getTime() : undefined;
  const search = queryString({ ...filter, startedFrom: timestamp(filter.startedFrom), startedTo: timestamp(filter.startedTo),
    afterStartedAt: cursor?.startedAt, afterAttemptId: cursor?.attemptId });
  const load = useCallback(() => listAttempts(search), [search]);
  const list = useArchiveRead(load, true, revoke);
  const metadata = list.data?.items.find(item => item.attemptId === selected);
  const change = (key: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [key]: value }));
  function apply(next: typeof draft) {
    setSelected(''); setPages([]); setFilter(next); setFilterError('');
  }
  if (selected) return <AttemptDetail key={selected} id={selected} metadata={metadata} onDenied={revoke}
    authorized={() => !revoked.current} back={() => setSelected('')} onGame={onGame} />;
  return <div className="archive-workspace">
    <div className="admin-section-heading">
      <h2>AI 调试</h2>
      <p>按对局、模型、任务与时间范围检索模型调用日志与请求详情。</p>
    </div>
    <CompactGroup title="筛选请求" summary={Object.values(draft).filter(Boolean).length + ' 项条件'}>
    <form className="admin-filter-card" onSubmit={event => {
      event.preventDefault();
      if (draft.startedFrom && draft.startedTo && draft.startedFrom > draft.startedTo) {
        setFilterError('结束时间不能早于开始时间。'); return;
      }
      apply(draft);
    }}>
      <div className="archive-filters trace-filters">{Object.entries(fields).map(([field, label]) => {
        const key = field as keyof typeof fields;
        return <label key={key} className="field"><span className="field__label">{label}</span><input type={key === 'seat' ? 'number' : 'text'}
          min={key === 'seat' ? 1 : undefined} value={draft[key]} onChange={event => change(key, event.target.value.trimStart())} /></label>;
      })}
      <SelectFilter label="发起方类型" value={draft.actorKind} options={{ player: '玩家', storyteller: '说书人' }} change={value => change('actorKind', value)} />
      <SelectFilter label="传输状态" value={draft.status} options={transportStatus} change={value => change('status', value)} />
      {(['startedFrom', 'startedTo'] as const).map(key => <label key={key} className="field trace-date"><span className="field__label">{key === 'startedFrom' ? '开始时间' : '结束时间'}</span>
        <input type="datetime-local" value={draft[key]} onChange={event => change(key, event.target.value)} /></label>)}</div>
      {filterError && <p className="form-error" role="alert">{filterError}</p>}
      <div className="archive-filter-actions"><button className="button button--secondary" type="submit"><Search size={16} />筛选请求</button>
        <button className="text-button" type="button" onClick={() => { setDraft(initial); apply(initial); }}>清空筛选</button></div>
    </form>
    </CompactGroup>
    <ReadState loading={!list.data && list.loading} error={list.error} retry={list.refresh} />
    {list.data && (list.data.items.length ? <div className="admin-table-wrap trace-results"><table className="admin-table">
      <thead><tr><th>时间</th><th>服务 / 模型</th><th>发起方</th><th>任务</th><th>状态</th><th>耗时 / Token</th><th className="admin-table__actions">操作</th></tr></thead>
      <tbody>{list.data.items.map(item => <tr key={item.attemptId}>
        <td className="admin-table__nowrap admin-table__muted">{time(item.startedAt)}</td>
        <td>{item.provider && <><span className="admin-badge admin-badge--muted">{item.provider}</span>{' '}</>}<span className="admin-table__primary">{item.model}</span>{item.kind !== 'initial' && <span className="admin-table__muted"> · {attemptKind[item.kind]}</span>}</td>
        <td className="admin-table__nowrap">{item.actorKind === 'storyteller' ? '说书人' : item.seat !== null ? `${item.seat} 号` : '玩家'}{item.roleId ? ` · ${item.roleId}` : ''}</td>
        <td className="admin-table__nowrap">{taskLabel(item.task)}<span className="admin-table__muted"> · D{item.day}</span></td>
        <td className="admin-table__nowrap"><span className={statusTone(item.status)}>{transportStatus[item.status]}</span>
          {item.parseStatus === 'failed' && <span className="admin-table__muted"> · 解析{parseStatus[item.parseStatus]}</span>}
          {item.executionStatus !== 'unknown' && item.executionStatus !== 'accepted' && <span className="admin-table__muted"> · {executionStatus[item.executionStatus]}</span>}
          {item.expired && <span className="admin-table__muted"> · 已到期</span>}</td>
        <td className="admin-table__nowrap">{formatDuration(item.durationMs)}<span className="admin-table__muted"> · {formatUsage(item.usage)}</span></td>
        <td className="admin-table__actions"><button type="button" className="admin-table__link" aria-label={'查看请求 ' + item.attemptId} onClick={() => setSelected(item.attemptId)}>详情<ChevronRight size={14} /></button></td>
      </tr>)}</tbody>
    </table></div>
      : <p className="records-message">没有符合条件的模型请求。</p>)}
    <Pager index={pages.length} more={!!list.data?.nextCursor} busy={list.loading} previous={() => setPages(pages.slice(0, -1))}
      next={() => { if (list.data?.nextCursor) setPages([...pages, list.data.nextCursor]); }} />
  </div>;
}
