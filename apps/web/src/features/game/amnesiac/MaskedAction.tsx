import { useCopy } from '../../../shared/i18n';
import { useEffect, type ReactNode } from 'react';
import { Check } from 'lucide-react';
import { privateForms, publicForms } from '@ticktale/characters/reference';
import { publicRoleAssetId } from '@ticktale/content/roles';
import { DayForm, dayFormKey, useDayField, type DayRecording } from '../day/DayForm';
import { DaySeats } from '../day/DaySeats';
import { JugglerFields, useGuesses } from '../day/GuessFields';
import { remoteWriteBlocked, type DayClaimCommand, type RoomSnapshot } from '../model';
import { PlayerSelection, RoleSelection } from '../selection/SelectionChoices';
import type { BeginSelection } from '../selection/types';
import type { MaskedVisitKey } from './requests';

export const maskedActionTitle = '发动能力';
export type MaskedActionKind = MaskedVisitKey | typeof publicForms[number];
const privateAction = (id: string): id is MaskedVisitKey => privateForms.some(form => form === id);
export const isMaskedAction = (id: string): id is MaskedActionKind => privateAction(id) || publicForms.some(form => form === id);

/** Only the server-supplied input shape is known. Never infer the borrowed role. */
export function maskedActionAvailable(snapshot: RoomSnapshot, kind: MaskedActionKind) {
  const seat = snapshot.seats.find(item => item.id === snapshot.selfSeatId);
  const ability = snapshot.dayAbilities?.find(item => item.role === kind);
  if (snapshot.phase !== 'day' || !seat?.playerId || !ability || ability.remaining <= 0 || ability.usedToday) return false;
  if (seat.alive === (kind === 'publicAfterDeath')) return false;
  const stage = snapshot.dayStage;
  if (privateAction(kind) || kind === 'publicAfterDeath') return ['chat', 'nominations', 'execution', 'complete'].includes(stage);
  if (kind === 'publicNominee') return stage === 'debate' && snapshot.nomination?.targetId === seat.id;
  if (kind === 'publicEarlyTarget') return stage === 'chat';
  if (kind === 'publicAfterExecution') return stage === 'complete';
  const interruptsVote = kind === 'publicTarget' || kind === 'publicInvitation';
  if (stage === 'vote') return interruptsVote;
  return stage === 'chat' || stage === 'nominations' || (stage === 'debate' && (interruptsVote || kind === 'publicTeams'));
}

type Props = {
  snapshot: RoomSnapshot; kind: MaskedActionKind; begin: BeginSelection; recording?: DayRecording;
  send(command: DayClaimCommand): boolean;
};
type Attempt = { intentId: string; payload: string; submitted: boolean; failures: number; error?: string };
const groupNames = ['第一组', '第二组'] as const;

export function MaskedAction(props: Props) {
  const { snapshot, kind, recording } = props;
  if ((!recording && snapshot.viewer !== 'player') || !maskedActionAvailable(snapshot, kind)) return null;
  const form = dayFormKey(snapshot, kind) + (kind === 'publicNominee' ? snapshot.nomination?.actorId : '');
  return <ActionFields {...props} key={form} form={form} />;
}

