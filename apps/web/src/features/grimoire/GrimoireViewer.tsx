import { useCopy } from '../../shared/i18n';
import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { BookOpen, Check, ChevronDown, ChevronLeft, EyeOff, ScrollText, UsersRound } from 'lucide-react';
import { GameText } from '../game/text/GameText';
import { playerName } from '../game/text/playerName';
import { GrimoireSeats } from './GrimoireSeats';
import { grimoireGroups, grimoireStatus, type PlayerNames, type ViewedBook } from './grimoireEntries';
import './grimoire.css';

function GrimoireLog({ book, names, filter, showAll }: {
  book: ViewedBook; names: PlayerNames; filter?: number; showAll(): void;
}) {
  const { t } = useCopy();
  const status = grimoireStatus(book, names, filter);
  const groups = grimoireGroups(book, names, filter);
  const seatRoles = new Map(book.players.flatMap(row => row.role ? [[row.seat, row.role] as const] : []));
  const factions = new Map(book.players.flatMap(row => row.role && row.alignment ? [[row.seat, row.alignment] as const] : []));
  return <div className="grimoire-inside">
    {filter !== undefined && <button type="button" className="grimoire-back" onClick={showAll}>
      <ChevronLeft size={16} />全部日志　/　{playerName(filter, names.find(item => item.number === filter)?.name)}
    </button>}
    {status.length > 0 && <section className="grimoire-log">
      <h3>{t('当前状态')}</h3>
      {status.map((line, index) => <p key={index} className="grimoire-line">
        <GameText text={line} seats={names} factions={factions} seatRoles={seatRoles} />
      </p>)}
    </section>}
    {groups.map((group, index) => <details key={group.id} className="grimoire-log" open={index === 0 || filter !== undefined}>
      <summary>{group.title}<ChevronDown size={16} aria-hidden="true" /></summary>
      {group.rows.map(row => <p key={row.id} className="grimoire-line">
        <GameText text={row.text} seats={names} factions={row.factions} seatRoles={row.seatRoles} />
      </p>)}
    </details>)}
    {!groups.length && !status.length && <p className="grimoire-empty">{filter ? t('暂无相关日志') : t('暂无可展示的日志')}</p>}
  </div>;
}

type Page = 'handoff' | 'seats' | 'log' | 'covered' | 'finished';
const tabs = [{ id: 'seats', label: '座位', icon: UsersRound }, { id: 'log', label: '日志', icon: ScrollText }] as const;
type Props = { book: ViewedBook; names: PlayerNames; night: number; onFinish(): void } & (
  | { handoff: true; onCover?: never; blocked?: never }
  | { handoff?: false; onCover(): void; blocked: boolean }
);

export function GrimoireViewer({ book, names, night, handoff, onCover, onFinish, blocked }: Props) {
  const { t } = useCopy();
  const dialog = useRef<HTMLDialogElement>(null);
  const id = useId();
  const [page, setPage] = useState<Page>(handoff ? 'handoff' : 'seats');
  const [filter, setFilter] = useState<number>();
  const reading = page === 'seats' || page === 'log';
  const finish = () => { setPage('finished'); onFinish(); };
  const cover = () => { setPage('covered'); onCover?.(); };

  // 不保留退场动画或离屏副本。切到后台时，线下交接只能由说书人解锁。
  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.focus({ preventScroll: true });
    return () => node.close();
  }, []);
  useLayoutEffect(() => {
    if (page === 'finished' || (!handoff && !reading)) return;
    function interrupt() {
      if (handoff) finish();
      else cover();
    }
    function visibility() { if (document.hidden) interrupt(); }
    window.addEventListener('blur', interrupt);
    window.addEventListener('pagehide', interrupt);
    window.addEventListener('offline', interrupt);
    document.addEventListener('visibilitychange', visibility);
    visibility();
    return () => {
      window.removeEventListener('blur', interrupt);
      window.removeEventListener('pagehide', interrupt);
      window.removeEventListener('offline', interrupt);
      document.removeEventListener('visibilitychange', visibility);
    };
  }, [page, handoff, onCover, onFinish]);

  return createPortal(<dialog className="grimoire-viewer" data-phase="night" ref={dialog} aria-label={t('魔典')}
    onCancel={event => {
      event.preventDefault();
      if (reading) cover();
      else if (handoff && page !== 'finished') finish();
    }}>
    {reading ? <>
      <header className="grimoire-header">
        <div className="grimoire-title"><BookOpen size={23} /><h1>{t('魔典')}</h1><small>第 {night} 夜</small></div>
        <button type="button" onClick={cover}><EyeOff size={17} />{t('遮屏')}</button>
      </header>
      <nav className="grimoire-tabs" role="tablist" aria-label={t('魔典内容')}>
        {tabs.map(({ id: tab, label, icon: Icon }) => <button key={tab} type="button" role="tab"
          id={id + tab} aria-controls={id} aria-selected={page === tab}
          onClick={() => { setFilter(undefined); setPage(tab); }}><Icon size={18} />{label}</button>)}
      </nav>
      <section className="grimoire-main" role="tabpanel" id={id} aria-labelledby={id + page}>
        {page === 'seats' ? <GrimoireSeats book={book} names={names}
          onRelated={seat => { setFilter(seat); setPage('log'); }} />
          : <GrimoireLog key={filter} book={book} names={names} filter={filter} showAll={() => setFilter(undefined)} />}
      </section>
      <footer><button type="button" className="grimoire-cta" disabled={blocked} onClick={finish}>
        <Check size={20} />{t('查看完毕')}
      </button></footer>
    </> : <>
      {handoff && page !== 'finished' && <button type="button" className="grimoire-handoff-exit" onClick={finish}>
        {page === 'handoff' ? t('取消交接') : t('交还说书人')}
      </button>}
      <div className="grimoire-intro">
        <div className="grimoire-emblem"><EyeOff size={48} strokeWidth={1.35} /></div>
        <h2>{page === 'handoff' ? `请交给 ${book.actorSeat} 号玩家` : t('已遮屏')}</h2>
        {handoff && page !== 'finished' && <p>{t('确认只有你能看到屏幕后再打开。')}</p>}
      </div>
      <footer>
        {handoff && page !== 'finished' ? <button type="button" className="grimoire-cta"
          onClick={() => { setFilter(undefined); setPage('seats'); }}>
          <BookOpen size={20} />{page === 'handoff' ? t('查看魔典') : t('继续查看')}
        </button> : <button type="button" className="grimoire-cta" disabled={blocked}
          onClick={page === 'finished' ? finish : cover}>{page === 'finished' ? t('查看完毕') : t('返回行动卡')}</button>}
      </footer>
    </>}
  </dialog>, document.body);
}
