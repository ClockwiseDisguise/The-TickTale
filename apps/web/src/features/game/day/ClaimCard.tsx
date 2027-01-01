import { useCopy } from '../../../shared/i18n';
import { useEffect, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { roleById } from '../../../shared/roles/catalog';
import { remoteWriteBlocked, type DayClaimCommand, type RoomSnapshot } from '../model';
import { ChoiceResultCard } from '../night/NightInformation';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import { CharacterToken } from '../selection/SelectionTokens';
import type { BeginSelection } from '../selection/types';
import { RoleName } from '../text/GameText';
import { AlsaahirFields, JugglerFields, useGuesses } from './GuessFields';
import { DayForm, dayFormKey, useDayField, type DayRecording } from './DayForm';
import { DaySeats } from './DaySeats';
import { Invitation } from './DeclarationContent';
import { CLAIM_META, alchemistCommand, alchemistOptions, jugglerProgress, jugglerRemaining, ownAlchemistGuess,
  performanceInvitation, unavailableReason, type PublicClaimRoleId } from './declarations';

type Props = {
  snapshot: RoomSnapshot; role: PublicClaimRoleId; recording?: DayRecording;
  send(command: DayClaimCommand): boolean;
} & ({ entry: 'ability'; begin: BeginSelection } | { entry: 'script'; onClose(): void });

const fixedClaims = {
  Goblin: { key: 'goblin', text: '哥布林' },
  Cultleader: { key: 'cultleader', text: '请加入我的教派。' },
  Geling: { key: 'geling', text: performanceInvitation },
};

type Attempt = { id: string; payload: string; submitted: boolean; failures: number; error?: string };
type ClaimInput<T = Exclude<DayClaimCommand, { type: 'privateVisit' }>> = T extends unknown ? Omit<T, 'intentId'> : never;

/** Both the table dialog and an owned ability submit the same declaration.
 * Only the script entry offers bluff formulas. A modal cannot use the table behind it. */
export function ClaimCard(props: Props) {
  const { t } = useCopy();
  const { snapshot, role, recording, send } = props;
  const script = props.entry === 'script';
  const begin = props.entry === 'ability' ? props.begin : undefined;
  const form = dayFormKey(snapshot, role);
  const meta = CLAIM_META[role];
  const formulas = alchemistOptions(snapshot, role);
  const [tag, setTag] = useDayField(form + ':formula', '');
  const knownFormula = ownAlchemistGuess(snapshot, role);
  const formula = script ? formulas.find(item => item.tag === tag) ?? knownFormula ?? formulas[0] : knownFormula;
  const [target, setTarget] = useDayField(form + ':target:' + (formula?.tag ?? ''), '');
  const [statement, setStatement] = useDayField(form + ':text', '');
  const [attempt, setAttempt] = useDayField<Attempt | undefined>(form + ':attempt', undefined);
  const limit = role === 'Juggler' ? jugglerRemaining(snapshot) : 0;
  const draft = useGuesses(snapshot, limit, form);
  const { complete, teams } = draft;
  const result = snapshot.declarationReviewResult;
  const finished = attempt && (snapshot.completedDeclarationIntents?.includes(attempt.id)
    || (result?.id === attempt.id && snapshot.seats.some(seat => seat.id === snapshot.selfSeatId && seat.number === result.actor)));

  const { error, commandFailure = 0 } = snapshot.network;
  useEffect(() => {
    if (!attempt) return;
    if (finished || (role === 'Goblin' && snapshot.dayStage !== 'debate')) setAttempt(undefined);
    else if (attempt.submitted && (commandFailure > attempt.failures || (error && error !== attempt.error))) {
      setAttempt({ ...attempt, submitted: false });
    }
  }, [finished, error, commandFailure, snapshot.dayStage, attempt, role]);

  const reason = recording?.busy ? t('正在记录…') : snapshot.paused ? '对局暂停中，请稍等。'
    : snapshot.network.busy ? t('正在处理…') : remoteWriteBlocked(snapshot) ? '请等连接恢复后再试。'
    : snapshot.pendingDeclaration || snapshot.pendingDeclarationReview ? '请等上一条声明结束。'
    : unavailableReason(snapshot, role, !!recording);
  const disabled = !!reason || !!attempt?.submitted;
  const seats = snapshot.seats.filter(seat => seat.playerId);
  const livingOnly = role === 'Moonchild' || role === 'Klutz' || role === 'Alchemist' || role === 'Magician';
  const eligible = seats.filter(seat => !livingOnly || seat.alive).map(seat => seat.id);
  const roles = snapshot.script?.roles ?? [];
  const own = !script && !recording && role !== 'Damsel' ? snapshot.myRole?.roleId : undefined;
  let label = recording ? role === 'Geling' ? '记录演出' : role === 'Cultleader' ? '记录邀请' : '记录声明' : meta.submitLabel;
  let choice: ReactNode;
  let command: ClaimInput | undefined;

  if (role === 'Gossip') {
    choice = <label className="game-field"><span>{t('公开声明内容')}</span>
      <textarea rows={3} maxLength={512} value={statement} disabled={disabled} onChange={event => setStatement(event.target.value)}
        placeholder="例如：今天有两名玩家中毒。" /></label>;
    if (statement.trim()) command = { type: 'publicClaim', text: statement.trim() };
  } else if (role === 'Yishi') {
    choice = begin ? <RoleSelection snapshot={snapshot} begin={begin} eligible={roles} selected={target ? [target] : []}
      label="选择声明在场的角色" disabled={disabled} onChange={([id]) => setTarget(id ?? '')} />
      : <div className="guess-options" role="group" aria-label="选择声明在场的角色">
        {roles.map(id => <button type="button" key={id} disabled={disabled} aria-pressed={target === id} onClick={() => setTarget(id)}>
          <CharacterToken roleId={id} />{roleById(id)?.name ?? id}
        </button>)}
      </div>;
    if (roles.includes(target)) command = { type: 'customClaim', key: 'yishi', text: target };
  } else if (role === 'Juggler') {
    label += `（${complete.length}/${limit}）`;
    choice = <JugglerFields snapshot={snapshot} draft={draft} limit={limit} begin={begin} disabled={disabled} />;
    if (draft.ready) command = { type: 'jugglerClaim', ids: complete.map(g => g.id), roleIds: complete.map(g => g.roleId) };
  } else if (role === 'Alsaahir') {
    label += `（${teams.length}人）`;
    choice = <AlsaahirFields snapshot={snapshot} draft={draft} disabled={disabled} />;
    if (draft.teamsReady) command = { type: 'alsaahirClaim', teamGuesses: teams };
  } else if (role === 'Goblin' || role === 'Geling' || role === 'Cultleader') {
    choice = role === 'Goblin' ? <ChoiceResultCard seats={snapshot.seats} playerIds={[]} roleIds={[role]} />
      : <Invitation performance={role === 'Geling'} />;
    command = { type: 'customClaim', ...fixedClaims[role] };
  } else {
    const title = livingOnly ? '选择一名存活玩家' : role === 'Slayer' ? '选择猎手射击目标'
      : role === 'Psychopath' ? '选择击杀目标' : '选择猜测的落难少女';
    choice = <>
      {script && formulas.length > 1 && <div className="public-claim-segment" role="radiogroup" aria-label="猜测的角色">
        {formulas.map(item => <button type="button" key={item.id} role="radio" aria-checked={formula === item}
          className={formula === item ? 'is-active' : ''} disabled={disabled} onClick={() => setTag(item.tag)}>{item.name}</button>)}
      </div>}
      {begin ? <PlayerSelection snapshot={snapshot} begin={begin} eligible={eligible} selected={eligible.includes(target) ? [target] : []}
        label={title} disabled={disabled} onChange={([id]) => setTarget(id ?? '')} />
        : <DaySeats seats={seats} label={t('选择目标玩家')} eligible={eligible} selected={[target]} disabled={disabled}
            single onPick={id => setTarget(id === target ? '' : id)} />}
    </>;
    if (eligible.includes(target)) {
      if (role === 'Alchemist' || role === 'Magician') command = alchemistCommand(snapshot, formula?.tag, target);
      else if (role === 'Psychopath') command = { type: 'customClaim', key: 'psychopath', text: target };
      else command = { type: ({ Slayer: 'slayerClaim', Moonchild: 'moonchildClaim', Klutz: 'klutzClaim', Damsel: 'damselGuess' } as const)[role],
        id: target };
    }
  }

  function submit() {
    if (!command || disabled) return;
    const payload = JSON.stringify(command);
    const id = attempt?.payload === payload ? attempt.id : crypto.randomUUID();
    const submitted = send({ ...command, intentId: id });
    setAttempt({ id, payload, submitted, failures: commandFailure, error });
    if (submitted && props.entry === 'script') props.onClose();
  }

  const prompt = role === 'Juggler' ? jugglerProgress(limit, complete.length, !!recording)
    : (recording ? meta.recordingPrompt : meta.prompt).replace('{role}', formula?.name ?? '');
  return <DayForm role={role} headerRole={own} recording={recording}
    timing={recording && 'recordingTiming' in meta ? meta.recordingTiming : meta.timing}
    prompt={<>{own && own !== role && <span className="action-shell__ability-lead">你正在使用<RoleName id={role} />的能力，</span>}{prompt}</>}
    footer={attempt?.submitted && !script ? <p role="status" className="action-shell__status--muted">{t('已提交')}</p>
      : <button type="button" className="button button--primary button--wide" data-selection-submit disabled={disabled || !command} onClick={submit}>
          <Check size={16} />{label}
        </button>}>
    {reason && !(script && recording?.busy) && <p className="day-form__notice" role="status">{reason}</p>}
    {choice}
  </DayForm>;
}
