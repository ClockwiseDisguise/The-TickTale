import type { RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';

export function StorytellerChoice({ snapshot, send, settings }: { snapshot: RoomSnapshot; send: SendCommand; settings?: () => void }) {
  const blocked = snapshot.network.connection !== 'connected' || snapshot.network.busy;
  return <main className="account-main"><section className="panel game-stack" style={{ padding: '2rem', maxWidth: 720, margin: '2rem auto' }}>
    <h1>{snapshot.isRoomHost ? '选择本局说书人' : '等待房主选择说书人'}</h1>
    {snapshot.isRoomHost && <>
      <button className="button button--primary" disabled={blocked} onClick={() => send({ type: 'chooseStoryteller', key: 'human' })}>我来说书</button>
      <p>主持对局，配置角色并掌管魔典。</p>
      <button className="button button--secondary" disabled={blocked} onClick={() => send({ type: 'chooseStoryteller', key: 'ai' })}>使用 AI 说书人</button>
      <p>你将作为玩家自动入座。AI 使用你的账号模型配置，裁决时会将必要的对局信息发送到该模型服务。</p>
      {settings && <button className="text-button" onClick={settings}>前往模型设置</button>}
    </>}
    {snapshot.network.error && <p role="alert">{snapshot.network.error}</p>}
  </section></main>;
}
