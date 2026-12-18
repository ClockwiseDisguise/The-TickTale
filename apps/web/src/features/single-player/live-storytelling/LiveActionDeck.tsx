import { createContext, useContext, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { ActionDeckView, type ActionDeckProps } from '../../game/actions/ActionDeck';
import { useActionDeck } from '../../game/actions/useActionDeck';
import type { NightAction } from '../../game/model';
import { useLive } from './context';

const LiveShownDeliveries = createContext<ReadonlySet<string> | undefined>(undefined);

function deliveryKey(action?: NightAction) {
  if (action?.cardStage !== 'delivered' || !action.cardRecipientId || action.content?.type !== 'information') return;
  return action.parallelDeliveries?.map(row => row.information.id).join('|') ?? action.information?.id ?? action.id;
}

export function useLiveDeliveryShown(action?: NightAction): boolean {
  const shown = useContext(LiveShownDeliveries);
  const key = deliveryKey(action);
  return !!shown && !!key && shown.has(key);
}

/** The server can finish several actions in one update. Only the host advances past a display. */
export function LiveActionDeck<T extends { id: string; action?: NightAction }>(props: ActionDeckProps<T>) {
  const { groups, current } = props;
  const live = useLive()!;
  const steps = groups.flatMap(group => group.disabled ? [] : group.cards.map(({ id, action }) => ({
    groupId: group.id, cardId: id, label: group.label,
    delivery: deliveryKey(action), waiting: action?.status === 'waiting',
  })));
  const [shown, setShown] = useState<Set<string>>(() => new Set());
  const pending = steps.filter(step => step.delivery && !shown.has(step.delivery));
  const active = steps.find(step => step.cardId === current?.cardId);
  const follow = pending[0] ?? active;
  const deck = useActionDeck(groups, follow);
  const selected = steps.find(step => step.cardId === deck.cursor?.cardId);
  const adjacent = selected && steps.slice(steps.indexOf(selected) + 1).find(step => !step.waiting);
  const following = selected && selected === pending[0];
  const next = following && adjacent?.groupId !== selected.groupId
    ? pending[1] ?? (active !== selected ? active : undefined)
    : adjacent;

  function advance() {
    if (!selected || !next) return;
    if (selected.delivery) setShown(new Set(shown).add(selected.delivery));
    if (next === active || next === (following ? pending[1] : follow)) deck.returnToCurrent();
    else deck.browse(next);
  }

  const nextLabel = next && next.groupId !== selected?.groupId ? next.label : undefined;
  const nextButton = <button type="button" className="live-step-next" disabled={!next || live.busy} onClick={advance}
    aria-label="下一步" title={nextLabel ? `下一步 · ${nextLabel}` : '下一步'}>
    下一步<ChevronRight size={15} aria-hidden="true" />{nextLabel && <span>{nextLabel}</span>}
  </button>;
  return <LiveShownDeliveries.Provider value={shown}>
    <ActionDeckView {...props} deck={deck} current={follow} pagingUnit="card"
      returnHint={pending.length ? '有信息待你展示' : props.returnHint}
      footerControls={selected?.delivery ? nextButton : undefined} />
  </LiveShownDeliveries.Provider>;
}
