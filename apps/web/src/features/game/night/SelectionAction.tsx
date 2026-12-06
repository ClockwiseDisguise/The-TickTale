import { Check } from 'lucide-react';
import { allowsPlayerCount } from '@ticktale/core';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import type { BeginSelection } from '../selection/types';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { useActionDraft } from './useActionDraft';
import { ChoiceResultCard, DemonBluffsCard } from './NightInformation';
import { ActionFrame } from './ActionFrame';
import { presentationForRole, roleActionPrompt } from '../actions/rolePresentation';
import { RoundOptions } from './RoundOptions';
import { CharacterToken } from '../selection/SelectionTokens';

export type SelectionActionProps = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: number };

/** One draft, permission and submission flow for single/multiple player and role choices. */
export function SelectionAction({ action, snapshot, begin, send, now, playerCount }: SelectionActionProps & { playerCount?: number }) {
  const decision = action.decision;
  const players = playerCount !== undefined || decision?.type === 'choosePlayer';
  const max = playerCount ?? decision?.max ?? 1;
  const min = playerCount ?? decision?.min ?? max;
  const eligible = players ? action.eligiblePlayers : action.eligibleRoles;
  const role = action.roleId.replaceAll('-', '').toLowerCase();
  const abilityToggle = ['tinker', 'pacifist'].includes(role) && decision?.kind === 'storyteller' && players && min === 0 && max === 1 && eligible.length === 1;
  const draft = useActionDraft(action, snapshot, eligible, players ? action.targets : action.roleTargets, max);
  const Picker = players ? PlayerSelection : RoleSelection;
  const label = playerCount === 1 ? '选择一名玩家' : `选择 ${max} ${players ? '名玩家' : '个角色'}`;
  const emptyText = action.grantedByOther ? '本次不使用。' : abilityToggle ? '本次不发动能力。'
    : decision?.kind !== 'storyteller' ? presentationForRole(action.roleId)?.emptyChoiceText ?? '本次不选择目标。'
    : ({ mayor: '本次不替死。', shabaloth: '本次不复活玩家。', pithag: '本次不额外杀死玩家。' } as Record<string, string>)[role] ?? '本次不选择目标。';
  const valid = (!abilityToggle || draft.hasChoice) && allowsPlayerCount({ min, max, allowedCounts: decision?.allowedCounts }, draft.picks.length);
  const waiting = decision?.kind === 'storyteller' ? undefined : playerCount === 2 ? `等待${snapshot.seats.find(seat => seat.id === action.actorId)?.name ?? '玩家'}选择两名玩家…` : undefined;
  const submitLabel = decision?.type === 'bluffs' || decision?.kind === 'storyteller' && decision.type === 'choosePlayer' && role === 'nightwatchman' ? '确认发送' : decision?.kind === 'storyteller' ? '确认行动'
    : min === 0 && draft.picks.length === 0 ? action.grantedByOther ? '本次不使用' : presentationForRole(action.roleId)?.passLabel ?? '确认选择' : '确认选择';
  const footer = <button className="button button--primary button--wide" data-selection-submit disabled={draft.blocked || !valid}
    onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id,
      ...(players ? { ids: draft.picks, ...(playerCount !== undefined ? { roleIds: [] } : {}) } : { roleIds: draft.picks }),
    }))}><Check size={16} />{submitLabel}</button>;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={!!draft.submittedPicks} waiting={waiting} footer={footer}>
    {!players && action.targets.length > 0 && <ChoiceResultCard playerIds={action.targets} roleIds={[]} seats={snapshot.seats} label="已选玩家" />}
    {draft.submittedPicks ? <>
      {decision?.type === 'bluffs' ? <DemonBluffsCard roleIds={draft.submittedPicks} />
        : <ChoiceResultCard playerIds={players ? draft.submittedPicks : []} roleIds={players ? [] : draft.submittedPicks} seats={snapshot.seats} />}
      {!draft.submittedPicks.length && <p>{emptyText}</p>}
    </> : <>
      {abilityToggle ? <RoundOptions label={role === 'pacifist' ? '本次处决裁量' : '本次修补匠能力'} options={role === 'pacifist'
        ? [{ id: 'off', label: '正常结算' }, { id: 'on', label: '使其免死' }] : [{ id: 'off', label: '不发动' }, { id: 'on', label: '发动能力' }]}
        selected={draft.hasChoice ? draft.picks.length ? 'on' : 'off' : undefined} disabled={draft.blocked}
        onChange={value => draft.choose(value === 'on' ? [eligible[0]!] : [])} /> : <Picker snapshot={snapshot} begin={begin} eligible={eligible} selected={draft.picks}
        count={max} min={min} allowedCounts={decision?.allowedCounts} label={label}
        title={roleActionPrompt(action, snapshot.viewer === 'storyteller' ? 'storyteller' : 'player', snapshot) ?? decision?.prompt ?? action.trigger ?? label} decisionId={action.id} disabled={draft.blocked}
        onChange={draft.choose} onCancel={draft.restore} />}
      {role === 'farmer' && decision?.kind === 'storyteller' && decision.type === 'choosePlayer' && <div className="information-card__item"><CharacterToken roleId="Farmer" /><span className="information-card__label">继任角色：农夫</span></div>}
      {draft.hasChoice && !draft.picks.length && <p role="status">{emptyText}</p>}
      {!valid && decision?.allowedCounts && <p role="status">可选择 {decision.allowedCounts.join(' 或 ')} 名玩家。</p>}
    </>}
  </ActionFrame>;
}
