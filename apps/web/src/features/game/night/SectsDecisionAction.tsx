import { useState } from 'react';
import type { Command, NightAction, RoomSnapshot } from '../model';
import type { BeginSelection } from '../selection/types';
import type { SendCommand } from '../panels/types';
import type { GameInformation } from '@ticktale/core';
import { RoleSelection } from '../selection/SelectionChoices';
import { renderInformation } from '../journal/journalRendering';
import { useActionSubmission } from './useActionDraft';
import { RoundOptions } from './RoundOptions';
import { ActionFrame } from './ActionFrame';

/** Storyteller-only bounded editors; truth labels never enter player messages. */
export function SectsDecisionAction({ action, snapshot, send, begin, now }: { action: NightAction; snapshot: RoomSnapshot; send: SendCommand; begin: BeginSelection; now?: number }) {
  const [good, setGood] = useState('');
  const [evil, setEvil] = useState('');
  const [first, setFirst] = useState('');
  const [second, setSecond] = useState('');
  const [truths, setTruths] = useState<[boolean, boolean]>([true, false]);
  const [answer, setAnswer] = useState('');
  const { blocked, submit, submitted } = useActionSubmission(action, snapshot);
  const decision = action.decision!;
  const submitAnswer = (value: Command['answer']) => submit(() => send({ type: 'answer', actionId: action.id, answer: value }));
  const dreamer = decision.dreamerInformation;
  const goodRoles = dreamer?.goodRoles.filter(role => dreamer.pairs.some(pair => pair.goodRole === role)) ?? [];
  const savant = decision.savantInformation;
  const artist = decision.artistInformation;
  const madness = decision.madness;
  const ruling = decision.booleanRuling;
  const choice = decision.information?.shape === 'choice' ? decision.information : undefined;
  const chosen = choice?.choices.find(value => JSON.stringify(value) === answer);
  const labels = { yes: '是', no: '否', unknown: '无法判断' };
  return <ActionFrame action={action} snapshot={snapshot} now={now} submitted={submitted}
    title={dreamer ? '筑梦师信息' : savant ? '博学者信息' : artist ? '艺术家回答' : madness ? '疯狂裁定' : ruling ? '死亡裁定' : '告知信息'}>
    {dreamer && <>
      <p>目标：{dreamer.targetSeat}号</p>
      <RoleSelection snapshot={snapshot} begin={begin} eligible={goodRoles} selected={goodRoles.includes(good) ? [good] : []}
        decisionId={action.id} label="选择善良角色" disabled={blocked} onCancel={() => { setGood(good); setEvil(evil); }}
        onChange={([id]) => { setGood(id ?? ''); if (!dreamer.pairs.some(pair => pair.goodRole === id && pair.evilRole === evil)) setEvil(''); }} />
      <RoleSelection snapshot={snapshot} begin={begin} eligible={dreamer.pairs.filter(pair => !good || pair.goodRole === good).map(pair => pair.evilRole)} selected={evil ? [evil] : []}
        decisionId={action.id} label="选择邪恶角色" disabled={blocked} onChange={([id]) => setEvil(id ?? '')} />
      <button className="button button--primary" data-selection-submit disabled={blocked || !dreamer.pairs.some(pair => pair.goodRole === good && pair.evilRole === evil)}
        onClick={() => submitAnswer({ type: 'dreamerRoles', player: { seat: dreamer.targetSeat }, goodRole: good, evilRole: evil })}>发送信息</button>
    </>}
    {savant && <>
      <p className="muted">{savant.truthPolicy === 'oneTrue' ? '两条信息必须一真一假。' : savant.truthPolicy === 'bothFalse' ? '涡流影响：两条信息都必须错误。' : '当前允许自由编写两条信息。'}真假标记仅供说书人校验。</p>
      {[first, second].map((text, index) => <div className="game-stack" key={index}>
        <label className="game-field"><span>{index === 0 ? '第一条信息' : '第二条信息'}</span><textarea rows={2} maxLength={2000} disabled={blocked} value={text} onChange={event => index === 0 ? setFirst(event.target.value) : setSecond(event.target.value)} /></label>
        {savant.truthPolicy !== 'bothFalse' && <label><input type="checkbox" checked={truths[index]} disabled={blocked} onChange={event => setTruths(current => index === 0 ? [event.target.checked, current[1]] : [current[0], event.target.checked])} />{index === 0 ? '第一条真实' : '第二条真实'}</label>}
      </div>)}
      <button className="button button--primary" disabled={blocked || !first.trim() || !second.trim() || (savant.truthPolicy === 'oneTrue' && truths[0] === truths[1])}
        onClick={() => submitAnswer({ type: 'savantStatements', statements: [first.trim(), second.trim()], truths: savant.truthPolicy === 'bothFalse' ? [false, false] : truths })}>发送信息</button>
    </>}
    {artist && <>
      <p className="game-callout">{artist.question}</p>
      <RoundOptions label="艺术家回答" options={artist.answers.map(id => ({ id, label: labels[id] }))} selected={answer} disabled={blocked} onChange={setAnswer} />
      <button className="button button--primary" disabled={blocked || !artist.answers.some(value => value === answer)}
        onClick={() => submitAnswer({ type: 'artistAnswer', question: artist.question, answer })}>发送信息</button>
    </>}
    {madness && <>
      <p>裁定对象：{madness.player.seat}号</p>
      <p className="game-callout">{madness.evidence}</p>
      <RoundOptions label="疯狂处理" options={[{ id: 'true', label: '处决' }, { id: 'false', label: '不处决' }]} selected={answer} disabled={blocked} onChange={setAnswer} />
      <button className="button button--primary" disabled={blocked || !['true', 'false'].includes(answer)} onClick={() => submitAnswer({ execute: answer === 'true' })}>确认疯狂裁定</button>
    </>}
    {choice && <>
      <label className="game-field"><span>告知信息</span><select disabled={blocked} value={chosen ? String(choice.choices.indexOf(chosen)) : ''} onChange={event => {
        const value = choice.choices[Number(event.target.value)]; setAnswer(value ? JSON.stringify(value) : '');
      }}><option value="" disabled>选择要告知的信息</option>{choice.choices.map((value, index) => <option key={JSON.stringify(value)} value={String(index)}>{renderInformation(value as GameInformation)}</option>)}</select></label>
      <button className="button button--primary" disabled={blocked || !chosen} onClick={() => chosen && submitAnswer(chosen)}>发送信息</button>
    </>}
    {ruling && <><RoundOptions label="死亡裁定" options={[{id:'true',label:ruling.yesLabel},{id:'false',label:ruling.noLabel}]} selected={answer} disabled={blocked} onChange={setAnswer} />
      <button className="button button--primary" disabled={blocked || !['true','false'].includes(answer)} onClick={() => submitAnswer(answer === 'true')}>确认裁定</button></>}
  </ActionFrame>;
}
