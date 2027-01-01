import { useCopy } from '../../shared/i18n';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { AdminGameRecordDetailDto, GameRecordEventsDto } from '@ticktale/protocol';
import type { JournalEntry } from '@ticktale/core';
import { JournalList } from '../game/journal/JournalList';
import { PlayerLabel } from '../game/text/PlayerLabel';
import { roleById } from '../../shared/roles/catalog';
import { Disclosure } from '../../shared/ui/Disclosure';
import { ReadState, time } from './controls';
import { gameEvents } from './transport';
import { useArchiveRead } from './useArchiveRead';
import { remarkName, useRemarkVersion } from '../friends/remarkStore';

type EventRow = GameRecordEventsDto['items'][number];
type ChatEntry = Extract<EventRow['payload'], { kind: 'chat' }>['entry'];
type Group = { id: string; kind: 'journal'; entries: JournalEntry[] } | { id: string; kind: 'chat'; entries: ChatEntry[] };
function groupEvents(rows: EventRow[]) {
  const groups: Group[] = [];
  for (const row of rows) {
    const previous = groups.at(-1);
    if (row.payload.kind === 'chat') {
      if (previous?.kind === 'chat') previous.entries.push(row.payload.entry);
      else groups.push({ id: row.id, kind: 'chat', entries: [row.payload.entry] });
    }
    else if (previous?.kind === 'journal') previous.entries.push(row.payload.entry);
    else groups.push({ id: row.id, kind: 'journal', entries: [row.payload.entry] });
  }
  return groups;
}

export function ArchiveEvents({ admin, game, onDenied }: { admin: boolean; game: AdminGameRecordDetailDto; onDenied(): void }) {
  const [reset, setReset] = useState(0);
  return <EventStream key={reset} admin={admin} game={game} onDenied={onDenied} restart={() => setReset(value => value + 1)} />;
}
function EventStream({ admin, game, onDenied, restart }: {
  admin: boolean; game: AdminGameRecordDetailDto; onDenied(): void; restart(): void;
}) {
  const { t } = useCopy();
  useRemarkVersion();
  const previous = useRef<GameRecordEventsDto & { clipped: boolean } | null>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    const old = previous.current;
    const last = old?.items.at(-1);
    const page = await gameEvents(admin, game.gameId, old && last ? { scope: old.scope, order: last.order } : null);
    const sameStream = old?.scope === page.scope;
    const items = sameStream ? old.items.concat(page.items) : page.items;
    const combined = { ...page, items: items.slice(-600), clipped: items.length > 600 || (sameStream && old.clipped) };
    if (!signal.aborted) previous.current = combined;
    return combined;
  }, [admin, game.gameId]);
  const [hasMore, setHasMore] = useState(false);
  const result = useArchiveRead(load, game.status === 'running' && !hasMore, onDenied);
  const terminalRead = useRef(game.status);
  useEffect(() => {
    setHasMore(!!result.data?.nextCursor);
    if (terminalRead.current !== game.status && !result.loading) {
      terminalRead.current = game.status;
      result.refresh();
    }
  }, [result.data, result.loading, result.refresh, game.status]);
  const groups = useMemo(() => groupEvents(result.data?.items ?? []), [result.data]);
  const full = result.data?.scope === 'full';
  // 翻到最后一页后才能从最新身份沿换角记录还原此前的角色。
  const useRoster = full && !result.data?.nextCursor;
  const seats = game.participants.flatMap(p => p.seat === null ? [] : [{ id: p.actorId, number: p.seat,
    name: p.accountId ? remarkName(p.accountId, p.displayName || t('未记录')) : p.displayName ?? undefined,
    revealedRole: useRoster && p.role && roleById(p.role) ? p.role : undefined,
    revealedFaction: useRoster ? p.alignment ?? undefined : undefined,
    online: false, alive: p.alive ?? true, deadVoteUsed: false }]);
  const history = groups.flatMap(group => group.kind === 'journal' ? group.entries : []);
  // A visible archive contains only the viewer's own private deliveries and the public timeline.
  const recipients = new Set(history.flatMap(({ audience }) => audience.kind === 'seat' ? [audience.seat] : []));
  const selfSeat = !full && recipients.size === 1 ? recipients.values().next().value : undefined;
  return <section className="record-detail-journal"><div className="records-toolbar"><h3>{t('事件与公开聊天')}</h3>
    {result.data && <span className="records-note">{full ? t('完整记录') : t('个人视角')}</span>}</div>
    <ReadState loading={!result.data && result.loading} error={result.error} retry={result.refresh} />
    {result.data && <>{result.data.clipped && <p className="records-note">当前仅显示最近 600 条记录。<button type="button" className="text-button" onClick={restart}>{t('从头查看')}</button></p>}
      {!groups.length && <p className="records-note">{t('暂无记录或公开对话。')}</p>}
      {groups.map(group => group.kind === 'journal' ? <JournalList key={group.id} entries={group.entries} history={history} seats={seats} reader={{ storyteller: full, selfSeat }} />
        : <Disclosure key={group.id} title={t('公开对话')} className="archive-chat-group" headingLevel={4} defaultOpen count={group.entries.length}>
          {group.entries.map(entry => <article className="archive-chat" key={entry.seq}>
            <header><strong><PlayerLabel name={remarkName(entry.sender.accountId, entry.sender.displayName)} seat={game.participants.find(participant => participant.kind === 'player'
              && (participant.actorId === entry.sender.accountId || participant.accountId === entry.sender.accountId))?.seat} /></strong>
              <small>公开发言 · {time(entry.at)}</small></header><p>{entry.body}</p>
          </article>)}
        </Disclosure>)}
      {result.data.nextCursor && <button className="button button--secondary" type="button" disabled={result.loading} onClick={result.refresh}>{t('加载更多事件')}</button>}
    </>}
  </section>;
}
