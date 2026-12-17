import { useState } from 'react';
import { ChevronRight, Pause, Play } from 'lucide-react';
import { ActionDeckView, type ActionDeckProps } from '../../game/actions/ActionDeck';
import { useActionDeck, type DeckCursor } from '../../game/actions/useActionDeck';
import type { NightAction } from '../../game/model';
import { useLive } from './context';

function deliveryKey(action?: NightAction) {
  if (action?.cardStage !== 'delivered' || !action.cardRecipientId || action.content?.type !== 'information') return;
  return action.parallelDeliveries?.map(row => row.information.id).join('|') ?? action.information?.id ?? action.id;
}

/** The server can finish several actions in one update. Only the host advances past a display. */
export function LiveActionDeck<T extends { id: string; action?: NightAction }>(props: ActionDeckProps<T>) {
  const { groups, current } = props;
  const live = useLive()!;
  const steps = groups.flatMap(group => group.disabled ? [] : group.cards.map(({ id, action }, index) => ({
    groupId: group.id, cardId: id, index, label: group.label,
    delivery: deliveryKey(action), waiting: action?.status === 'waiting',
  })));
  const [held, setHeld] = useState<DeckCursor & { index: number }>();
  const [shown, setShown] = useState<Set<string>>(() => new Set());
  const pending = steps.filter(step => step.delivery && !shown.has(step.delivery));
  const active = steps.find(step => step.cardId === current?.cardId);
  const follow = pending[0] ?? active;
  // A decision can be replaced by a new card at the same position.
  const focus = steps.find(step => step.cardId === held?.cardId)
    ?? steps.find(step => step.groupId === held?.groupId && step.index === held?.index) ?? follow;
  const deck = useActionDeck(groups, focus);
  const selected = steps.find(step => step.cardId === deck.cursor?.cardId);
  const adjacent = selected && steps.slice(steps.indexOf(selected) + 1).find(step => !step.waiting);
  const following = !held && selected && selected === pending[0];
  const next = following && adjacent?.groupId !== selected.groupId
    ? pending[1] ?? (active !== selected ? active : undefined)
    : adjacent;

  function advance() {
    if (!selected || !next) return;
    if (selected.delivery) setShown(new Set(shown).add(selected.delivery));
    if (held) setHeld(next);
    if (held || next === active || next === (following ? pending[1] : follow)) deck.returnToCurrent();
    else deck.browse(next);
  }

  const toggleLabel = held ? '恢复自动' : '停止自动';
  const nextLabel = next && next.groupId !== selected?.groupId ? next.label : undefined;
  const nextButton = <button type="button" className="live-step-next" disabled={!next || live.busy} onClick={advance}
    aria-label="下一步" title={nextLabel ? `下一步 · ${nextLabel}` : '下一步'}>
    下一步<ChevronRight size={15} aria-hidden="true" />{nextLabel && <span>{nextLabel}</span>}
  </button>;
  const toolbar = <div className="live-step-controls">
    <button type="button" className="button button--ghost live-step-toggle" aria-label={toggleLabel} title={toggleLabel}
      onClick={() => setHeld(held ? undefined : focus)}>
      {held ? <Play size={14} aria-hidden="true" /> : <Pause size={14} aria-hidden="true" />}
      <span>{toggleLabel}</span>
    </button>
    {held && !deck.away && !selected?.delivery && nextButton}
  </div>;
  // 手动停留时，返回目标仍是待展示或待处理的行动。返回一次不恢复自动跟随。
  const navigation = held && follow ? {
    ...deck,
    away: selected !== follow,
    returnToCurrent() { setHeld(follow); deck.returnToCurrent(); },
  } : deck;
  return <ActionDeckView {...props} deck={navigation} current={follow}
    footerControls={selected?.delivery ? nextButton : undefined}
    toolbarControls={toolbar} />;
}
