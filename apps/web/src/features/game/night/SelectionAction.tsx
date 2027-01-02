import { getCopy, useCopy } from '../../../shared/i18n';
import { useLive } from '../../single-player/live-storytelling/context';
import type { RoomTime } from '../roomTime';
import { useState } from 'react';
import { journalRoleId } from '../journal/journalRendering';
import { roleById } from '../../../shared/roles/catalog';
import { Check } from 'lucide-react';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { selectionReady, type BeginSelection } from '../selection/types';
import { playerName } from '../text/playerName';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { AbilityRolePicker, hiddenAbilityPicker } from '../amnesiac/AbilityRolePicker';
import { visibleSeatRole } from '../seats/visibleSeatRole';
import { useActionDraft, useActionSubmission } from './useActionDraft';
import { ChoiceResultCard, DemonBluffsCard, EmptySelectionResult, InformationCard, OptionResult } from './NightInformation';
import { ActionFrame, DeliveryLabel } from './ActionFrame';
import { canPassSelection, playerSelectionCopy, roleActionPrompt } from '../actions/rolePresentation';
import { RoundOptions } from './RoundOptions';
import { DaySeats } from '../day/DaySeats';

export type SelectionActionProps = { action: NightAction; snapshot: RoomSnapshot; begin: BeginSelection; send: SendCommand; host: boolean; now: RoomTime };

type Assignment = { player?: string; role?: string };

/** Only offer edits which leave a legal completion for the other rows. All
 * restrictions (including which seats can be paired with a role) come from the decision. */
function canComplete(rows: Assignment[], pool: Map<string, string[]>, required: string[]) {
  const remaining = [...rows].sort((a, b) => Number(!!b.player) + Number(!!b.role) - Number(!!a.player) - Number(!!a.role));
  const players = new Set<string>(), roles = new Set<string>();
  function fill(index: number): boolean {
    if (required.filter(id => !players.has(id)).length > remaining.length - index) return false;
    const row = remaining[index];
    if (!row) return true;
    for (const [player, options] of pool) {
      if (players.has(player) || row.player && row.player !== player) continue;
      for (const role of options) {
        if (roles.has(role) || row.role && row.role !== role) continue;
        players.add(player);
        roles.add(role);
        if (fill(index + 1)) return true;
        players.delete(player);
        roles.delete(role);
      }
    }
    return false;
  }
  return fill(0);
}

