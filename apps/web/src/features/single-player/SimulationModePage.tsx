import { ArrowLeft, ArrowRight, BookOpen, Bot, ShieldCheck } from 'lucide-react';
import type { SimulationMode } from '@ticktale/protocol';

export function SimulationModePage({ onBack, onSelect }: { onBack(): void; onSelect(mode: SimulationMode): void }) {
  return <main className="account-main identity-page">
    <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回大厅</button>
    <div className="center-heading"><h1>选择你的模拟方式</h1><p>自由掌控整场故事，或让 AI 执掌魔典，由你演绎所有玩家。</p></div>
    <div className="identity-cards">
      <button type="button" aria-label="自由模拟" className="identity-card identity-card--storyteller" onClick={() => onSelect('manual')}>
        <div className="identity-card__art" aria-hidden="true"><BookOpen size={83} strokeWidth={.85} /><span className="identity-orbit" /></div>
        <h2>自由模拟</h2><p>你担任说书人，也操控每一名玩家</p>
        <ul><li>配置角色与魔典，亲自处理裁决</li><li>切换所有身份，演练行动与投票</li><li>自主推进昼夜，熟悉完整规则</li></ul>
        <span className="identity-card__action">掌控整场故事<ArrowRight size={20} /></span>
      </button>
      <button type="button" aria-label="AI说书" className="identity-card identity-card--player" onClick={() => onSelect('ai-storyteller')}>
        <div className="identity-card__art" aria-hidden="true"><Bot size={83} strokeWidth={.85} /><span className="identity-orbit" /></div>
        <h2>AI说书</h2><p>AI 担任说书人，你操控所有玩家</p>
        <ul><li>AI 随机分发角色，主持并处理裁决</li><li>切换玩家，完成行动、发言与投票</li><li>使用你在账号设置中保存的 AI 模型</li></ul>
        <span className="identity-card__action">与 AI 一同开场<ArrowRight size={20} /></span>
      </button>
    </div>
    <p className="identity-note"><ShieldCheck size={15} />两种模式分别保留对局，模拟不计入正式战绩。</p>
  </main>;
}
