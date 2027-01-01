import { useCopy } from '../../../shared/i18n';
import { createContext, useContext, useEffect, useState } from 'react';
import { ChevronRight } from 'lucide-react';
import { ActionDeckView, type ActionDeckProps } from '../../game/actions/ActionDeck';
import { HostWakeReminder } from '../../game/actions/ActionCardShell';
import { useActionDeck } from '../../game/actions/useActionDeck';
import type { NightAction } from '../../game/model';
import { useLive } from './context';
import { LiveUndo } from './LiveUndo';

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
export function LiveActionDeck<T extends { id: string; action?: NightAction }>(props: ActionDeckProps<T> & { historyBlocked?: boolean }) {
  const { t } = useCopy();
  const { groups, current } = props;
  const live = useLive()!;
  const steps = groups.flatMap(group => group.disabled ? [] : group.cards.map(({ id, action }) => ({
    groupId: group.id, cardId: id, label: group.label,
    delivery: deliveryKey(action), waiting: action?.status === 'waiting',
  })));
  const restored = live.rewindVersion !== undefined && live.rewindVersion === live.state.liveSave?.version;
  // 只继承仍在本阶段、确实翻过的回执。撤销后重发可能复用旧 ID，不能沿用已展示状态。
  const [shown, setShown] = useState(() => new Set(steps.flatMap(({ delivery }) =>
    restored && delivery && live.shownDeliveries.current.has(delivery) ? [delivery] : [])));
  useEffect(() => { live.shownDeliveries.current = shown; }, [live.shownDeliveries, shown]);
  const pending = steps.filter(step => step.delivery && !shown.has(step.delivery));
  const active = steps.find(step => step.cardId === current?.cardId);
  const follow = restored && active ? active : pending[0] ?? active;
  const deck = useActionDeck(groups, follow);
  const card = deck.card?.action;
  const target = card?.actionId && card.status === 'done' && live.state.liveUndo?.findLast(item =>
    item.actionId === card.actionId && (item.stepIndex === card.stepIndex || card.cardStage === 'delivered'
      || (item.stepIndex !== undefined && card.mergedStepIndices?.includes(item.stepIndex))));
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
    aria-label={t('下一步')} title={nextLabel ? `下一步 · ${nextLabel}` : t('下一步')}>
    {t('下一步')}<ChevronRight size={15} aria-hidden="true" />{nextLabel && <span>{nextLabel}</span>}
  </button>;
  return <LiveShownDeliveries.Provider value={shown}>
    <ActionDeckView {...props} deck={deck} current={follow} pagingUnit="card"
      historyControl={target ? <LiveUndo target={target} blocked={props.historyBlocked} /> : undefined}
      render={(item, controls) => {
        const action = item.action;
        const cue = action && item.id === follow?.cardId
          ? live.state.wakeCues?.find(c => c.actionId === action.actionId) : undefined;
        const observers = cue?.observers.map(seat => seat + '号').join('、');
        const waking = cue?.waking.filter(seat => !cue.observers.includes(seat)).map(seat => seat + '号').join('、');
        const continuing = action?.content?.type === 'grimoireReceipt' && !action.decision
          || action?.cardStage === 'delivered' && steps.some(step => step.groupId === follow?.groupId && step.cardId !== item.id)
          || action?.decision?.type === 'bluffs' && action.decision.roleId === 'system-evil-information'
          || (action?.choiceIndex ?? 1) > 1;
        const reminder = cue && (continuing
          ? '请让' + observers + '幽魂保持睁眼，展示结束后一起闭眼。'
          : '先唤醒' + observers + '幽魂' + (waking ? '，再唤醒' + waking : '') + '。行动结束时一起闭眼。');
        return <HostWakeReminder.Provider value={reminder}>{props.render(item, controls)}</HostWakeReminder.Provider>;
      }}
      returnHint={pending.length ? '有信息待你展示' : props.returnHint}
      footerControls={selected?.delivery ? nextButton : undefined} />
  </LiveShownDeliveries.Provider>;
}
