import { ArrowRight, BookOpen, Bot, Settings } from 'lucide-react';
import { RoomEntrySteps } from '../../../shared/ui/RoomEntrySteps';
import type { RoomSnapshot } from '../model';
import type { SendCommand } from '../panels/types';

export function StorytellerChoice({ snapshot, send, settings }: { snapshot: RoomSnapshot; send: SendCommand; settings?: () => void }) {
  const blocked = snapshot.network.connection !== 'connected' || snapshot.network.busy;
  return <main className="account-main identity-page storyteller-choice-page">
    <div className="center-heading">
      {snapshot.isRoomHost && <RoomEntrySteps flow="create" current="storyteller" />}
      <h1>{snapshot.isRoomHost ? '选择本局说书人' : '等待房主选择说书人'}</h1>
      <p>{snapshot.isRoomHost ? '房间已创建，选择由谁主持，开局前随时可以更改。' : '房主正在选择自己说书或 AI 主持，选择完成后即可入座。'}</p>
    </div>
    {snapshot.isRoomHost && <>
      <div className="identity-cards">
        <button type="button" aria-label="我来说书" className="identity-card identity-card--storyteller" disabled={blocked} onClick={() => send({ type: 'chooseStoryteller', key: 'human' })}>
          <div className="identity-card__art" aria-hidden="true"><BookOpen size={83} strokeWidth={.85} /></div>
          <h2>我来说书</h2>
          <p>主持对局，配置角色并掌管魔典。</p>
          <span className="identity-card__action">以说书人身份准备<ArrowRight size={20} /></span>
        </button>
        <button type="button" aria-label="使用 AI 说书人" className="identity-card identity-card--player" disabled={blocked} onClick={() => send({ type: 'chooseStoryteller', key: 'ai' })}>
          <div className="identity-card__art" aria-hidden="true"><Bot size={83} strokeWidth={.85} /></div>
          <h2>使用 AI 说书人</h2>
          <p>AI 负责裁决与推进，选择后可自行入座或观战。</p>
          <span className="identity-card__action">以玩家身份准备<ArrowRight size={20} /></span>
        </button>
      </div>
      <div className="storyteller-choice-note">
        <p>AI 使用你的账号模型配置，并将裁决所需的对局信息发送至模型服务。</p>
        {settings && <button type="button" className="text-button" onClick={settings}><Settings size={16} />前往模型设置</button>}
      </div>
    </>}
    {snapshot.network.error && <p className="storyteller-choice-error" role="alert">{snapshot.network.error}</p>}
  </main>;
}
