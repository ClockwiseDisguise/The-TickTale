import { useCopy } from '../../shared/i18n';
import { ArrowLeft, ArrowRight, Bot, Compass, ScrollText, ShieldCheck, Trophy, Users } from 'lucide-react';
import { useReleaseVersion, VersionLink } from '../notices/Notices';
import './about.css';

const features = [
  { icon: Users, title: '真人同桌', body: '创建房间并分享邀请链接，朋友填个昵称就能以游客身份同桌游玩。' },
  { icon: Bot, title: 'AI 驱动', body: '可由 AI 担任说书人或补齐空位，一人也能体验完整对局，亦支持全 AI 推演。' },
  { icon: Compass, title: '钟楼百科', body: '随时查阅角色能力与规则细则，开局前快速熟悉剧本。' },
  { icon: Trophy, title: '对局记录', body: '个人主页自动保存对局回顾与数据统计，好友间可互相查阅战绩。' },
];

const steps = [
  { title: '入座', body: '凭邀请链接、二维码或六位房号加入。房主可设置密钥，也可发出免密邀请。' },
  { title: '选择主持', body: '房主可亲自担任说书人，配置好剧本后分发身份。登录账号的房主还可选择 AI 主持。' },
  { title: '敲响钟声', body: '从首夜起依次行动、发言、提名与投票，直至分出胜负。' },
];

const principles = [
  { icon: ShieldCheck, title: '视野严格隔离', body: '每位玩家仅能看到公开信息与自身视角内容，说书人魔典独立可见。' },
  { icon: ScrollText, title: '规则统一结算', body: '夜晚顺序、醉酒中毒与投票计票均按规则自动结算，减少人工疏漏。' },
  { icon: Users, title: '状态清晰可查', body: '当前阶段、操作结果与连接状态实时呈现，对局进程一目了然。' },
];

export function AboutPage({ onBack, onWelcome }: { onBack: () => void; onWelcome?: () => void }) {
  const { t, label } = useCopy();
  const version = useReleaseVersion();
  return <main className="account-main about-page">
    <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />{t('返回上一页')}</button>
    <header className="about-hero">
      <div className="about-hero__art" aria-hidden="true"><img src="/art/clocktower-poster.webp" alt="" /></div>
      <div className="about-hero__copy">
        <span className="eyebrow">ABOUT US</span>
        <h1>{t('关于 The TickTale')}</h1>
        <p className="about-hero__lead">{t('面向中文玩家的《血染钟楼》线上对局平台。无论好友同桌还是 AI 主持，皆可在此完成一场完整的昼夜推理。')}</p>
        <p className="about-hero__note">{t('钟声之下，真假难辨。')}</p>
      </div>
      <VersionLink about />
    </header>

    <section className="about-section about-intro">
      <p>{t('善意藏于谎言，真相隐于夜色。')}</p>
      <p>{t('The TickTale 由 Clockwise Disguise 团队开发，是一款运行于浏览器的血染钟楼线上平台。它将筹备、夜晚行动、白天提名投票与终局复盘整合于同一界面，让玩家专注推理，说书人更从容地主持对局。')}</p>
    </section>

    <section className="about-section" aria-labelledby="about-features-heading">
      <div className="about-section__heading">
        <span className="eyebrow">WHAT AWAITS</span>
        <h2 id="about-features-heading">{t('核心功能')}</h2>
      </div>
      <div className="about-features">
        {features.map(({ icon: Icon, title, body }) => <article className="about-feature" key={title}>
          <span className="about-feature__icon"><Icon size={22} strokeWidth={1.6} aria-hidden="true" /></span>
          <div><h3>{label(title)}</h3><p>{label(body)}</p></div>
        </article>)}
      </div>
    </section>

    <section className="about-section" aria-labelledby="about-steps-heading">
      <div className="about-section__heading">
        <span className="eyebrow">HOW IT BEGINS</span>
        <h2 id="about-steps-heading">{t('从敲门到钟响')}</h2>
      </div>
      <ol className="about-steps">
        {steps.map(step => <li key={step.title}><h3>{label(step.title)}</h3><p>{label(step.body)}</p></li>)}
      </ol>
    </section>

    {onWelcome && <section className="about-section about-guide">
      <div>
        <span className="eyebrow">NEW ARRIVALS</span>
        <h2>{t('第一次来钟楼？')}</h2>
        <p>{t('通过简短向导熟悉桌面布局与基础规则。')}</p>
      </div>
      <button type="button" className="button button--secondary" onClick={onWelcome}>{t('打开新手向导')}<ArrowRight size={16} /></button>
    </section>}

    <section className="about-section about-principles" aria-labelledby="about-principles-heading">
      <div className="about-section__heading">
        <span className="eyebrow">AT THE TABLE</span>
        <h2 id="about-principles-heading">{t('对局体验保障')}</h2>
      </div>
      <ul>
        {principles.map(({ icon: Icon, title, body }) => <li key={title}>
          <Icon size={18} strokeWidth={1.6} aria-hidden="true" />
          <p><strong>{label(title)}</strong><br />{label(body)}</p>
        </li>)}
      </ul>
    </section>

    <footer className="about-credits">
      <p>{t('The TickTale 是非官方作品，与《血染钟楼》（Blood on the Clocktower）的出版方 The Pandemonium Institute 无隶属关系；角色名称与规则灵感归原作者所有。')}</p>
      <p>{t('本站用于学习与娱乐，请支持正版游戏。')}</p>
      <span>The TickTale · v{version}</span>
    </footer>
  </main>;
}
