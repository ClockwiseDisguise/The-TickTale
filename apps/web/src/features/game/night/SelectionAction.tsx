import { Check } from 'lucide-react';
import { allowsPlayerCount } from '@ticktale/core';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import type { BeginSelection } from '../selection/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { useActionDraft } from './useActionDraft';
import { ChoiceResultCard, DemonBluffsCard } from './NightInformation';
import { ActionFrame } from './ActionFrame';

export type SelectionActionProps = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number };

/** One draft, permission and submission flow for single/multiple player and role choices. */
export function SelectionAction({ action, snapshot, begin, send, now, playerCount }: SelectionActionProps & { playerCount?: number }) {
  const decision = action.decision;
  const players = playerCount !== undefined || decision?.type === 'choosePlayer';
  const max = playerCount ?? decision?.max ?? 1;
  const min = playerCount ?? decision?.min ?? max;
  const eligible = players ? action.eligiblePlayers : action.eligibleRoles;
  const draft = useActionDraft(action, snapshot, eligible, players ? action.targets : action.roleTargets, max);
  const Picker = players ? PlayerSelection : RoleSelection;
  const label = playerCount === 1 ? '选择一名玩家' : `选择 ${max} ${players ? '名玩家' : '个角色'}`;
  const emptyText = players ? '已选择不指定玩家。' : '已选择不指定角色。';
  const valid = allowsPlayerCount({ min, max, allowedCounts: decision?.allowedCounts }, draft.picks.length);
  const waiting = decision?.kind === 'storyteller' ? undefined : playerCount === 2 ? `等待${snapshot.seats.find(seat => seat.id === action.actorId)?.name ?? '玩家'}选择两名玩家…` : undefined;
  return <ActionFrame action={action} snapshot={snapshot} now={now} notice={draft.notice} submitted={!!draft.submittedPicks} waiting={waiting}>
    {draft.submittedPicks ? <>
      {decision?.type === 'bluffs' ? <DemonBluffsCard roleIds={draft.submittedPicks} />
        : <ChoiceResultCard playerIds={players ? draft.submittedPicks : []} roleIds={players ? [] : draft.submittedPicks} seats={snapshot.seats} />}
      {!draft.submittedPicks.length && <p>{emptyText}</p>}
    </> : <>
      <Picker snapshot={snapshot} begin={begin} eligible={eligible} selected={draft.picks}
        count={max} min={min} allowedCounts={decision?.allowedCounts} label={label}
        title={decision?.prompt ?? action.trigger ?? label} decisionId={action.id} disabled={draft.blocked}
        onChange={draft.choose} onCancel={draft.restore} />
      {draft.hasChoice && !draft.picks.length && <p role="status">{emptyText}</p>}
      {!valid && decision?.allowedCounts && <p role="status">可选择 {decision.allowedCounts.join(' 或 ')} 名玩家。</p>}
      <button className="button button--primary button--wide" data-selection-submit disabled={draft.blocked || !valid}
        onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id,
          ...(players ? { ids: draft.picks, ...(playerCount !== undefined ? { roleIds: [] } : {}) } : { roleIds: draft.picks }),
        }))}><Check size={16} />{playerCount === 1 ? '提交选择' : '确认选择'}</button>
    </>}
  </ActionFrame>;
}
