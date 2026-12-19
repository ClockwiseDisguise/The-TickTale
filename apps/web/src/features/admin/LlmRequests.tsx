import { CompactGroup } from '../../shared/ui/CompactControls';
import { useCallback, useMemo, useRef, useState } from 'react';
import { isOffset, isOption, isRecord, isString, stringFields, useViewState } from '../../shared/pageState';
import { ChevronDown, ChevronRight, Search } from 'lucide-react';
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
type ViewMode = 'grouped' | 'flat';
const validViewMode = (value: unknown): value is ViewMode => value === 'grouped' || value === 'flat';

function formatDuration(ms: number | null) {
  if (ms === null) return '—';
  return ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`;
}

function formatUsage(usage: LlmRequestMetadataDto['usage']) {
  if (!usage) return '—';
  return `${usage.inputTokens}/${usage.outputTokens}`;
}

function formatCompactTokens(value: number) {
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1)}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1)}k`;
  return String(value);
}

function isIssue(item: LlmRequestMetadataDto) {
  return item.status === 'failed' || item.parseStatus === 'failed';
}

function statusTone(status: LlmRequestMetadataDto['status']) {
  if (status === 'succeeded') return 'admin-badge admin-badge--ok';
  if (status === 'failed') return 'admin-badge admin-badge--fail';
  if (status === 'pending') return 'admin-badge admin-badge--active';
  return 'admin-badge admin-badge--muted';
}

