import { useCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
import { useState } from 'react';
import type { GameInformation } from '@ticktale/core';
import { GuessRuling, guessFeedbackType } from '../amnesiac/Feedback';
import { isStoryteller, type NightAction, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { journalRoleName, renderInformation } from '../journal/journalRendering';
import { RoundOptions } from '../night/RoundOptions';
import { TruthBadge } from '../selection/SelectionTokens';
import { ActionFrame, DeliveryLabel } from '../night/ActionFrame';
import { useActionSubmission } from '../night/useActionDraft';
import type { BeginSelection } from '../selection/types';
import { PlayerSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';
import { GameText } from '../text/GameText';
import { resolveOwnerRoleId } from './abilityOwnership';
import { informationConstraint, informationOverrideNote } from './informationEffects';

const key = (message: GameInformation) => JSON.stringify(message);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function SubjectiveInformationAction({ action, snapshot, send, now, begin }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; now: RoomTime; begin?: BeginSelection }) {
  const { t, english, label: localize } = useCopy();
  const form = action.decision?.subjectiveInformation;
  const fisherman = action.decision?.fishermanAdvice;
  const kind = form?.references[0]?.type;
  const question = form?.references.find(message => message.type === 'artistAnswer');
  const name = (seat: number) => playerName(seat, snapshot.seats.find(player => player.number === seat)?.name);
  const [referenceKey, setReference] = useState(form?.references.length === 1 && form.defaultReference && form.references.some(message => key(message) === key(form.defaultReference!)) ? key(form.defaultReference) : '');
  const [messageKey, setMessage] = useState('');
  const [advice, setAdvice] = useState('');
  const [helpful, setHelpful] = useState<boolean>();
  const submission = useActionSubmission(action, snapshot);
  if (!isStoryteller(snapshot)) return null;
  const reference = form?.references.find(message => key(message) === referenceKey);
  const messages = reference ? (form?.messages ?? form?.references ?? []).filter(message => form?.policy === 'truthful' ? key(message) === key(reference) : form?.policy === 'false' ? key(message) !== key(reference) : true) : [];
  const message = form?.policy === 'truthful' ? messages[0] : messages.find(message => key(message) === messageKey);
  const helpsTeamWin = fisherman?.truthPolicy === 'helpful' ? true : fisherman?.truthPolicy === 'unhelpful' ? false : helpful;
  const direct = kind === 'generalAdvantage';
  const ready = direct ? !!reference : fisherman ? !!advice.trim() && advice.trim().length <= fisherman.maxLength && helpsTeamWin !== undefined : !!reference && !!message;
  const submit = () => submission.submit(() => send({ type: 'answer', actionId: action.id, answer: direct ? { message: reference! } : fisherman
    ? { type: 'fishermanAdvice', advice: advice.trim(), helpsTeamWin: helpsTeamWin! } : { reference: reference!, message: message! } }));
  const team = fisherman?.alignment === 'good' ? t('善良阵营') : t('邪恶阵营');
  const description = fisherman ? fisherman.truthPolicy === 'helpful' ? english ? 'Give the Fisherman advice that helps ' + fisherman.alignment + ' win.' : `请给渔夫一条能帮助${team}获胜的建议。` : '请给渔夫一条行动建议。'
    : kind === 'artistAnswer' ? '你会怎样回答艺术家的问题？'
    : kind === guessFeedbackType ? resolveOwnerRoleId(action, snapshot.secretSeats) ? '请判断猜测与实际能力有多接近。' : null
    : kind === 'abilityMalfunctionCount' ? reference && form?.policy !== 'truthful' ? '要告诉数学家几人？'
      : '自上个黎明以来，有几名其他玩家的能力因其他角色而未正常生效？'
    : kind === 'generalAdvantage' ? '哪一方占优？'
    : kind === 'highPriestessPlayer' ? '你认为女祭司应该和谁交谈？' : undefined;
  const split = !direct && form?.policy !== 'truthful';
  const referenceLabel = kind === 'abilityMalfunctionCount' ? split ? '你认为的异常人数' : '异常人数'
    : kind === 'highPriestessPlayer' ? split ? '你建议交谈的玩家' : '交谈对象'
    : split ? '你认为的答案' : kind === 'generalAdvantage' ? '当前局势' : '你的回答';
  const messageLabel = kind === 'abilityMalfunctionCount' ? '告诉数学家的人数'
    : kind === 'highPriestessPlayer' ? '告诉女祭司的玩家'
    : kind === 'artistAnswer' ? '告诉艺术家的答案' : kind === 'generalAdvantage' ? '告诉将军的答案' : '告诉玩家的答案';
  const label = (value: GameInformation) => value.type === 'artistAnswer' ? localize({yes:'是', no:'否', unknown:'我不知道'}[value.answer])
    : value.type === 'abilityMalfunctionCount' ? english ? String(value.count) : `${value.count} 人`
    : value.type === 'generalAdvantage' ? localize({good:'善良阵营更占优势', evil:'邪恶阵营更占优势', neither:'双方势均力敌'}[value.advantage])
    : value.type === 'highPriestessPlayer' ? name(value.player.seat) : renderInformation(value, name);
  const options = (values: GameInformation[], selected: string, onChange: (value: string) => void, title: string, truth?: GameInformation) => {
    title = localize(title);
    const players = values.filter((value): value is Extract<GameInformation, {type:'highPriestessPlayer'}> => value.type === 'highPriestessPlayer');
    const id = (seat: number) => snapshot.seats.find(player => player.number === seat)?.id ?? String(seat);
    const chosen = players.find(value => key(value) === selected);
    if (direct) return <RoundOptions label={t('占优方')} options={values.flatMap(value => value.type === 'generalAdvantage'
      ? [{ id: key(value), label: localize({good: '善良', neither: '均势', evil: '邪恶'}[value.advantage]), alignment: value.advantage }] : [])}
      selected={selected} disabled={submission.blocked} onChange={onChange} />;
    if (kind === 'abilityMalfunctionCount') return <fieldset className="action-number-options" aria-label={title}>
      <legend>{title}</legend>
      <div>{values.map(value => {
        if (value.type !== 'abilityMalfunctionCount') return null;
        const truthful = values.length > 1 && truth?.type === value.type && truth.count === value.count;
        return <label key={key(value)}>
          <input type="radio" aria-label={label(value)} aria-description={truthful ? t('真实结果') : undefined}
            name={`${action.id}:${title}`} checked={selected === key(value)} disabled={submission.blocked} onChange={() => onChange(key(value))} />
          <span>{value.count}</span>{truthful && <TruthBadge />}
        </label>;
      })}</div>
    </fieldset>;
    return <fieldset className="action-radio-list" aria-label={title}>{!players.length && <legend>{title}</legend>}{begin && players.length === values.length && players.length > 0
      ? <PlayerSelection snapshot={snapshot} begin={begin} count={1} eligible={players.map(value => id(value.player.seat))}
        selected={chosen ? [id(chosen.player.seat)] : []} label={`选择${title}`}
        decisionId={action.id} disabled={submission.blocked} onChange={([selectedId]) => {
          const value = players.find(value => id(value.player.seat) === selectedId); if (value) onChange(key(value));
        }} />
      : values.map(value => <label key={key(value)}><input type="radio" name={`${action.id}:${title}`} checked={selected === key(value)} disabled={submission.blocked} onChange={() => onChange(key(value))} /><span>{label(value)}</span></label>)}</fieldset>;
  };
  const evidence = record(action.decision?.reference ?? action.cardReference);
  const actorSeat = snapshot.seats.find(seat => seat.id === action.actorId)?.number ?? action.decision?.actorSeat;
  const evidenceBySeat = new Map<number, Set<string>>();
  const counted = new Set(Array.isArray(evidence.candidates) ? evidence.candidates.filter((seat): seat is number =>
    typeof seat === 'number' && seat !== actorSeat && snapshot.seats.some(player => player.number === seat)) : []);
  if (kind === 'abilityMalfunctionCount' && Array.isArray(evidence.evidence)) for (const value of evidence.evidence) {
    const row = record(value);
    if (typeof row.seat !== 'number' || row.seat === actorSeat || typeof row.reason !== 'string'
      || !snapshot.seats.some(player => player.number === row.seat) || (row.certainty === 'assisted' && counted.has(row.seat))) continue;
    if (row.certainty === 'automatic') counted.add(row.seat);
    const reasons = evidenceBySeat.get(row.seat) ?? new Set<string>();
    reasons.add(localize(row.reason));
    evidenceBySeat.set(row.seat, reasons);
  }
  if (kind === 'abilityMalfunctionCount') for (const seat of counted) {
    if (!evidenceBySeat.has(seat)) evidenceBySeat.set(seat, new Set([localize('收到的信息与正常结果不同。')]));
  }
  const actor = snapshot.secretSeats.find(seat => seat.id === action.actorId);
  const impairment = evidence.impairment ?? (actor?.poisoned ? 'poisoned' : actor?.drunk ? 'drunk' : undefined);
  const policy = evidence.reason === 'xionghaizi' || evidence.reason === 'niangjiushi' ? evidence.reason : fisherman?.truthPolicy ?? form?.policy;
  const note = informationOverrideNote(evidence, action.decision?.type)
    ?? (direct && policy === 'false' ? '涡流在场，请给出错误信息。' : informationConstraint(policy, form?.references[0], journalRoleName(action.roleId), impairment, fisherman?.alignment));
  const specialEffects = note ? <p><GameText text={localize(note)} seats={snapshot.seats} /></p> : undefined;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted} description={description} specialEffects={specialEffects} contentMode={fisherman ? 'editor' : 'standard'} footer={<button className="button button--primary" disabled={submission.blocked || !ready} data-selection-submit onClick={submit}><DeliveryLabel /></button>}>
    {fisherman ? <>
      <label className="game-field"><span>{t('给渔夫的建议')}</span><textarea rows={3} maxLength={fisherman.maxLength} value={advice} disabled={submission.blocked} onChange={event => setAdvice(event.target.value)} /></label>
      {fisherman.truthPolicy === 'unrestricted' && <fieldset className="action-radio-list"><legend>{english ? 'Does this advice help ' + fisherman.alignment + ' win?' : localize('这条建议有助于' + team + '获胜吗？')}</legend>{[true, false].map(value => <label key={String(value)}><input type="radio" name={`${action.id}:helpful`} checked={helpsTeamWin === value} disabled={submission.blocked} onChange={() => setHelpful(value)} /><span>{value ? t('是') : t('否')}</span></label>)}</fieldset>}
    </> : form && kind === guessFeedbackType
      ? <GuessRuling references={form.references} messages={messages} evidence={evidence} split={split} disabled={submission.blocked}
          reference={reference} message={message} setReference={setReference} setMessage={setMessage} />
      : form ? <>
      {question?.type === 'artistAnswer' && <div><strong>{t('本次问题')}</strong><p>{question.question}</p></div>}
      {evidenceBySeat.size > 0 && <details className="action-count-evidence" aria-label={t('计数依据')}>
        <summary>{t('已计入')} {counted.size} {t('人')}{evidenceBySeat.size > counted.size && (english ? ', ' + (evidenceBySeat.size - counted.size) + ' to review' : localize(`，另有 ${evidenceBySeat.size - counted.size} 人待核对`))} · {t('计数依据')}</summary>
        <ul>{[...evidenceBySeat].sort(([a], [b]) => Number(counted.has(b)) - Number(counted.has(a)) || a - b).map(([seat, reasons]) =>
          <li key={seat}>{name(seat)} · {counted.has(seat) ? t('已计入') : localize('待裁定')} · {[...reasons].join(' ')}</li>)}</ul>
      </details>}
      {reference?.type === 'abilityMalfunctionCount' && form.references.length === 1 && split
        ? <p>{english ? 'Confirmed count: ' + reference.count : localize('已核定异常人数为 ' + reference.count + ' 人。')}</p>
        : options(form.references, referenceKey, value => { setReference(value); setMessage(''); }, referenceLabel)}
      {split && reference && options(messages, messageKey, setMessage, messageLabel, reference)}
    </> : <p role="status">{t('当前题型尚未提供合法选项，请刷新后重试。')}</p>}
  </ActionFrame>;
}
