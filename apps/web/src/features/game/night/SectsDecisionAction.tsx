import { useCopy } from '../../../shared/i18n';
import type { RoomTime } from '../roomTime';
import { useId, useState } from 'react';
import type { DecisionAnswer, NightAction, RoomSnapshot } from '../model';
import type { BeginSelection } from '../selection/types';
import type { SendCommand } from '../panels/types';
import { gameInformationSchema, type GameInformation, type InformationOption } from '@ticktale/core';
import { RoleSelection } from '../selection/SelectionChoices';
import { renderInformation } from '../journal/journalRendering';
import { useActionSubmission } from './useActionDraft';
import { RoundOptions } from './RoundOptions';
import { ChoiceResultCard } from './NightInformation';
import { ActionFrame, DeliveryLabel } from './ActionFrame';
import { hasTokenPlanChoices, InformationPlanChoice } from '../actions/InformationPlanChoice';
import { playerName } from '../text/playerName';
import { ROLES } from '../../../shared/roles/catalog';
import { informationOverrideNote } from '../actions/informationEffects';

/** Storyteller-only bounded editors; truth labels never enter player messages. */
export function SectsDecisionAction({ action, snapshot, send, begin, now }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; now?: RoomTime }) {
  const { t } = useCopy();
  const fieldId = useId();
  const [good, setGood] = useState('');
  const [evil, setEvil] = useState('');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [truths, setTruths] = useState<[boolean, boolean]>([true, false]);
  const [answer, setAnswer] = useState('');
  const { blocked, submit, submitted } = useActionSubmission(action, snapshot);
  const decision = action.decision!;
  const submitAnswer = (value: DecisionAnswer) => submit(() => send({ type: 'answer', actionId: action.id, answer: value }));
  const dreamer = decision.dreamerInformation;
  const goodRoles = dreamer?.goodRoles.filter(role => dreamer.pairs.some(pair => pair.goodRole === role)) ?? [];
  const savant = decision.savantInformation;
  const informationEffect = informationOverrideNote(decision.reference ?? action.cardReference, decision.type)
    ?? (savant?.truthPolicy === 'bothFalse' ? '涡流在场，两条信息都必须为假。'
      : savant?.truthPolicy === 'unrestricted' ? '博学者醉酒或中毒，两条信息的真假不限。' : undefined);
  const savantPrompt = savant && (savant.truthPolicy === 'oneTrue' ? t('请给博学者写两条信息，一条真，一条假。') : '请给博学者写两条信息。');
  const artist = decision.artistInformation;
  const madness = decision.madness;
  const deathWish = madness?.immediate;
  const madRoleId = madness?.role && (ROLES.find(role => role.id.toLowerCase() === madness.role!.toLowerCase())?.id ?? madness.role);
  const ruling = decision.booleanRuling;
  const choice = decision.information?.shape === 'choice' ? decision.information : undefined;
  const chosen = choice?.choices.find(value => JSON.stringify(value) === answer);
  const messageOptions: InformationOption[] = choice?.choices.flatMap(value => {
    const parsed = gameInformationSchema.safeParse(value);
    return parsed.success ? [{ id: JSON.stringify(value), message: parsed.data, registrationVariantIds: [] }] : [];
  }) ?? [];
  const slotChoices = !!choice && messageOptions.length === choice.choices.length && hasTokenPlanChoices(messageOptions);
  const labels = { yes: '是', no: '否', unknown: '我不知道' };
  const rulingLabel = action.roleId.replaceAll('-', '').toLowerCase() === 'gossip' ? '声明真假裁定' : '是非裁定';
  const footer = dreamer ? <button className="button button--primary" data-selection-submit disabled={blocked || !dreamer.pairs.some(pair => pair.goodRole === good && pair.evilRole === evil)}
    onClick={() => submitAnswer({ type: 'dreamerRoles', player: { seat: dreamer.targetSeat }, goodRole: good, evilRole: evil })}><DeliveryLabel /></button>
    : savant ? <button className="button button--primary" disabled={blocked || !first.trim() || !second.trim() || (savant.truthPolicy === 'oneTrue' && truths[0] === truths[1])}
      onClick={() => submitAnswer({ type: 'savantStatements', statements: [first.trim(), second.trim()], truths: savant.truthPolicy === 'bothFalse' ? [false, false] : truths })}><DeliveryLabel /></button>
    : artist ? <button className="button button--primary" disabled={blocked || !artist.answers.some(value => value === answer)}
      onClick={() => submitAnswer({ type: 'artistAnswer', question: artist.question, answer })}><DeliveryLabel /></button>
    : madness ? <button className="button button--primary" disabled={blocked || !['true', 'false'].includes(answer)} onClick={() => submitAnswer({ execute: answer === 'true' })}>{t('确认行动')}</button>
    : choice ? <button className="button button--primary" disabled={blocked || !chosen} onClick={() => chosen && submitAnswer(chosen)}><DeliveryLabel /></button>
    : ruling ? <button className="button button--primary" disabled={blocked || !['true','false'].includes(answer)} onClick={() => submitAnswer(answer === 'true')}>{t('确认行动')}</button> : undefined;
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submitted}
    description={savantPrompt ?? (ruling || deathWish ? decision.prompt : madness ? '是否处决该玩家？' : undefined)} contentMode={savant ? 'editor' : 'standard'} specialEffects={informationEffect ? <p>{informationEffect}</p> : undefined}
    title={dreamer ? '筑梦师信息' : savant ? '博学者信息' : artist ? t('艺术家回答') : madness ? '疯狂裁定' : ruling ? rulingLabel : t('告知信息')} footer={footer}>
    {dreamer && <>
      <ChoiceResultCard label={t('查验目标')} playerIds={[String(dreamer.targetSeat)]} roleIds={[]} seats={snapshot.seats} />
      <RoleSelection snapshot={snapshot} begin={begin} eligible={goodRoles} selected={goodRoles.includes(good) ? [good] : []}
        decisionId={action.id} label={t('选择善良角色')} disabled={blocked} onCancel={() => { setGood(good); setEvil(evil); }}
        onChange={([id]) => { setGood(id ?? ''); if (!dreamer.pairs.some(pair => pair.goodRole === id && pair.evilRole === evil)) setEvil(''); }} />
      <RoleSelection snapshot={snapshot} begin={begin} eligible={dreamer.pairs.filter(pair => !good || pair.goodRole === good).map(pair => pair.evilRole)} selected={evil ? [evil] : []}
        decisionId={action.id} label={t('选择邪恶角色')} disabled={blocked} onChange={([id]) => setEvil(id ?? '')} />
    </>}
    {savant && <>
      {[first, second].map((text, index) => <div className="savant-information__field" key={index}>
        <div className="savant-information__heading"><label htmlFor={`${fieldId}-${index}`}>{index === 0 ? t('第一条信息') : t('第二条信息')}</label>{savant.truthPolicy !== 'bothFalse' && <label className="savant-information__truth"><input type="checkbox" aria-label={index === 0 ? t('第一条真实') : t('第二条真实')} checked={truths[index]} disabled={blocked} onChange={event => setTruths(current => index === 0 ? [event.target.checked, current[1]] : [current[0], event.target.checked])} />{t('为真')}</label>}</div>
        <textarea id={`${fieldId}-${index}`} rows={2} maxLength={4096} disabled={blocked} value={text} onChange={event => index === 0 ? setFirst(event.target.value) : setSecond(event.target.value)} />
        {text.length > 0 && !text.trim() && <small role="alert">{t('请输入有效内容。')}</small>}
      </div>)}
      {savant.truthPolicy === 'oneTrue' && truths[0] === truths[1] && <small role="alert">{t('请只标记一条为真。')}</small>}
    </>}
    {artist && <>
      <p className="game-callout">{artist.question}</p>
      <RoundOptions label={t('艺术家回答')} options={artist.answers.map(id => ({ id, label: labels[id] }))} selected={answer} disabled={blocked} onChange={setAnswer} />
    </>}
    {madness && <>
      <ChoiceResultCard label={t('能力选择的对象')} seats={snapshot.seats}
        playerIds={[snapshot.seats.find(seat => seat.number === madness.player.seat)?.id ?? String(madness.player.seat)]}
        roleIds={madRoleId ? [madRoleId] : action.roleTargets} />
      {deathWish && <p className="public-declaration__text">「{madness.evidence}」</p>}
      <RoundOptions label={t('疯狂处理')} options={[{ id: 'true', label: deathWish ? '立即处决' : t('是') }, { id: 'false', label: deathWish ? '放过' : t('否') }]} selected={answer} disabled={blocked} onChange={setAnswer} />
    </>}
    {choice && <>
      {slotChoices ? <InformationPlanChoice options={messageOptions} selected={messageOptions.find(option => option.id === answer)} snapshot={snapshot} begin={begin} decisionId={action.id} disabled={blocked} onChange={setAnswer} />
        : <fieldset className="action-radio-list"><legend>{t('告知信息')}</legend>{choice.choices.map(value => <label key={JSON.stringify(value)}><input type="radio" name={`${action.id}:information`} disabled={blocked} checked={chosen === value} onChange={() => setAnswer(JSON.stringify(value))} /><span>{renderInformation(value as GameInformation, number => playerName(number, snapshot.seats.find(seat => seat.number === number)?.name))}</span></label>)}</fieldset>}
    </>}
    {ruling && <RoundOptions label={rulingLabel} options={[{id:'true',label:t('是')},{id:'false',label:t('否')}]} selected={answer} disabled={blocked} onChange={setAnswer} />}
  </ActionFrame>;
}