function ActionFields({ snapshot, kind, begin, recording, send, form }: Props & { form: string }) {
  const { t } = useCopy();
  const [input, setInput] = useDayField(form + ':input', '');
  const [groups, setGroups] = useDayField<string[][]>(form + ':groups', [[], []]);
  const [attempt, setAttempt] = useDayField<Attempt | undefined>(form + ':attempt', undefined);
  const limit = snapshot.dayAbilities!.find(item => item.role === kind)!.remaining;
  const draft = useGuesses(snapshot, limit, form);
  const { commandFailure = 0, error } = snapshot.network;
  const completed = attempt && snapshot.completedDeclarationIntents?.includes(attempt.intentId);
  useEffect(() => {
    if (completed) setAttempt(undefined);
    else if (attempt?.submitted && (commandFailure > attempt.failures || (error && error !== attempt.error))) {
      setAttempt({ ...attempt, submitted: false });
    }
  }, [attempt, commandFailure, error, completed]);
  const disabled = !!(attempt?.submitted || recording?.busy || snapshot.paused || remoteWriteBlocked(snapshot)
    || snapshot.pendingDeclaration || snapshot.pendingDeclarationReview);
  const living = kind === 'publicAfterDeath' || kind === 'publicAfterExecution';
  const seats = snapshot.seats.filter(seat => seat.playerId && (!living || seat.alive));
  const seatNumber = (id: string) => seats.find(seat => seat.id === id)?.number;
  const roles = snapshot.script?.roles ?? [];
  const roleId = (id: string) => snapshot.roles.find(role => role.id === id || role.icon === id)?.id ?? publicRoleAssetId(id);
  let payload: string | undefined;
  let prompt: string;
  let choice: ReactNode = null;
  switch (kind) {
    case 'privateQuestion':
    case 'publicStatement': {
      const question = kind === 'privateQuestion';
      prompt = question ? '请填写一个问题。' : '请填写一条公开声明。';
      choice = <label className="game-field"><span>{question ? '问题内容' : t('公开声明内容')}</span>
        <textarea rows={3} maxLength={question ? 4096 : 512} value={input} disabled={disabled}
          onChange={event => setInput(event.target.value)} />
      </label>;
      if (input.trim()) payload = input.trim();
      break;
    }
    case 'privateRequest':
    case 'publicConfirm':
    case 'publicNominee':
      prompt = '确认发动这项能力吗？';
      payload = maskedActionTitle;
      break;
    case 'privateTarget':
    case 'privateInvitation':
    case 'publicInvitation':
    case 'publicTarget':
    case 'publicEarlyTarget':
    case 'publicAfterDeath':
    case 'publicAfterExecution': {
      prompt = living ? '请选择一名存活的玩家。' : '请选择一名玩家，可以选择已死亡的玩家。';
      choice = <PlayerSelection snapshot={snapshot} begin={begin} eligible={seats.map(seat => seat.id)}
        label={living ? '选择一名存活玩家' : t('选择一名玩家')} selected={input ? [input] : []}
        disabled={disabled} onChange={([id]) => setInput(id ?? '')} />;
      payload = seatNumber(input)?.toString();
      break;
    }
    case 'publicRole':
      prompt = '请选择一个剧本内的角色。';
      choice = <RoleSelection snapshot={snapshot} begin={begin} eligible={roles} label={t('选择角色')}
        selected={input ? [input] : []} disabled={disabled} onChange={([id]) => setInput(id ?? '')} />;
      if (roles.includes(input)) payload = roleId(input);
      break;
    case 'publicPairs':
      prompt = `请选择 ${limit === 1 ? 1 : '1–' + limit} 组玩家和剧本角色，可以选择已死亡的玩家。`;
      choice = <JugglerFields snapshot={snapshot} draft={draft} limit={limit} begin={begin} disabled={disabled} roleLabel="选择角色" />;
      if (draft.ready) payload = JSON.stringify(draft.complete.map(row => ({ target: seatNumber(row.id), role: roleId(row.roleId) })));
      break;
    case 'publicTeams': {
      prompt = '请至少选择一名玩家分组。可以留一组为空，也可以选择已死亡的玩家。';
      choice = <div className="day-teams">{groupNames.map((name, index) => {
        const selected = groups[index]!;
        return <div key={name}>
          <strong>{name}（{selected.length}）</strong>
          <DaySeats compact label={name} seats={seats} selected={selected} disabled={disabled}
            onPick={id => setGroups(previous => previous.map((group, i) => i === index && !group.includes(id)
              ? [...group, id] : group.filter(value => value !== id)))} />
        </div>;
      })}</div>;
      const selected = groups.flat();
      if (selected.length && selected.every(seatNumber)) payload = JSON.stringify(groups.map(group => group.map(seatNumber)));
      break;
    }
  }

  function submit() {
    if (disabled || !payload) return;
    const intentId = attempt?.payload === payload ? attempt.intentId : crypto.randomUUID();
    const submitted = privateAction(kind)
      ? send({ type: 'privateVisit', key: kind, intentId, ...(kind === 'privateRequest' ? {} : { text: payload }) })
      : send({ type: 'customClaim', key: kind, intentId, text: payload });
    setAttempt({ intentId, payload, submitted, failures: commandFailure, error });
  }

  return <DayForm role={kind} title={maskedActionTitle} timing={privateAction(kind) ? '私下发动' : '公开发动'}
    recording={recording} prompt={prompt} footer={attempt?.submitted
      ? <p role="status" className="action-shell__status--muted">{t('已提交')}</p>
      : <button type="button" className="button button--primary button--wide" data-selection-submit
          disabled={disabled || !payload} onClick={submit}><Check size={16} />{recording ? '记录行动' : '确认发动'}</button>}>
    {choice}
  </DayForm>;
}