export function RoleAssignmentAction({ action, snapshot, begin, send, now, decision }: SelectionActionProps & {
  decision: NonNullable<NightAction['decision']>;
}) {
  const { t } = useCopy();
  const live = useLive();
  const fixed = decision.fixedRoles?.map(journalRoleId);
  const [rows, setRows] = useState<Assignment[]>(() => fixed?.map(role => ({ role })) ?? Array.from({ length: decision.max }, () => ({})));
  const { blocked, submitted, submit } = useActionSubmission(action, snapshot);
  const seatId = (number: number) => snapshot.seats.find(seat => seat.number === number)?.id ?? String(number);
  const required = (decision.requiredSeats ?? []).map(seatId);
  const pool = new Map((decision.roleAssignments ?? []).map(row => [seatId(row.seat), row.roles.map(journalRoleId)]));
  const ids = rows.flatMap(row => row.player ?? []);
  const roleIds = rows.flatMap(row => row.role ?? []);
  const ready = fixed ? ids.length === fixed.length && new Set(ids).size === ids.length && ids.every(id => action.eligiblePlayers.includes(id))
    : ids.length === decision.max && roleIds.length === decision.max && canComplete(rows, pool, required);
  const pick: BeginSelection = request => begin({ ...request, finishOnPick: true });
  function change(index: number, field: keyof Assignment, value?: string) {
    setRows(current => {
      const next = current.map((row, i) => i === index ? { ...row, [field]: value } : row);
      if (fixed && value) {
        const other = next.findIndex((row, i) => i !== index && row.player === value);
        if (other !== -1) next[other] = { ...next[other], player: current[index]?.player };
        const empty = next.findIndex(row => !row.player);
        const remaining = action.eligiblePlayers.filter(id => !next.some(row => row.player === id));
        if (empty !== -1 && remaining.length === 1) next[empty] = { ...next[empty], player: remaining[0] };
      }
      return next;
    });
  }
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submitted} description={fixed ? "请为每个角色指定一名玩家，最后一人自动补齐。" : decision.prompt}
    footer={<button className="button button--primary button--wide" data-selection-submit disabled={blocked || !ready}
      onClick={() => submit(() => send({ type: 'submitAction', actionId: action.id, ...(fixed ? { ids: ids.slice(0, decision.max) } : { ids, roleIds }) }))}><Check size={16} />{fixed ? t('确认行动') : live && decision.kind === 'choose' ? '记录选择' : t('确认选择')}</button>}>
    {submitted ? <ChoiceResultCard playerIds={ids} playerLabels={roleIds.map(id => roleById(id)?.name ?? id)} roleIds={[]} seats={snapshot.seats} />
      : <div className={rows.length > 1 ? 'choice-rows' : undefined}>{rows.map((row, index) => {
        const options = (field: keyof Assignment, choices: string[]) => choices.filter(value =>
          canComplete(rows.map((item, i) => i === index ? { ...item, [field]: value } : item), pool, required));
        return <div key={index} className="information-plan__slot-row">
          <PlayerSelection snapshot={snapshot} begin={pick} eligible={fixed ? action.eligiblePlayers : options('player', action.eligiblePlayers)} selected={row.player ? [row.player] : []}
            label={`第 ${index + 1} 组玩家`} decisionId={action.id} disabled={blocked} onChange={([id]) => change(index, 'player', id)} />
          <RoleSelection snapshot={snapshot} begin={pick} eligible={fixed ? [row.role!] : options('role', action.eligibleRoles)} selected={row.role ? [row.role] : []}
            label={`第 ${index + 1} 组角色`} decisionId={action.id} disabled={blocked || !!fixed} onChange={([id]) => change(index, 'role', id)} />
        </div>;
      })}</div>}
  </ActionFrame>;
}

type GroupProps = SelectionActionProps & { decision: NonNullable<NightAction['decision']> };

export function RoleSetAction({ action, snapshot, begin, send, now, decision }: GroupProps) {
  const { t } = useCopy();
  const live = useLive();
  const [picks, setPicks] = useState<string[]>([]);
  const { blocked, submitted, submit } = useActionSubmission(action, snapshot);
  const sets = decision.roleSets!.map(set => ({ ...set, roles: set.roles.map(journalRoleId) }));
  const group = sets.find(set => set.roles.includes(picks[0]!));
  const roleIds = picks.filter(Boolean);
  const pass = decision.allowNone && !roleIds.length;
  const ready = pass || group && group.count === roleIds.length && new Set(roleIds).size === roleIds.length
    && roleIds.every(id => group.roles.includes(id));
  function edit(index: number, value?: string) {
    setPicks(previous => {
      if (!index && !value) return [];
      const next = [...previous];
      next[index] = value ?? '';
      return next.slice(0, sets.find(set => set.roles.includes(next[0]!))?.count ?? 1);
    });
  }
  return <ActionFrame action={action} snapshot={snapshot} now={now} description={decision.prompt} submitted={submitted}
    footer={<button className="button button--primary button--wide" data-selection-submit disabled={blocked || !ready}
      onClick={() => submit(() => send({ type: 'submitAction', actionId: action.id, roleIds }))}>
      <Check size={16} />{pass ? '本次不使用能力' : live && decision.kind === 'choose' ? '记录选择' : t('确认选择')}</button>}>
    {submitted ? pass ? <EmptySelectionResult text={t('本次不使用能力。')} /> : <ChoiceResultCard playerIds={[]} roleIds={roleIds} seats={snapshot.seats} />
      : <div className="information-plan__slot-row">
        {Array.from({ length: group?.count ?? 1 }, (_, i) =>
          <RoleSelection key={i} label={i ? `第 ${i+1} 个角色` : t('选择角色')} decisionId={action.id} snapshot={snapshot}
            begin={request => begin({ ...request, finishOnPick: true })} disabled={blocked}
            eligible={(i ? group!.roles : action.eligibleRoles).filter(id => picks.every((pick, j) => j === i || pick !== id))}
            selected={picks[i] ? [picks[i]!] : []} onChange={([id]) => edit(i, id)} />)}
      </div>}
  </ActionFrame>;
}

