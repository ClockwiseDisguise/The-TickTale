import { useState } from 'react';
import { TIME_FIELDS } from '@ticktale/protocol';
import { SCRIPTS } from '../../../shared/roles/catalog';
import { Field } from '../../../shared/ui/Field';
import type { RoomSnapshot } from '../model';
import type { AskConfirm, SendCommand } from '../panels/types';
import { DeliveryDelayField } from './DeliveryDelayField';

export function PublicSetupPanel({ snapshot, send, confirm, allowStorytellerChange = true }: { snapshot: RoomSnapshot; send: SendCommand; confirm: AskConfirm; allowStorytellerChange?: boolean }) {
  const [seatCount, setSeatCount] = useState(snapshot.seats.length);
  const [delayDirty, setDelayDirty] = useState(false);
  const disabled = snapshot.network.connection !== 'connected' || snapshot.network.busy;
  const failed = snapshot.storytellerControl?.status === 'failed';
  return <div className="game-panel-body"><section className="game-stack" aria-label="AI 主持与公开设置">
    <h2>AI 说书人{failed ? ' · 主持暂停' : ''}</h2>
    {failed && <p role="status">模型处理失败，原行动仍保留。{snapshot.isRoomHost && <button className="button button--secondary" disabled={disabled} onClick={() => send({ type: 'retryStoryteller' })}>重试 AI 主持</button>}</p>}
    <p>裁决结果随机延迟 {snapshot.deliveryDelay.minSeconds}–{snapshot.deliveryDelay.maxSeconds} 秒</p>
    {snapshot.isRoomHost && snapshot.phase === 'setup' && !snapshot.rolesDealt && <>
      <Field label="剧本"><select aria-label="公开剧本" value={snapshot.scriptId} disabled={disabled} onChange={event => send({ type: 'script', id: event.target.value })}>
        <option value="">请选择剧本</option>
        {SCRIPTS.filter(script => script.roles.every(role => snapshot.network.enabledRoleIds.includes(role))).map(script => <option key={script.id} value={script.id}>{script.name}</option>)}
      </select></Field>
      <Field label="玩家人数"><input aria-label="玩家人数" type="number" min={5} max={15} value={seatCount} onChange={event => setSeatCount(Number(event.target.value))} /></Field>
      <button className="button button--secondary" disabled={disabled || seatCount === snapshot.seats.length} onClick={() => send({ type: 'setSeatCount', value: seatCount })}>设置人数</button>
      {TIME_FIELDS.map(field => <Field key={field.key} label={field.label + '（秒）'}><input aria-label={field.label} type="number" min={field.min} max={field.max} defaultValue={snapshot.times[field.key]} onBlur={event => {
        const value = Number(event.target.value);
        if (value !== snapshot.times[field.key]) send({ type: 'time', key: field.key, value });
      }} disabled={disabled} /></Field>)}
      <p>已入座 {snapshot.seats.filter(seat => seat.playerId).length}/{snapshot.seats.length}。开始后随机分发角色。AI 使用选择 AI 时的账号模型配置。</p>
      <DeliveryDelayField value={snapshot.deliveryDelay} disabled={disabled} send={send} onDirty={setDelayDirty} />
      <button className="button button--primary" disabled={disabled || delayDirty || !snapshot.canStartGame} onClick={() => send({ type: 'distribute' })}>开始对局</button>
      {allowStorytellerChange && <button className="button button--secondary" disabled={disabled} onClick={() => confirm('收回说书人', '收回后由你主持本局，AI 主持将停止。是否继续？', () => send({ type: 'chooseStoryteller', key: 'human' }, '你已收回说书人身份'))}>收回说书人，由我主持</button>}
    </>}
  </section></div>;
}
