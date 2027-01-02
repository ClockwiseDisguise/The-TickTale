import { useCallback, useState } from 'react';
import { ArrowLeft, ChevronRight, Search } from 'lucide-react';
import { adminNetworksResponseSchema, type AdminNetworksQuery } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { Modal } from '../../shared/ui/Modal';
import { Pager, ReadState } from '../records/controls';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';
import { beijingTime, modes, periods } from './activity';

type Dates = Pick<AdminNetworksQuery, 'period' | 'fromDate' | 'toDate'>;
type Filter = { subject?: string; network?: string; label?: string; offset: number };
const pageSize = 10;

export function useNetworks(query: AdminNetworksQuery, denied: () => void) {
  const suffix = queryString(query);
  const load = useCallback(async () => adminNetworksResponseSchema.parse(await http('/admin/usage/networks' + suffix)), [suffix]);
  return useArchiveRead(load, false, denied);
}

export function NetworkUsage({ dates, subject, close, onDenied }: {
  dates: Dates; subject: string; close(): void; onDenied(): void;
}) {
  const [term, setTerm] = useState(subject);
  const [stack, setStack] = useState<Filter[]>([{ subject: subject || undefined, offset: 0 }]);
  const current = stack.at(-1)!;
  const range = dates.fromDate && dates.toDate ? dates.fromDate + ' 至 ' + dates.toDate : periods[dates.period ?? 'week'];
  const { data, error, loading, refresh } = useNetworks({ ...dates, network: current.network, subject: current.subject,
    offset: current.offset, limit: pageSize }, onDenied);
  const clear = () => { setTerm(''); setStack([{ offset: 0 }]); };
  function open(next: Filter) {
    setTerm(next.subject ?? '');
    setStack(old => [...old, next]);
  }
  function page(n: number) {
    setStack(old => [...old.slice(0, -1), { ...current, offset: current.offset + n * pageSize }]);
  }
  return <Modal title="同 IP 关联查询" onClose={close}>
    <section className="network-query" aria-busy={loading}>
      <p className="dc-note">{range} · 联机和线下说书。点编号或账号查用过的 IP，点地址查同 IP 的游客与账号。共用网络不代表同一人。</p>
      <form onSubmit={event => {
        event.preventDefault();
        const input = term.trim();
        if (!input) { clear(); return; }
        const subject = input.startsWith('@') ? input.toLowerCase() : '#' + input.replace(/^#/, '').toUpperCase();
        setStack([{ subject, offset: 0 }]);
      }}>
        <input aria-label="查询游客编号或账号" type="search" maxLength={64} pattern="(@[^\s]+|#?[A-Za-z0-9_\-]+)"
          placeholder="游客编号或 @用户名" value={term} onChange={e => setTerm(e.target.value)} />
        <button type="submit" className="button button--secondary" aria-label="查询关联"><Search size={16} /></button>
        {(term || current.subject || current.network) && <button type="button" className="text-button" onClick={clear}>全部</button>}
      </form>
      <div className="dc-row">
        {stack.length > 1 && <button type="button" className="text-button" onClick={() => {
          setTerm(stack.at(-2)?.subject ?? ''); setStack(stack.slice(0, -1));
        }}><ArrowLeft size={14}/>返回上级</button>}
        <strong>{current.label ?? current.subject ?? '全部网络'}</strong>
        {data && <small>{data.distinct} 个 IP · {data.guests} 个游客编号 · {data.accounts} 个账号</small>}
      </div>
      <ReadState loading={loading && !data} error={error} retry={refresh} />
      {data && !data.total && <p className="dc-note">所选日期内没有符合条件的操作 IP 记录。</p>}
      {data && data.total > 0 && <ul className="usage-entries" aria-label="IP 关联明细">
        {data.items.map(item => {
          const label = item.masked + ' · ' + item.network.slice(0, 6).toUpperCase();
          return <li key={item.subject + item.network + item.mode}>
            <button className="text-button" type="button" disabled={!!current.subject} onClick={() =>
              open({ subject: item.subject, offset: 0 })}>{item.subject}</button>
            <button className="text-button" type="button" disabled={!!current.network}
              onClick={() => open({ network: item.network, label, offset: 0 })}>{label}</button>
            <small>{modes[item.mode]} · {beijingTime(item.at).slice(0, 16)}</small>
          </li>;
        })}
      </ul>}
      <Pager busy={loading} index={current.offset / pageSize} more={!!data && current.offset + pageSize < data.total}
        previous={() => page(-1)} next={() => page(1)} />
      <p className="dc-note">地址已脱敏，末尾短码用于区分同一网段内的不同 IP。每种玩法显示最近一次操作时间，精确到分钟。记录保留 90 天。</p>
    </section>
  </Modal>;
}

export function NetworkSummary({ result, show }: { result: ReturnType<typeof useNetworks>; show(): void }) {
  return <div className="dc-row network-summary">
    <span>独立 IP　<strong>{result.data?.distinct ?? '—'}</strong></span>
    {result.data && <small>有 IP 记录的游客编号 {result.data.guests} 个 · 账号 {result.data.accounts} 个</small>}
    <button className="text-button" type="button" onClick={show}>同 IP 关联查询<ChevronRight size={14} /></button>
    <ReadState loading={!result.data && result.loading} error={result.error} retry={result.refresh} />
  </div>;
}
