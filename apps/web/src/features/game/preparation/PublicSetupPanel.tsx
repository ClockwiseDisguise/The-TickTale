import { useState } from 'react';
import { SCRIPTS, scriptById } from '../../../shared/roles/catalog';
import type { RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';
import { SeatCountField } from './SeatCountField';
import { TimeSettings } from './TimeSettings';

export function PublicSetupPanel({ snapshot, send, onOpenMembers }: { snapshot: RoomSnapshot; send: SendCommand; onOpenMembers?(): void }) {
  const [delayDirty, setDelayDirty] = useState(false);
  const disabled = snapshot.network.connection !== 'connected' || snapshot.network.busy;
  const failed = snapshot.storytellerControl?.status === 'failed';
  const editable = snapshot.isRoomHost && snapshot.phase === 'setup' && !snapshot.rolesDealt;
  const selectedScriptId = scriptById(snapshot.scriptId)?.id;
  return <div className="game-panel-body"><section className="game-stack" aria-label="AI 主持与公开设置">
    <h2>AI 说书人{failed ? ' · 主持暂停' : ''}</h2>
    {failed && <p role="status">模型处理失败，原行动仍保留。{snapshot.isRoomHost && <button className="button button--secondary" disabled={disabled} onClick={() => send({ type: 'retryStoryteller' })}>重试 AI 主持</button>}</p>}
    {editable ? <>
      <section className="game-section"><h3>选择剧本</h3>
        <div className="script-choices" role="group" aria-label="公开剧本">
          {SCRIPTS.map(script => {
            const selected = selectedScriptId === script.id;
            const available = script.roles.every(role => snapshot.network.enabledRoleIds.includes(role));
            return <button key={script.id} type="button" className={`script-choice${selected ? ' is-selected' : ''}`}
              aria-pressed={selected} disabled={disabled || selected || !available} onClick={() => send({ type: 'script', id: script.id })}>
              <img src={script.icon} alt="" /><strong>{script.name}</strong>
            </button>;
          })}
        </div>
      </section>
      <section className="game-section"><h3>座位与角色</h3>
        <SeatCountField count={snapshot.seats.length} min={5} max={15} disabled={disabled} send={send} label="玩家人数" confirmLabel="设置人数" />
      </section>
      <TimeSettings snapshot={snapshot} send={send} disabled={() => disabled} delayDisabled={disabled} delayDirty={delayDirty} onDelayDirty={setDelayDirty} />
      <section className="setup-readiness">
        <h3>开场检查</h3>
        <p>已入座 {snapshot.seats.filter(seat => seat.playerId).length}/{snapshot.seats.length}。角色将在开局时随机分发。</p>
        {onOpenMembers && snapshot.seats.some(seat => !seat.playerId) && <p className="muted">你可以先入座，再到<button type="button" className="text-button" onClick={onOpenMembers}>房间成员</button>添加 AI 玩家。</p>}
        <button className="button button--primary button--wide" disabled={disabled || delayDirty || !snapshot.canStartGame} onClick={() => send({ type: 'distribute' })}>开始对局</button>
      </section>
    </> : <p>裁决结果随机延迟 {snapshot.deliveryDelay.minSeconds}–{snapshot.deliveryDelay.maxSeconds} 秒</p>}
  </section></div>;
}
