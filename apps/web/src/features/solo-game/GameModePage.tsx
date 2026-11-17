import { ArrowLeft, ArrowRight, Bot, Users } from 'lucide-react';

export function GameModePage({ onBack, onSoloGame, onMultiplayer }: { onBack(): void; onSoloGame(): void; onMultiplayer(): void }) {
  return <main className="account-main identity-page">
    <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回大厅</button>
    <div className="center-heading"><h1>选择你的对局方式</h1><p>独自入座与 AI 推理，或邀请同伴一起走进小镇。</p></div>
    <div className="identity-cards">
      <button type="button" aria-label="单人对局" className="identity-card identity-card--storyteller" onClick={onSoloGame}>
        <div className="identity-card__art" aria-hidden="true"><Bot size={83} strokeWidth={.85} /><span className="identity-orbit" /></div>
        <h2>单人对局</h2><p>你是一名玩家，AI 与你同桌推理</p>
        <ul><li>以自己的身份入座，保留角色秘密</li><li>AI 扮演其他玩家，并担任说书人</li><li>使用账号中的 AI 模型，随时返回继续</li></ul>
        <span className="identity-card__action">入座今夜的小镇<ArrowRight size={20} /></span>
      </button>
      <button type="button" aria-label="多人联机" className="identity-card identity-card--player" onClick={onMultiplayer}>
        <div className="identity-card__art" aria-hidden="true"><Users size={83} strokeWidth={.85} /><span className="identity-orbit" /></div>
        <h2>多人联机</h2><p>与同伴相聚，一起演绎钟楼故事</p>
        <ul><li>创建新房间，邀请同伴入座</li><li>使用房号与密钥加入已有房间</li><li>由真人或 AI 说书人主持对局</li></ul>
        <span className="identity-card__action">创建或加入房间<ArrowRight size={20} /></span>
      </button>
    </div>
  </main>;
}
