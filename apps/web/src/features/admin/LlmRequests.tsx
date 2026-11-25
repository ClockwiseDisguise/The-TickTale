import { useCallback, useRef, useState } from 'react';
import { ChevronRight, Search } from 'lucide-react';
import type { LlmRequestListDto } from '@ticktale/protocol';
import { Pager, ReadState, SelectFilter, time } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { listAttempts } from './llmTransport';
import { AttemptDetail, transportStatus } from './AttemptDetail';

const initial = { gameId: '', actorId: '', actorKind: '', roleId: '', seat: '', task: '', model: '', status: '', startedFrom: '', startedTo: '' };
const fields = { gameId: '对局 ID', model: '模型', task: '任务', actorId: '操作者 ID', roleId: '角色 ID', seat: '座位' };
export function LlmRequests({ gameId, onGame, onDenied }: { gameId: string; onGame(id: string): void; onDenied(): void }) {
  const [draft, setDraft] = useState({ ...initial, gameId });
  const [filter, setFilter] = useState(draft);
  const [filterError, setFilterError] = useState('');
  const [pages, setPages] = useState<NonNullable<LlmRequestListDto['nextCursor']>[]>([]);
  const [selected, setSelected] = useState('');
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
  return <div className="archive-workspace"><h2>AI 调试</h2>
    <form onSubmit={event => {
      event.preventDefault();
      if (draft.startedFrom && draft.startedTo && draft.startedFrom > draft.startedTo) {
        setFilterError('时间范围的终点必须晚于或等于起点。'); return;
      }
      apply(draft);
    }}>
      <div className="archive-filters trace-filters">{Object.entries(fields).map(([field, label]) => {
        const key = field as keyof typeof fields;
        return <label key={key} className="field"><span className="field__label">{label}</span><input type={key === 'seat' ? 'number' : 'text'}
          min={key === 'seat' ? 1 : undefined} value={draft[key]} onChange={event => change(key, event.target.value.trimStart())} /></label>;
      })}
      <SelectFilter label="操作者类型" value={draft.actorKind} options={{ player: '玩家', storyteller: '说书人' }} change={value => change('actorKind', value)} />
      <SelectFilter label="传输状态" value={draft.status} options={transportStatus} change={value => change('status', value)} />
      {(['startedFrom', 'startedTo'] as const).map(key => <label key={key} className="field trace-date"><span className="field__label">{key === 'startedFrom' ? '请求开始时间（从）' : '请求开始时间（至）'}</span>
        <input type="datetime-local" value={draft[key]} onChange={event => change(key, event.target.value)} /></label>)}</div>
      {filterError && <p className="form-error" role="alert">{filterError}</p>}
      <div className="archive-filter-actions"><button className="button button--secondary" type="submit"><Search size={16} />筛选请求</button>
        <button className="text-button" type="button" onClick={() => { setDraft(initial); apply(initial); }}>清空筛选</button></div>
    </form>
    <ReadState loading={!list.data && list.loading} error={list.error} retry={list.refresh} />
    {list.data && (list.data.items.length ? <ul className="record-list">{list.data.items.map(item =>
      <li key={item.attemptId}><button type="button" className="record-open" aria-label={'查看请求 ' + item.attemptId} onClick={() => setSelected(item.attemptId)}>
        <span className="record-identity"><strong>{item.model}</strong><span className="admin-status">{transportStatus[item.status]}</span>
          <small>{item.task} · {item.actorKind === 'storyteller' ? '说书人' : '玩家'} {item.seat === null ? item.actorId : item.seat + ' 号'} · {time(item.startedAt)}</small>
          <small>{item.attemptId}{item.expired && ' · 正文已到期'}</small></span><ChevronRight size={18} className="record-open__chevron" /></button></li>)}</ul>
      : <p className="records-message">没有符合条件的模型请求。</p>)}
    <Pager index={pages.length} more={!!list.data?.nextCursor} busy={list.loading} previous={() => setPages(pages.slice(0, -1))}
      next={() => { if (list.data?.nextCursor) setPages([...pages, list.data.nextCursor]); }} />
  </div>;
}
