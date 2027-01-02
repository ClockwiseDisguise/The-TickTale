import { useCopy } from '../../../shared/i18n';
import type { JournalCategory, JournalEntry } from '@ticktale/core';
import { Disclosure } from '../../../shared/ui/Disclosure';
import type { Seat } from '../model';
import { journalGroups } from './journalGroups';
import type { JournalReader } from './summaryText';
import { journalSeats } from './journalSeats';
import { GameText } from '../text/GameText';

export function JournalList({ entries, seats, reader = {}, history = entries, filter = 'all', includeEntry, selectedEntryId, onSelectEntries, showPhase = true }: {
  entries: JournalEntry[];
  seats: Seat[];
  reader?: JournalReader;
  history?: readonly JournalEntry[];
  filter?: JournalCategory | 'all';
  showPhase?: boolean;
  includeEntry?: (entry: JournalEntry) => boolean;
  selectedEntryId?: string;
  onSelectEntries?: (entries: readonly JournalEntry[]) => void;
}) {
  const { t, label, english } = useCopy();
  if (!entries.length) return <p className="empty-log">{t('暂无记录')}</p>;
  const groups = journalGroups(entries, seats, reader, history);
  const visible = groups.map(group => ({ ...group, rows: group.rows.filter(row =>
    (filter === 'all' || row.categories.includes(filter)) && (!includeEntry || row.entries.some(includeEntry))) })).filter(group => group.rows.length > 0);
  return <div className="journal-view">
    {!visible.length ? <p className="empty-log">{label(includeEntry ? '暂无符合条件的记录' : '此分类暂无记录')}</p> : visible.map(group => {
      const timeline = <div key={group.id} className="game-timeline">{group.rows.map(row =>
        <article key={row.id} className={`journal-row${row.entries.some(item => item.id === selectedEntryId) ? ' journal-row--selected' : ''}`}>
          <span className="timeline-dot" aria-hidden="true" />
          <div className="journal-row-content">
            <p className="journal-summary"><GameText text={row.text} seats={seats} factions={row.factions} seatRoles={row.seatRoles} /></p>
            {onSelectEntries && journalSeats(row.entries).length > 0 && <button type="button" className="journal-locate" aria-label={(english ? 'Show on the table: ' : label('在圆桌上查看：')) + row.text}
              aria-pressed={row.entries.some(item => item.id === selectedEntryId)} onClick={() => onSelectEntries(row.entries)}>{label('查看相关座位')}</button>}
          </div>
        </article>
      )}</div>;
      if (!showPhase) return timeline;
      return <Disclosure key={group.id} title={group.title} headingLevel={4} headingClassName="journal-phase" className="journal-phase-group" defaultOpen count={group.rows.length}
        revealKey={group.rows.some(row => row.entries.some(entry => entry.id === selectedEntryId)) ? selectedEntryId : undefined}>
        {timeline}
      </Disclosure>;
    })}
  </div>;
}
