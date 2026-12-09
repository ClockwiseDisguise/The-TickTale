import { useState } from 'react';
import type { GameInformation } from '@ticktale/core';
import type { NightAction, RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { renderInformation } from '../journal/journalRendering';
import { ActionFrame } from '../night/ActionFrame';
import { useActionSubmission } from '../night/useActionDraft';
import type { BeginSelection } from '../selection/types';
import { PlayerSelection } from '../selection/SelectionChoices';
import { playerName } from '../text/playerName';

const key = (message: GameInformation) => JSON.stringify(message);
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
export function SubjectiveInformationAction({ action, snapshot, send, now, begin }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; now: number; begin?: BeginSelection }) {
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
  const reference = form?.references.find(message => key(message) === referenceKey);
  const messages = reference ? (form?.messages ?? form?.references ?? []).filter(message => form?.policy === 'truthful' ? key(message) === key(reference) : form?.policy === 'false' ? key(message) !== key(reference) : true) : [];
  const message = form?.policy === 'truthful' ? messages[0] : messages.find(message => key(message) === messageKey);
  const helpsTeamWin = fisherman?.truthPolicy === 'helpful' ? true : fisherman?.truthPolicy === 'unhelpful' ? false : helpful;
  const ready = fisherman ? !!advice.trim() && advice.trim().length <= fisherman.maxLength && helpsTeamWin !== undefined : !!reference && !!message;
  const submit = () => submission.submit(() => send({ type: 'answer', actionId: action.id, answer: fisherman
    ? { type: 'fishermanAdvice', advice: advice.trim(), helpsTeamWin: helpsTeamWin! } : { reference: reference!, message: message! } }));
  const description = fisherman ? '请向渔夫提供一条行动建议：'
    : kind === 'artistAnswer' ? '请裁定艺术家问题的真实答案，并选择实际告知：'
    : kind === 'abilityMalfunctionCount' ? '请核定因其他角色能力而产生异常的不同玩家人数，并选择告知数字：'
    : kind === 'generalAdvantage' ? '请告知将军当前哪一方更占优势：'
    : kind === 'highPriestessPlayer' ? '请告知女祭司应当交谈的玩家：' : undefined;
  const referenceLabel = kind === 'artistAnswer' ? '真实答案（仅说书人可见）'
    : kind === 'abilityMalfunctionCount' ? '核定人数（仅说书人可见）'
    : kind === 'generalAdvantage' || kind === 'highPriestessPlayer' ? '本夜判断参考（仅说书人可见）' : '规则参考（仅说书人可见）';
  const label = (value: GameInformation) => value.type === 'artistAnswer' ? {yes:'是', no:'否', unknown:'我不知道'}[value.answer]
    : value.type === 'abilityMalfunctionCount' ? `${value.count} 人`
    : value.type === 'generalAdvantage' ? {good:'善良阵营更占优势', evil:'邪恶阵营更占优势', neither:'双方势均力敌'}[value.advantage]
    : value.type === 'highPriestessPlayer' ? name(value.player.seat) : renderInformation(value, name);
  const options = (values: GameInformation[], selected: string, onChange: (value: string) => void, title: string, readOnly = false) => {
    const players = values.filter((value): value is Extract<GameInformation, {type:'highPriestessPlayer'}> => value.type === 'highPriestessPlayer');
    const id = (seat: number) => snapshot.seats.find(player => player.number === seat)?.id ?? String(seat);
    const chosen = players.find(value => key(value) === selected);
    return <fieldset className="action-radio-list"><legend>{title}</legend>{begin && players.length === values.length && players.length > 0
      ? <PlayerSelection snapshot={snapshot} begin={begin} count={1} eligible={players.map(value => id(value.player.seat))}
        selected={chosen ? [id(chosen.player.seat)] : []} label={title === '实际告知' ? '选择实际告知玩家' : '选择参考玩家'}
        decisionId={`${action.id}:${title}`} disabled={submission.blocked || readOnly} onChange={([selectedId]) => {
          const value = players.find(value => id(value.player.seat) === selectedId); if (value) onChange(key(value));
        }} />
      : values.map(value => <label key={key(value)}><input type="radio" name={`${action.id}:${title}`} checked={selected === key(value)} disabled={submission.blocked || readOnly} onChange={() => onChange(key(value))} /><span>{label(value)}</span></label>)}</fieldset>;
  };
  const evidence = record(action.decision?.reference);
  const evidenceBySeat = new Map<number, Set<string>>();
  if (kind === 'abilityMalfunctionCount' && Array.isArray(evidence.evidence)) for (const value of evidence.evidence) {
    const row = record(value);
    if (typeof row.seat !== 'number' || typeof row.reason !== 'string') continue;
    const reasons = evidenceBySeat.get(row.seat) ?? new Set<string>();
    reasons.add(`${row.certainty === 'assisted' ? '待裁定' : '自动证据'}：${row.reason}`);
    evidenceBySeat.set(row.seat, reasons);
  }
  const deviationNotes: string[] = [];
  if (fisherman?.truthPolicy === 'unhelpful') deviationNotes.push('该玩家当前受异常影响，建议须无助于获胜');
  else if (fisherman?.truthPolicy === 'unrestricted') deviationNotes.push('该玩家当前醉酒或中毒，可自由提供建议');
  else if (form?.policy === 'false') deviationNotes.push('涡流在场，本次必须告知错误信息');
  else if (form?.policy === 'unrestricted') deviationNotes.push('该玩家当前醉酒或中毒，可自由告知信息');
  if (kind === 'abilityMalfunctionCount' && evidenceBySeat.size > 0) {
    for (const [seat, reasons] of evidenceBySeat) deviationNotes.push(`${name(seat)}：${[...reasons].join('；')}`);
  }
  const specialEffects = deviationNotes.length
    ? <ul className="action-shell__effect-list">{deviationNotes.map((note, index) => <li key={index}>{note}</li>)}</ul>
    : undefined;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submission.submitted} description={description} specialEffects={specialEffects} contentMode={fisherman ? 'editor' : 'standard'} footer={<button className="button button--primary" disabled={submission.blocked || !ready} data-selection-submit onClick={submit}>确认发送</button>}>
    {fisherman ? <>
      <label className="game-field"><span>实际告知的建议</span><textarea rows={3} maxLength={fisherman.maxLength} value={advice} disabled={submission.blocked} onChange={event => setAdvice(event.target.value)} /></label>
      {fisherman.truthPolicy === 'unrestricted' && <fieldset className="action-radio-list"><legend>建议倾向（仅说书人可见）</legend>{[true, false].map(value => <label key={String(value)}><input type="radio" name={`${action.id}:helpful`} checked={helpsTeamWin === value} disabled={submission.blocked} onChange={() => setHelpful(value)} /><span>{value ? '有助当前阵营获胜' : '无助当前阵营获胜'}</span></label>)}</fieldset>}
      <div><strong>接收预览</strong><p>{advice.trim() || '填写建议后预览实际告知文本。'}</p></div>
    </> : form ? <>
      {question?.type === 'artistAnswer' && <div><strong>本次问题</strong><p>{question.question}</p></div>}
      {options(form.references, referenceKey, value => { setReference(value); setMessage(''); }, referenceLabel)}
      {form.policy === 'truthful' ? kind === 'highPriestessPlayer' && message ? options([message], key(message), () => {}, '实际告知', true)
        : <div><strong>实际告知</strong><p>{message ? label(message) : '请先选择参考结果。'}</p></div>
        : reference ? options(messages, messageKey, setMessage, '实际告知') : <p>选择规则参考后，显示合法的告知内容。</p>}
      {form.policy === 'false' && <p className="muted">本次实际告知必须不同于所选参考结果。</p>}
    </> : <p role="status">当前题型尚未提供合法选项，请刷新后重试。</p>}
  </ActionFrame>;
}