function toDatetimeLocal(ms: number) {
  const date = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

interface GameGroup {
  readonly gameId: string;
  readonly roomId: string;
  readonly items: LlmRequestMetadataDto[];
  readonly latestAt: number;
  readonly earliestAt: number;
  readonly issueCount: number;
  readonly models: string[];
  readonly avgDurationMs: number | null;
  readonly inputTokens: number;
  readonly outputTokens: number;
}

function groupByGame(items: readonly LlmRequestMetadataDto[]): GameGroup[] {
  const map = new Map<string, LlmRequestMetadataDto[]>();
  for (const item of items) {
    const bucket = map.get(item.gameId);
    if (bucket) bucket.push(item);
    else map.set(item.gameId, [item]);
  }
  const result: GameGroup[] = [];
  for (const [gameId, bucket] of map) {
    let latestAt = bucket[0]!.startedAt;
    let earliestAt = bucket[0]!.startedAt;
    let issueCount = 0;
    let durationSum = 0;
    let durationCount = 0;
    let inputTokens = 0;
    let outputTokens = 0;
    const modelSet = new Set<string>();
    for (const item of bucket) {
      if (item.startedAt > latestAt) latestAt = item.startedAt;
      if (item.startedAt < earliestAt) earliestAt = item.startedAt;
      if (isIssue(item)) issueCount += 1;
      if (item.durationMs !== null) {
        durationSum += item.durationMs;
        durationCount += 1;
      }
      if (item.usage) {
        inputTokens += item.usage.inputTokens;
        outputTokens += item.usage.outputTokens;
      }
      modelSet.add(item.model);
    }
    result.push({
      gameId,
      roomId: bucket[0]!.roomId,
      items: bucket,
      latestAt,
      earliestAt,
      issueCount,
      models: [...modelSet],
      avgDurationMs: durationCount > 0 ? Math.round(durationSum / durationCount) : null,
      inputTokens,
      outputTokens,
    });
  }
  return result;
}

function RequestTable({ items, onSelect }: { items: readonly LlmRequestMetadataDto[]; onSelect(attemptId: string): void }) {
  return <div className="admin-table-wrap trace-results"><table className="admin-table">
    <thead><tr><th>时间</th><th>服务 / 模型</th><th>发起方</th><th>任务</th><th>状态</th><th>耗时 / Token</th><th className="admin-table__actions">操作</th></tr></thead>
    <tbody>{items.map(item => <tr key={item.attemptId} className={isIssue(item) ? 'trace-row--issue' : undefined}>
      <td className="admin-table__nowrap admin-table__muted">{time(item.startedAt)}</td>
      <td>{item.provider && <><span className="admin-badge admin-badge--muted">{item.provider}</span>{' '}</>}<span className="admin-table__primary">{item.model}</span>{item.kind !== 'initial' && <span className="admin-table__muted"> · {attemptKind[item.kind]}</span>}</td>
      <td className="admin-table__nowrap">{item.actorKind === 'storyteller' ? '说书人' : item.seat !== null ? `${item.seat} 号` : '玩家'}{item.roleId ? ` · ${item.roleId}` : ''}</td>
      <td className="admin-table__nowrap">{taskLabel(item.task)}<span className="admin-table__muted"> · D{item.day}</span></td>
      <td className="admin-table__nowrap"><span className={statusTone(item.status)}>{transportStatus[item.status]}</span>
        {item.parseStatus === 'failed' && <span className="admin-table__muted"> · 解析{parseStatus[item.parseStatus]}</span>}
        {item.executionStatus !== 'unknown' && item.executionStatus !== 'accepted' && <span className="admin-table__muted"> · {executionStatus[item.executionStatus]}</span>}
        {item.expired && <span className="admin-table__muted"> · 已到期</span>}</td>
      <td className="admin-table__nowrap">{formatDuration(item.durationMs)}<span className="admin-table__muted"> · {formatUsage(item.usage)}</span></td>
      <td className="admin-table__actions"><button type="button" className="admin-table__link" aria-label={'查看请求 ' + item.attemptId} onClick={() => onSelect(item.attemptId)}>详情<ChevronRight size={14} /></button></td>
    </tr>)}</tbody>
  </table></div>;
}

export function LlmRequests({ gameId, onGame, onDenied }: { gameId: string; onGame(id: string): void; onDenied(): void }) {
  const [filter, setFilter] = useViewState('traces.filter', { ...initial, gameId }, validFilter, !gameId);
  const [draft, setDraft] = useState(filter);
  const [filterError, setFilterError] = useState('');
  const [pages, setPages] = useViewState<TracePages>('traces.pages', [], validPages, !gameId);
  const [selected, setSelected] = useViewState('traces.selected', '', isString, !gameId);
  const [viewMode, setViewMode] = useViewState<ViewMode>('traces.view', 'grouped', validViewMode, !gameId);
  const [toggledGroups, setToggledGroups] = useState<Record<string, boolean>>({});
  const revoked = useRef(false);
  const revoke = useCallback(() => { revoked.current = true; onDenied(); }, [onDenied]);
  const cursor = pages.at(-1);
  const timestamp = (value: string) => value ? new Date(value).getTime() : undefined;
  const search = queryString({ ...filter, startedFrom: timestamp(filter.startedFrom), startedTo: timestamp(filter.startedTo),
    afterStartedAt: cursor?.startedAt, afterAttemptId: cursor?.attemptId });
  const load = useCallback(() => listAttempts(search), [search]);
  const list = useArchiveRead(load, true, revoke);
  const items = list.data?.items ?? [];
  const groups = useMemo(() => groupByGame(items), [items]);
  const issueTotal = useMemo(() => items.filter(isIssue).length, [items]);
  const metadata = items.find(item => item.attemptId === selected);
  const change = (key: keyof typeof draft, value: string) => setDraft(current => ({ ...current, [key]: value }));

  function apply(next: typeof draft) {
    setSelected('');
    setPages([]);
    setToggledGroups({});
    setDraft(next);
    setFilter(next);
    setFilterError('');
  }

  function applyQuickFilter(patch: Partial<typeof initial>) {
    apply({ ...initial, ...patch });
  }

  function isGroupExpanded(groupGameId: string) {
    if (groupGameId in toggledGroups) return toggledGroups[groupGameId]!;
    return groups.length === 1;
  }

  function toggleGroup(groupGameId: string) {
    setToggledGroups(current => ({ ...current, [groupGameId]: !isGroupExpanded(groupGameId) }));
  }

  if (selected) return <AttemptDetail key={selected} id={selected} metadata={metadata} onDenied={revoke}
    authorized={() => !revoked.current} back={() => setSelected('')} onGame={onGame} />;

  const showGrouped = viewMode === 'grouped' && !filter.gameId;
  const isAllQuick = !filter.status && !filter.actorKind && !filter.startedFrom && !filter.gameId;
  const isFailedQuick = filter.status === 'failed' && !filter.actorKind && !filter.gameId;
  const isStorytellerQuick = filter.actorKind === 'storyteller' && !filter.status && !filter.gameId;
  const isPlayerQuick = filter.actorKind === 'player' && !filter.status && !filter.gameId;

  return <div className="archive-workspace">
    <div className="admin-section-heading">
      <h2>AI 日志</h2>
      <p>默认按对局折叠展示模型调用，展开单局即可查看逐条请求与异常明细。</p>
    </div>

    <div className="trace-toolbar">
      <div className="trace-chips" role="group" aria-label="快捷筛选">
        <button type="button" className={`trace-chip${isAllQuick ? ' is-active' : ''}`} onClick={() => applyQuickFilter({})}>全部</button>
        <button type="button" className={`trace-chip${isFailedQuick ? ' is-active' : ''}`} onClick={() => applyQuickFilter({ status: 'failed' })}>仅看失败</button>
        <button type="button" className={`trace-chip${isStorytellerQuick ? ' is-active' : ''}`} onClick={() => applyQuickFilter({ actorKind: 'storyteller' })}>说书人</button>
        <button type="button" className={`trace-chip${isPlayerQuick ? ' is-active' : ''}`} onClick={() => applyQuickFilter({ actorKind: 'player' })}>AI 玩家</button>
        <button type="button" className={`trace-chip${filter.startedFrom && !filter.startedTo ? ' is-active' : ''}`}
          onClick={() => applyQuickFilter({ startedFrom: toDatetimeLocal(Date.now() - 60 * 60 * 1000) })}>最近 1 小时</button>
      </div>
      <div className="trace-toolbar__right">
        {list.data && <span className="trace-summary">
          本页 {items.length} 条{showGrouped && groups.length > 0 ? ` · ${groups.length} 局` : ''}{issueTotal > 0 ? <strong className="trace-summary__issue"> · {issueTotal} 异常</strong> : ''}
        </span>}
        {!filter.gameId && <div className="trace-view-switch" role="group" aria-label="展示方式">
          <button type="button" className={viewMode === 'grouped' ? 'is-active' : ''} aria-pressed={viewMode === 'grouped'} onClick={() => setViewMode('grouped')}>按对局分组</button>
          <button type="button" className={viewMode === 'flat' ? 'is-active' : ''} aria-pressed={viewMode === 'flat'} onClick={() => setViewMode('flat')}>全部流水</button>
        </div>}
      </div>
    </div>

    {filter.gameId && <div className="trace-scope-bar">
      <span>当前仅看对局 <code>{filter.gameId}</code></span>
      <div className="trace-scope-bar__actions">
        <button type="button" className="text-button" onClick={() => onGame(filter.gameId)}>查看对局复盘</button>
        <button type="button" className="text-button" onClick={() => apply({ ...filter, gameId: '' })}>返回全部对局</button>
      </div>
    </div>}

    <CompactGroup title="高级筛选" summary={Object.values(draft).filter(Boolean).length + ' 项条件'}>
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
        <button className="text-button" type="button" onClick={() => apply(initial)}>清空筛选</button></div>
    </form>
    </CompactGroup>

    <ReadState loading={!list.data && list.loading} error={list.error} retry={list.refresh} />
    {list.data && (items.length ? (showGrouped
      ? <div className="trace-group-list" aria-label="按对局分组的 AI 日志">
        {groups.map(group => {
          const expanded = isGroupExpanded(group.gameId);
          const modelSummary = group.models.length <= 2 ? group.models.join(' / ') : `${group.models[0]} 等 ${group.models.length} 个模型`;
          return <section key={group.gameId} className={`trace-group${group.issueCount > 0 ? ' trace-group--issue' : ''}`}>
            <div className="trace-group__row">
              <button type="button" className="trace-group__toggle" aria-expanded={expanded} onClick={() => toggleGroup(group.gameId)}>
                {expanded ? <ChevronDown size={16} aria-hidden="true" /> : <ChevronRight size={16} aria-hidden="true" />}
                <strong className="trace-group__id">对局 {group.gameId}</strong>
                <span className="trace-group__meta">房间 #{group.roomId}</span>
                <span className="trace-group__meta">{time(group.latestAt)}</span>
                <span className="trace-group__model">{modelSummary}</span>
                <span className="admin-badge admin-badge--muted">{group.items.length} 次</span>
                {group.issueCount > 0 && <span className="admin-badge admin-badge--fail">{group.issueCount} 异常</span>}
                <span className="trace-group__stats">均耗 {formatDuration(group.avgDurationMs)} · {formatCompactTokens(group.inputTokens)}/{formatCompactTokens(group.outputTokens)} Token</span>
              </button>
              <div className="trace-group__actions">
                <button type="button" className="text-button" onClick={() => apply({ ...filter, gameId: group.gameId })}>只看此局</button>
                <button type="button" className="text-button" onClick={() => onGame(group.gameId)}>对局复盘</button>
              </div>
            </div>
            {expanded && <div className="trace-group__body">
              <RequestTable items={group.items} onSelect={setSelected} />
            </div>}
          </section>;
        })}
      </div>
      : <RequestTable items={items} onSelect={setSelected} />)
      : <p className="records-message">没有符合条件的模型请求。</p>)}
    <Pager index={pages.length} more={!!list.data?.nextCursor} busy={list.loading} previous={() => setPages(pages.slice(0, -1))}
      next={() => { if (list.data?.nextCursor) setPages([...pages, list.data.nextCursor]); }} />
  </div>;
}