export function BluffBatchAction({ action, snapshot, begin, send, now, decision }: GroupProps) {
  const { t } = useCopy();
  const recipients = decision.bluffRecipients!;
  const [groups, setGroups] = useState<string[][]>(() => recipients.map(() => []));
  const { blocked, submitted, submit } = useActionSubmission(action, snapshot);
  const ready = groups.every(group => group.length === decision.max && new Set(group).size === group.length
    && group.every(role => action.eligibleRoles.includes(role)));
  const edit = (index: number, ids: string[]) => setGroups(previous => previous.map((row, i) => i === index ? [...ids] : row));
  return <ActionFrame action={action} snapshot={snapshot} now={now} description={decision.prompt} submitted={submitted}
    footer={<button className="button button--primary button--wide" data-selection-submit disabled={blocked || !ready}
      onClick={() => submit(() => send({ type: 'submitAction', actionId: action.id, roleIds: groups.flat() }))}>
      <Check size={16} /><DeliveryLabel /></button>}>
    <div className="choice-rows">{recipients.map((number, index) => {
      const seat = snapshot.seats.find(s => s.number === number);
      const role = seat && visibleSeatRole(snapshot, seat);
      const previous = groups[index - 1];
      return <div key={number} className="information-plan__slot-row bluff-row">
        <div className="bluff-recipient">
          <span>{playerName(number, seat?.name)}{role && `（${role.name}）`}</span>
          {!blocked && previous?.length === decision.max && <button type="button" className="button button--small"
            onClick={() => edit(index, previous)}>{t('沿用上一组')}</button>}
        </div>
        {submitted ? <DemonBluffsCard roleIds={groups[index]!} /> :
          <RoleSelection snapshot={snapshot} begin={begin} eligible={action.eligibleRoles} count={decision.max}
            selected={groups[index]!} label={`为${number}号选择伪装角色`} decisionId={action.id}
            disabled={blocked} onChange={ids => edit(index, ids)} />}
      </div>;
    })}</div>
  </ActionFrame>;
}

