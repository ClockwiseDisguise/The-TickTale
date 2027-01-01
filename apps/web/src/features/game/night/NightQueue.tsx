import { useCopy } from '../../../shared/i18n';
import type { StorytellerSnapshot } from '../model';
import { ActionIcon } from './ActionIcon';
import { composeStorytellerTimeline, storytellerTimelineGroups } from '../actions/storytellerTimeline';
import { playerName } from '../text/playerName';

export function NightQueue({ snapshot }: { snapshot: StorytellerSnapshot }) {
  const { t } = useCopy();
  const groups = storytellerTimelineGroups(composeStorytellerTimeline(snapshot.queue, snapshot.seats), snapshot.seats);
  const status = (group: typeof groups[number]) => group.cards.some(card => ['active', 'delegated'].includes(card.action.status)) ? 'active'
    : group.cards.every(card => ['done', 'skipped'].includes(card.action.status)) ? 'done' : 'waiting';
  const completed = groups.filter(group => status(group) === 'done').length;
  return <section className="night-queue night-queue--overview"><div className="section-heading"><h3>{t('夜晚行动队列')}</h3><span>{completed}/{groups.length}</span></div>
    <ol>{groups.map((group, index) => <li key={group.id} className={`action-deck__overview-node action-deck__overview-node--${status(group)}`} title={`${group.label} · ${{ waiting:'等待中',active:'进行中',done:'已完成' }[status(group)]}`}>
      <span className="action-deck__number">{(index + 1).toString().padStart(2, '0')}</span>
      <span className="action-deck__role-icon"><ActionIcon roleId={group.roleId} size={36} /></span>
      <span className="action-deck__name">{group.label}</span>
      {group.cards.some(card => card.action.recipientIds?.length) && <small>{[...new Set(group.cards.flatMap(card => card.action.recipientIds ?? []))].map(id => {
        const seat = snapshot.seats.find(seat => seat.id === id); return seat ? playerName(seat.number, seat.name) : `${id}号`;
      }).join('、')}</small>}
    </li>)}</ol>
  </section>;
}
