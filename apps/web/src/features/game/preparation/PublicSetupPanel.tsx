import { useState } from 'react';
import { TIME_FIELDS } from '@ticktale/protocol';
import { SCRIPTS } from '../../../shared/roles/catalog';
import { Field } from '../../../shared/ui/Field';
import { canEditAiSpeech, remoteWriteBlocked, type RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { DeliveryDelayField } from './DeliveryDelayField';
import { AiSpeechField } from './AiSpeechField';

export function PublicSetupPanel({ snapshot, send, onOpenMembers }: { snapshot: RoomSnapshot; send: SendCommand; onOpenMembers?(): void }) {
  const [seatCount, setSeatCount] = useState(snapshot.seats.length);
  const [delayDirty, setDelayDirty] = useState(false);
  const [speechDirty, setSpeechDirty] = useState(false);
  const disabled = remoteWriteBlocked(snapshot);
  const editable = canEditAiSpeech(snapshot);
  const failed = snapshot.storytellerControl?.status === 'failed';
  return <div className="game-panel-body"><section className="game-stack" aria-label="AI 主持与公开设置">
    <h2>AI 说书人{failed ? ' · 主持暂停' : ''}</h2>
    {failed && <p role="status">模型处理失败，原行动仍保留。{snapshot.isRoomHost && <button className="button button--secondary" disabled={disabled} onClick={() => send({ type: 'retryStoryteller' })}>重试 AI 主持</button>}</p>}
    <p>裁决结果随机延迟 {snapshot.deliveryDelay.minSeconds}–{snapshot.deliveryDelay.maxSeconds} 秒</p>
    {snapshot.isRoomHost && snapshot.phase === 'setup' && !snapshot.rolesDealt && <>
      <Field label="剧本"><select aria-label="公开剧本" value={snapshot.scriptId} disabled={disabled} onChange={event => send({ type: 'script', id: event.target.value })}>
        <option value="">请选择剧本</option>
        {SCRIPTS.filter(script => script.requiredEnabledRole
          ? snapshot.network.enabledRoleIds.includes(script.requiredEnabledRole)
          : script.roles.every(role => snapshot.network.enabledRoleIds.includes(role)))
          .map(script => <option key={script.id} value={script.id}>{script.name}</option>)}
      </select></Field>
      <Field label="玩家人数"><input aria-label="玩家人数" type="number" min={5} max={15} value={seatCount} onChange={event => setSeatCount(Number(event.target.value))} /></Field>
      <button className="button button--secondary" disabled={disabled || seatCount === snapshot.seats.length} onClick={() => send({ type: 'setSeatCount', value: seatCount })}>设置人数</button>
      {TIME_FIELDS.map(field => <Field key={field.key} label={field.label + '（秒）'}><input aria-label={field.label} type="number" min={field.min} max={field.max} defaultValue={snapshot.times[field.key]} onBlur={event => {
        const value = Number(event.target.value);
        if (value !== snapshot.times[field.key]) send({ type: 'time', key: field.key, value });
      }} disabled={disabled} /></Field>)}
      <p>已入座 {snapshot.seats.filter(seat => seat.playerId).length}/{snapshot.seats.length}。角色将在开局时随机分发。</p>
      {onOpenMembers && snapshot.seats.some(seat => !seat.playerId) && <p className="muted">你可以先入座，再到<button type="button" className="text-button" onClick={onOpenMembers}>房间成员</button>添加 AI 玩家。</p>}
      <DeliveryDelayField value={snapshot.deliveryDelay} disabled={disabled} send={send} onDirty={setDelayDirty} />
    </>}
    <AiSpeechField value={snapshot.aiSpeech} editable={editable} disabled={disabled} send={send} onDirty={setSpeechDirty} />
    {editable && <button className="button button--primary" disabled={disabled || delayDirty || speechDirty || !snapshot.canStartGame} onClick={() => send({ type: 'distribute' })}>开始对局</button>}
  </section></div>;
}
