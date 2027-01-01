import { useCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import { remoteWriteBlocked, type NightAction, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import type { BeginSelection } from '../selection/types';
import { ActionFrame } from './ActionFrame';
import { RoundOptions } from './RoundOptions';
import { PlayerSelection } from '../selection/SelectionChoices';
import { useActionSubmission } from './useActionDraft';
import { playerName } from '../text/playerName';

type Props = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: RoomTime };

function formatDraftValue(
  value: unknown,
  options: readonly { id: string; label: string }[] | undefined,
  snapshot: RoomSnapshot,
): string {
  if (typeof value === 'string') {
    return options?.find(opt => opt.id === value)?.label ?? value;
  }
  if (typeof value === 'number') {
    const seat = snapshot.seats.find(item => item.number === value || item.id === String(value));
    return seat ? playerName(seat.number, seat.name) : `${value}号`;
  }
  return '已选择';
}

export function GroupChoiceAction({ action, snapshot, begin, send, host, now }: Props) {
  const { t } = useCopy();
  const live = useLive();
  const decision = action.decision!;
  const group = decision.group;
  const isOption = decision.type === 'chooseOption' && !!decision.options?.length;
  const mutable = !!(group?.mutableUntilDeadline || group?.shareDrafts);
  const submission = useActionSubmission(action, snapshot);
  const initialDraft = isOption
    ? (typeof group?.ownDraft === 'string' ? group.ownDraft : '')
    : (typeof group?.ownDraft === 'number'
      ? (snapshot.seats.find(seat => seat.number === group.ownDraft)?.id ?? String(group.ownDraft))
      : '');
  const [optionPick, setOptionPick] = useState(initialDraft);
  const [playerPick, setPlayerPick] = useState(initialDraft);

  useEffect(() => {
    if (isOption && typeof group?.ownDraft === 'string' && !optionPick) setOptionPick(group.ownDraft);
    if (!isOption && typeof group?.ownDraft === 'number' && !playerPick) {
      setPlayerPick(snapshot.seats.find(seat => seat.number === group.ownDraft)?.id ?? String(group.ownDraft));
    }
  }, [group?.ownDraft, isOption, optionPick, playerPick, snapshot.seats]);

  const blocked = mutable ? remoteWriteBlocked(snapshot) || action.canAnswer === false || !decision.canAnswer : submission.blocked;
  const hasDraft = group?.ownDraft !== undefined;
  const ready = isOption ? decision.options?.some(option => option.id === optionPick) : !!playerPick && action.eligiblePlayers.includes(playerPick);
  const canSubmit = !blocked && ready;

  function submitChoice() {
    if (!canSubmit) return;
    const dispatch = () => isOption
      ? send({ type: 'answer', actionId: action.id, answer: optionPick })
      : send({ type: 'submitAction', actionId: action.id, ids: [playerPick] });
    if (mutable) dispatch();
    else submission.submit(dispatch);
  }

  const drafts = !host && group?.visibility === 'sealed' && !group.shareDrafts ? [] : group?.drafts ?? [];
  const framedAction = group?.deadlineAt && action.deadline === undefined
    ? { ...action, deadline: group.deadlineAt }
    : action;

  const freezeButton = host && group?.id ? (
    <button type="button" className="button button--secondary button--wide"
      disabled={remoteWriteBlocked(snapshot)}
      onClick={() => send({ type: 'groupChoiceClock', id: group.id, yes: true })}>
      {group.mode === 'sequential' ? '结束本次询问' : live ? '结束记录并结算' : '立即截止并结算'}
    </button>
  ) : undefined;

  const submitButton = !host || decision.canAnswer ? (
    <button type="button" className="button button--primary button--wide"
      data-selection-submit disabled={!canSubmit} onClick={submitChoice}>
      <Check size={16} />{mutable && hasDraft ? '更新选择' : t('确认选择')}
    </button>
  ) : undefined;

  const footer = host && freezeButton && submitButton
    ? <div className="action-shell__footer-actions">{submitButton}{freezeButton}</div>
    : freezeButton ?? submitButton;

  return <ActionFrame action={framedAction} snapshot={snapshot} now={now} className={isOption && group?.visibility === 'public' ? 'public-response' : ''}
    description={decision.prompt} submitted={!mutable && submission.submitted} allowHostInspect={host && !!group} footer={footer}>
    <div className="game-stack group-choice">
      {(!host || decision.canAnswer) && (isOption ? (
        <RoundOptions label={decision.prompt || '请选择'} options={decision.options!}
          selected={optionPick} disabled={blocked} onChange={setOptionPick} />
      ) : (
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={action.eligiblePlayers}
          selected={playerPick ? [playerPick] : []} count={1} min={1}
          label={t('选择一名玩家')} title={decision.prompt || t('选择一名玩家')} decisionId={action.id}
          disabled={blocked} onChange={([id]) => setPlayerPick(id ?? '')} />
      ))}
      {host && !decision.canAnswer && !drafts.length && (
        <p className="muted group-choice__hint" role="status">
          {live ? '请按顺序记录参与玩家的选择…' : '等待参与玩家提交选择…'}
        </p>
      )}
      {mutable && !host && (
        <p className="muted group-choice__hint" role="status">
          {group?.shareDrafts ? '队友意向实时可见，意见一致后自动提交。' : '截止前可随时修改你的选择。'}
        </p>
      )}
      {drafts.length > 0 && (
        <div className="group-choice__drafts" aria-label={t('当前群体选择状态')}>
          {drafts.map(item => {
            const seat = snapshot.seats.find(s => s.number === item.seat);
            const label = seat ? playerName(seat.number, seat.name) : `${item.seat}号`;
            return <span key={item.seat} className="group-choice__draft-pill">
              <span>{label}</span>
              <strong>{formatDraftValue(item.value, decision.options, snapshot)}</strong>
            </span>;
          })}
        </div>
      )}
    </div>
  </ActionFrame>;
}
