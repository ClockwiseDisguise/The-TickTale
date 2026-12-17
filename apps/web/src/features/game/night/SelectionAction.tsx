import type { RoomTime } from '../roomTime';
import { roleById } from '../../../shared/roles/catalog';
import { Check } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { selectionReady, type BeginSelection } from '../selection/types';
import { playerName } from '../text/playerName';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { useActionDraft } from './useActionDraft';
import { ChoiceResultCard, DemonBluffsCard, EmptySelectionResult, InformationCard, OptionResult } from './NightInformation';
import { ActionFrame, DeliveryLabel } from './ActionFrame';
import { canPassSelection, playerSelectionCopy, roleActionPrompt } from '../actions/rolePresentation';
import { RoundOptions } from './RoundOptions';

export type SelectionActionProps = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: RoomTime };

/** One draft, permission and submission flow for single/multiple player and role choices. */
export function SelectionAction({ action, snapshot, begin, send, now, playerCount }: SelectionActionProps & { playerCount?: number }) {
  const decision = action.decision;
  const players = playerCount !== undefined || decision?.type === 'choosePlayer';
  const max = playerCount ?? decision?.max ?? 1;
  const min = playerCount ?? (decision?.type === 'chooseRole' && !decision.allowNone ? Math.max(1, decision.min) : decision?.min ?? max);
  const role = action.roleId.replaceAll('-', '').toLowerCase();
  const required = decision?.requiredSeats;
  const requiredIds = required?.map(number => action.eligiblePlayers.includes(String(number)) ? String(number)
    : snapshot.seats.find(seat => seat.number === number)?.id ?? String(number));
  const requiredNames = required?.map(number => `${number}号`).join('、');
  const context = action.choiceContext ?? decision?.choiceContext;
  const requiredPrompt = requiredNames && (context && !action.grantedByOther ? `必须选中${requiredNames}。${decision?.prompt}`
    : max === 1 ? `这次必须选择${requiredNames}。`
    : `必须选中${requiredNames}。请依次选择 ${max} 名玩家，顺序由你决定。`);
  const copy = decision?.kind === 'choose' && !requiredPrompt ? playerSelectionCopy(action, snapshot) : undefined;
  const ownerId = snapshot.seats.find(seat => seat.number === decision?.ownerSeat)?.id ?? action.actorId;
  const eligible = copy?.toggle && players
    ? action.eligiblePlayers.filter(id => !decision?.ownerSeat || role === 'vizier' || id === ownerId || id === String(decision.ownerSeat))
    : players ? action.eligiblePlayers : action.eligibleRoles;
  const abilityToggle = ['tinker', 'pacifist'].includes(role) && decision?.kind === 'storyteller' && players && min === 0 && max === 1 && eligible.length === 1;
  const subject = abilityToggle ? snapshot.seats.find(seat => seat.id === eligible[0] || String(seat.number) === eligible[0]) : undefined;
  const roleFollowUp = action.grantedByOther && decision?.type === 'chooseRole' && (action.choiceIndex ?? decision.choiceIndex ?? 1) > 1;
  const prompt = roleFollowUp ? decision.prompt : subject
    ? role === 'pacifist' ? `要保护${playerName(subject.number, subject.name)}，让这名玩家被处决后仍然存活吗？`
      : `今晚要让修补匠${playerName(subject.number, subject.name)}死亡吗？`
    : requiredPrompt ?? copy?.prompt ?? roleActionPrompt(action, snapshot.viewer === 'storyteller' ? 'storyteller' : 'player', snapshot);
  const toggle = copy?.toggle ?? (abilityToggle ? role === 'pacifist'
    ? { off: '不保护', on: '使其免死' } : { off: '不发动', on: '让其死亡' } : undefined);
  const draft = useActionDraft(action, snapshot, eligible, players ? action.targets : action.roleTargets, max);
  const paired = decision?.type === 'choosePlayer' && decision.roles.length > 0;
  const roleDraft = useActionDraft(action, snapshot, action.eligibleRoles, action.roleTargets, 1);
  const Picker = players ? PlayerSelection : RoleSelection;
  const label = players && max > 1 && min !== max && !decision?.allowedCounts ? `可选 ${min}–${max} ${players ? '名玩家' : '个角色'}` : playerCount === 1 ? '选择一名玩家' : `选择 ${max} ${players ? '名玩家' : '个角色'}`;
  const emptyText = abilityToggle ? '本次不发动能力。'
    : copy ? copy.emptyChoiceText ?? '本次不选择目标。'
    : ({ mayor: '本次不替死。', shabaloth: '本次不复活玩家。', pithag: '本次不额外杀死玩家。' } as Record<string, string>)[role] ?? '本次不选择目标。';
  const valid = (!paired || roleDraft.picks.length === 1) && (!toggle || draft.hasChoice) && selectionReady({ min, count: max, eligible, requiredIds,
    allowedCounts: decision?.allowedCounts, selected: draft.picks });
  const sendingInfo = decision?.type === 'bluffs' || decision?.kind === 'storyteller' && decision.type === 'choosePlayer' && role === 'nightwatchman';
  const passLabel = !toggle && canPassSelection(decision) && !draft.picks.length ? copy?.passLabel : undefined;
  const submitLabel = sendingInfo ? <DeliveryLabel /> : decision?.kind === 'storyteller' ? '确认行动' : passLabel ?? '确认选择';
  const footer = <button className="button button--primary button--wide" data-selection-submit disabled={draft.blocked || !valid}
    onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id,
      ...(paired ? { ids: draft.picks, roleIds: roleDraft.picks }
        : players ? { ids: draft.picks, ...(playerCount !== undefined ? { roleIds: [] } : {}) } : { roleIds: draft.picks }),
    }))}><Check size={16} />{submitLabel}</button>;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={!!draft.submittedPicks} description={draft.submittedPicks?.length === 0 && !toggle && !copy?.emptyOptionLabel ? null : paired ? decision.prompt : prompt}
    title={decision?.type === 'bluffs' ? '选择伪装角色' : undefined} footer={footer}>
    {!players && action.targets.length > 0 && !roleFollowUp && (action.choiceTotal ?? decision?.choiceTotal) !== 1
      && <ChoiceResultCard playerIds={action.targets} playerLabels={action.assignmentRoles?.map(id => roleById(id)?.name ?? id)} roleIds={[]} seats={snapshot.seats} label="已选玩家" />}
    {draft.submittedPicks && toggle ? <InformationCard label="已选答案"><OptionResult text={draft.submittedPicks.length ? '是' : '否'} /></InformationCard> : draft.submittedPicks ? <>
      {decision?.type === 'bluffs' ? <DemonBluffsCard roleIds={draft.submittedPicks} />
        : <ChoiceResultCard playerIds={players ? draft.submittedPicks : []} roleIds={paired ? roleDraft.picks : players ? [] : draft.submittedPicks} seats={snapshot.seats} />}
      {!draft.submittedPicks.length && <EmptySelectionResult text={emptyText} optionLabel={copy?.emptyOptionLabel} />}
    </> : <>
      {paired ? <div className="information-plan__slot-row">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={draft.picks} count={1} requiredIds={requiredIds}
          label="选择玩家" decisionId={action.id} disabled={draft.blocked} onChange={draft.choose} onCancel={draft.restore} />
        <RoleSelection snapshot={snapshot} begin={begin} eligible={action.eligibleRoles} selected={roleDraft.picks}
          label="选择角色" decisionId={action.id} disabled={draft.blocked} onChange={roleDraft.choose} onCancel={roleDraft.restore} />
      </div> : toggle ? <RoundOptions label={copy ? '今晚的选择' : role === 'pacifist' ? '是否保护' : '是否让修补匠死亡'}
        options={[{ id: 'off', label: '否' }, { id: 'on', label: '是', disabled: !eligible.length }]}
        selected={draft.hasChoice ? draft.picks.length ? 'on' : 'off' : undefined} disabled={draft.blocked}
        onChange={value => draft.choose(value === 'on' ? [eligible[0]!] : [])} /> : <Picker snapshot={snapshot} begin={begin} eligible={eligible} selected={draft.picks}
        count={max} min={min} allowedCounts={decision?.allowedCounts} requiredIds={requiredIds} label={label}
        title={prompt ?? decision?.prompt ?? action.trigger ?? label} decisionId={action.id} disabled={draft.blocked}
        onChange={draft.choose} onCancel={draft.restore} />}
      {!toggle && draft.hasChoice && !draft.picks.length && <p role="status">{emptyText}</p>}
    </>}
  </ActionFrame>;
}
