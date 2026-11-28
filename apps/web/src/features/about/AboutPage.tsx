import { ArrowLeft, ArrowRight, BookOpen, Bot, ScrollText, ShieldCheck, Trophy, Users } from 'lucide-react';
import './about.css';

const VERSION = 'v0.1';

const features = [
  { icon: Users, title: '真人同桌', body: '喊上你的好友，创建房间并分享房号与密钥，与朋友围坐在同一张桌旁，在昼夜交替中分辨出敌与友。' },
  { icon: Bot, title: 'AI 驱动', body: '把主持交给 AI，或补齐 AI 席位，一个人也能演练一场完整的对局。甚至支持说书人和玩家全部是 AI！' },
  { icon: BookOpen, title: '钟楼百科', body: '随时查阅角色能力与规则说明，在入座前读懂今夜的剧本。' },
  { icon: Trophy, title: '故事留痕', body: '个人主页保存已记录的对局与统计，好友之间可以互访彼此的故事。' },
];

const steps = [
  { title: '入座', body: '创建房间并设置密钥，或凭六位房号与密钥加入同伴的房间。' },
  { title: '选择主持', body: '房主可以亲自司掌魔典，也可以把说书交给 AI，再分配每个人的身份。' },
  { title: '敲响钟声', body: '从第一夜开始行动、发言、提名与投票，直到故事落幕。' },
];

const principles = [
  { icon: ShieldCheck, title: '信息权限先于视觉隐藏', body: '每位玩家只会收到公开信息与本人认知范围内的信息，说书人的视野单独授权。' },
  { icon: ScrollText, title: '规则由服务端裁定', body: '页面仅负责呈现结果，不自行改写规则。' },
  { icon: Users, title: '状态清楚可见', body: '操作结果、禁用原因与连接状态都会明确告知，不让沉默代替反馈。' },
];

export function AboutPage({ onBack, onWelcome }: { onBack: () => void; onWelcome?: () => void }) {
  return <main className="account-main about-page">
    <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回大厅</button>
    <header className="about-hero">
      <div className="about-hero__art" aria-hidden="true"><img src="/art/clocktower-poster.webp" alt="" /></div>
      <div className="about-hero__copy">
        <span className="eyebrow">ABOUT US</span>
        <h1>关于 The TickTale</h1>
        <p className="about-hero__lead">一座为《血染钟楼》玩家点亮的在线钟楼。真人同桌，或请 AI 执掌说书人的魔典，在谎言与推理之间走完一场完整的故事。</p>
        <p className="about-hero__note">每个故事，都有另一面。</p>
      </div>
      <span className="about-hero__version">{VERSION}</span>
    </header>

    <section className="about-section about-intro">
      <p>善意藏于谎言，真相隐于夜色。</p>
      <p>The TickTale 是一个在浏览器中运行的社交推理游戏，由 Clockwise Disguise 团队倾情奉献。它把准备、夜晚行动、白天提名与投票、终局复盘组织成一张工作台，让玩家不必离开页面、说书人不必记忆复杂的规则、AI 辅助参与，就能完成一整局游戏。</p>
    </section>

    <section className="about-section" aria-labelledby="about-features-heading">
      <div className="about-section__heading">
        <span className="eyebrow">WHAT AWAITS</span>
        <h2 id="about-features-heading">钟楼为你准备了什么</h2>
      </div>
      <div className="about-features">
        {features.map(({ icon: Icon, title, body }) => <article className="about-feature" key={title}>
          <span className="about-feature__icon"><Icon size={22} strokeWidth={1.6} aria-hidden="true" /></span>
          <div><h3>{title}</h3><p>{body}</p></div>
        </article>)}
      </div>
    </section>

    <section className="about-section" aria-labelledby="about-steps-heading">
      <div className="about-section__heading">
        <span className="eyebrow">HOW IT BEGINS</span>
        <h2 id="about-steps-heading">从敲门到钟响</h2>
      </div>
      <ol className="about-steps">
        {steps.map(step => <li key={step.title}><h3>{step.title}</h3><p>{step.body}</p></li>)}
      </ol>
    </section>

    {onWelcome && <section className="about-section about-guide">
      <div>
        <span className="eyebrow">NEW ARRIVALS</span>
        <h2>第一次来钟楼？</h2>
        <p>用一份向导走完入座流程，再读懂桌边的基础规则。</p>
      </div>
      <button type="button" className="button button--secondary" onClick={onWelcome}>打开新手向导<ArrowRight size={16} /></button>
    </section>}

    <section className="about-section about-principles" aria-labelledby="about-principles-heading">
      <div className="about-section__heading">
        <span className="eyebrow">AT THE TABLE</span>
        <h2 id="about-principles-heading">我们如何守住这张桌子</h2>
      </div>
      <ul>
        {principles.map(({ icon: Icon, title, body }) => <li key={title}>
          <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
          <p><strong>{title}</strong><br />{body}</p>
        </li>)}
      </ul>
    </section>

    <footer className="about-credits">
      <p>The TickTale 是非官方作品，与《血染钟楼》（Blood on the Clocktower）的出版方 The Pandemonium Institute 无隶属关系；角色名称与规则灵感归原作者所有。</p>
      <p>本站用于学习与娱乐，请支持正版游戏。</p>
      <span>The TickTale · {VERSION}</span>
    </footer>
  </main>;
}