/** One draft, permission and submission flow for single/multiple player and role choices. */
export function SelectionAction({ action, snapshot, begin, send, now, playerCount }: SelectionActionProps & { playerCount?: number }) {
  const { t } = useCopy();
  const live = useLive();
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
    : live ? `必须选中${requiredNames}。请依次选择 ${max} 名玩家，顺序由玩家决定。`
    : `必须选中${requiredNames}。请依次选择 ${max} 名玩家，顺序由你决定。`);
  const copy = decision?.kind === 'choose' && !requiredPrompt ? playerSelectionCopy(action, snapshot, !!live) : undefined;
  const ownerId = snapshot.seats.find(seat => seat.number === decision?.ownerSeat)?.id ?? action.actorId;
  const eligible = copy?.toggle && players
    ? action.eligiblePlayers.filter(id => !decision?.ownerSeat || role === 'vizier' || id === ownerId || id === String(decision.ownerSeat))
    : players ? action.eligiblePlayers : action.eligibleRoles;
  const abilityToggle = ['tinker', 'pacifist'].includes(role) && decision?.kind === 'storyteller' && players && min === 0 && max === 1 && eligible.length === 1;
  const subject = abilityToggle ? snapshot.seats.find(seat => seat.id === eligible[0] || String(seat.number) === eligible[0]) : undefined;
  const roleFollowUp = action.grantedByOther && decision?.type === 'chooseRole' && (action.choiceIndex ?? decision.choiceIndex ?? 1) > 1;
  const prompt = roleFollowUp || decision?.atLeastOneOf ? decision.prompt : subject
    ? role === 'pacifist' ? `要保护${playerName(subject.number, subject.name)}，让这名玩家被处决后仍然存活吗？`
      : `今晚要让修补匠${playerName(subject.number, subject.name)}死亡吗？`
    : requiredPrompt ?? copy?.prompt ?? roleActionPrompt(action, snapshot.viewer === 'storyteller' ? 'storyteller' : 'player', snapshot, !!live);
  const toggle = copy?.toggle ?? (abilityToggle ? role === 'pacifist'
    ? { off: '不保护', on: '使其免死' } : { off: '不发动', on: '让其死亡' } : undefined);
  const draft = useActionDraft(action, snapshot, eligible, players ? action.targets : action.roleTargets, max);
  const paired = decision?.type === 'choosePlayer' && decision.roles.length > 0;
  const hiddenAbility = hiddenAbilityPicker(snapshot, action);
  const roleDraft = useActionDraft(action, snapshot, action.eligibleRoles, action.roleTargets, 1);
  const Picker = players ? PlayerSelection : RoleSelection;
  const label = getCopy().english ? getCopy().choose(players, min, max, 0, decision?.allowedCounts)! : players && max > 1 && min !== max && !decision?.allowedCounts ? `可选 ${min}–${max} ${players ? '名玩家' : '个角色'}` : playerCount === 1 ? t('选择一名玩家') : `选择 ${max} ${players ? '名玩家' : '个角色'}`;
  const emptyText = abilityToggle ? '本次不发动能力。'
    : copy ? copy.emptyChoiceText ?? '本次不选择目标。'
    : ({ mayor: '本次不替死。', shabaloth: '本次不复活玩家。', pithag: '本次不额外杀死玩家。' } as Record<string, string>)[role] ?? '本次不选择目标。';
  const includesRequiredGroup = !decision?.atLeastOneOf || decision.atLeastOneOf.some(number =>
    draft.picks.includes(snapshot.seats.find(seat => seat.number === number)?.id ?? String(number)));
  const valid = includesRequiredGroup && (!paired || roleDraft.picks.length === 1) && (!toggle || draft.hasChoice) && selectionReady({ min, count: max, eligible, requiredIds,
    allowedCounts: decision?.allowedCounts, selected: draft.picks });
  const sendingInfo = decision?.type === 'bluffs' || decision?.kind === 'storyteller' && decision.type === 'choosePlayer' && role === 'nightwatchman';
  const passLabel = !toggle && canPassSelection(decision) && !draft.picks.length ? copy?.passLabel : undefined;
  const audience = players && context === '歌伶选择观众' && min === 0 && !paired;
  const submitLabel = audience ? draft.picks.length ? (getCopy().english ? 'Confirm audience (' + draft.picks.length + ')' : getCopy().label(`确认观众（${draft.picks.length}人）`)) : getCopy().label('本次不选观众')
    : sendingInfo ? <DeliveryLabel /> : decision?.kind === 'storyteller' ? t('确认行动') : passLabel ? getCopy().label(passLabel) : live ? getCopy().label('记录选择') : t('确认选择');
  const footer = <button className="button button--primary button--wide" data-selection-submit disabled={draft.blocked || !valid}
    onClick={() => draft.submit(() => send({ type: 'submitAction', actionId: action.id,
      ...(paired ? { ids: draft.picks, roleIds: roleDraft.picks }
        : players ? { ids: draft.picks, ...(playerCount !== undefined ? { roleIds: [] } : {}) } : { roleIds: draft.picks }),
    }))}><Check size={16} />{submitLabel}</button>;
  if (audience) return <ActionFrame action={action} snapshot={snapshot} now={now} className="day-audience"
    submitted={!!draft.submittedPicks} description={draft.submittedPicks ? null : '从报名者中任选观众。名单将向全场公布。'} footer={footer}>
    {draft.submittedPicks ? draft.submittedPicks.length
      ? <ChoiceResultCard playerIds={draft.submittedPicks} roleIds={[]} seats={snapshot.seats} label={t('演出观众')} />
      : <EmptySelectionResult text={getCopy().label('本次未选观众。')} />
      : <DaySeats seats={snapshot.seats.filter(seat => eligible.includes(seat.id))} label={t('选择观众')}
          selected={draft.picks} disabled={draft.blocked} onPick={id => draft.choose(draft.picks.includes(id)
            ? draft.picks.filter(pick => pick !== id) : [...draft.picks, id])} />}
  </ActionFrame>;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={!!draft.submittedPicks} description={draft.submittedPicks?.length === 0 && !toggle && !copy?.emptyOptionLabel ? null : paired ? decision.prompt : prompt}
    title={decision?.type === 'bluffs' ? getCopy().label('选择伪装角色') : undefined} footer={footer}>
    {!players && action.targets.length > 0 && !roleFollowUp && (action.choiceTotal ?? decision?.choiceTotal) !== 1
      && <ChoiceResultCard playerIds={action.targets} playerLabels={action.assignmentRoles?.map(id => roleById(id)?.name ?? id)} roleIds={[]} seats={snapshot.seats} label={t('已选玩家')} />}
    {draft.submittedPicks && toggle ? <InformationCard label={t('已选答案')}><OptionResult text={draft.submittedPicks.length ? t('是') : t('否')} /></InformationCard> : draft.submittedPicks ? <>
      {decision?.type === 'bluffs' ? <DemonBluffsCard roleIds={draft.submittedPicks} />
        : <ChoiceResultCard playerIds={players ? draft.submittedPicks : []} roleIds={paired ? roleDraft.picks : players ? [] : draft.submittedPicks} seats={snapshot.seats} />}
      {!draft.submittedPicks.length && <EmptySelectionResult text={getCopy().label(emptyText)} optionLabel={copy?.emptyOptionLabel && getCopy().label(copy.emptyOptionLabel)} />}
    </> : <>
      {hiddenAbility ? <AbilityRolePicker key={decision?.id} {...hiddenAbility}
        selected={draft.picks[0]} disabled={draft.blocked} onChange={({ id }) => draft.choose([id])} />
      : paired ? <div className="information-plan__slot-row">
        <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={draft.picks} count={1} requiredIds={requiredIds}
          label={t('选择玩家')} decisionId={action.id} disabled={draft.blocked} onChange={draft.choose} onCancel={draft.restore} />
        <RoleSelection snapshot={snapshot} begin={begin} eligible={action.eligibleRoles} selected={roleDraft.picks}
          label={t('选择角色')} decisionId={action.id} disabled={draft.blocked} onChange={roleDraft.choose} onCancel={roleDraft.restore} />
      </div> : toggle ? <RoundOptions label={getCopy().label(copy ? '今晚的选择' : role === 'pacifist' ? '是否保护' : '是否让修补匠死亡')}
        options={[{ id: 'off', label: t('否') }, { id: 'on', label: t('是'), disabled: !eligible.length }]}
        selected={draft.hasChoice ? draft.picks.length ? 'on' : 'off' : undefined} disabled={draft.blocked}
        onChange={value => draft.choose(value === 'on' ? [eligible[0]!] : [])} /> : <Picker snapshot={snapshot} begin={begin} eligible={eligible} selected={draft.picks}
        count={max} min={min} allowedCounts={decision?.allowedCounts} requiredIds={requiredIds} label={label}
        title={prompt ?? decision?.prompt ?? action.trigger ?? label} decisionId={action.id} disabled={draft.blocked}
        onChange={draft.choose} onCancel={draft.restore} />}
      {!toggle && draft.hasChoice && !draft.picks.length && <p role="status">{emptyText}</p>}
    </>}
  </ActionFrame>;
}
