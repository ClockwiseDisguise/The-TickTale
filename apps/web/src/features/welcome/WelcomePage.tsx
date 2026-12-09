import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Bot, Compass, SunMoon, Medal, Skull, BookMarked, UserRound, UsersRound, Vote } from 'lucide-react';
import { FirstNightScene, type NightStage } from './FirstNightScene';
import { useBubbleThemes } from '../account/useBubbleThemes';
import type { ProfileTransport } from '../account/profileTransport';
import type { UserProfile } from '../../shared/types';
import type { Notify } from '../../shared/ui/useToast';
import { PersonalizeStep } from './PersonalizeStep';
import { Spotlight, type Spot } from './Spotlight';
import { TourStage, type TourPanel } from './TourStage';
import { setLobbyView, type LobbyView } from '../lobby/lobbyView';
import './welcome.css';
import './welcome-tour.css';

export type WelcomeStep = 'origin' | 'table' | 'night' | 'personalize' | 'company' | 'ready';

const ORDER: WelcomeStep[] = ['origin', 'table', 'night', 'personalize', 'company', 'ready'];
const STEP_NAMES: Record<WelcomeStep, string> = {
  origin: '序章',
  table: '读懂这张桌子',
  night: '昼夜交替',
  personalize: '你的模样',
  company: '一起入座',
  ready: '准备出发',
};

const SPOTS: readonly Spot[] = [
  { id: 'seats', target: 'seats', panel: 'role', title: '圆桌与座位', body: '每局游戏适合 5–15 人游玩，人数不足时可由 AI 补齐。座位以环形或列表排布，环坐身旁的既可能是同伴，也可能是敌人。' },
  { id: 'tabs', target: 'tabs', panel: 'role', title: '右侧页签', body: '「我的角色」显示身份与夜晚行动卡，「提名投票」发起提名与举手，「聊天室」有公聊、私聊与邪恶方小群，「全局日志」按时间记录公开事件与你的能力，「公开声明」在白天公开使用角色能力。' },
  { id: 'role', target: 'role', panel: 'role', title: '我的角色', body: '你只会看到自己的角色与能力，身份不会公开。入夜后，这里会出现只属于你的行动卡。' },
  { id: 'vote', target: 'vote', panel: 'vote', title: '提名与投票', body: '进入白天后，在「提名投票」页签发起提名，存活玩家顺时针逐座举手，面板上会显示本轮票数与待处决最低票数。死者可在这里勾选使用自己唯一的死亡票。' },
  { id: 'chat', target: 'chat', panel: 'chat', title: '聊天', body: '大群聊（公聊）全员可见，另有私聊与邪恶方小群。是否存活不影响发言。你发出的每条消息都会带上自己选择的头像框和气泡主题。' },
  { id: 'logs', target: 'logs', panel: 'logs', title: '日志', body: '夜晚行动与公开事件都会留下记录。终局之后，完整真相可以在这里复盘。' },
];

const NIGHT_RULES = [
  { icon: SunMoon, title: '白昼与黑夜', body: '夜晚角色秘密行动，白天所有人公开交谈、提名与投票。' },
  { icon: Vote, title: '提名与投票', body: '每个白天，存活玩家至多发起 1 次提名，每名玩家至多被提名 1 次；赞成票达到存活人数的一半（向上取整）且严格多于今天此前的最高票，才会被处决；平票则今天无人被处决。' },
  { icon: Skull, title: '死亡不是退场', body: '死者失去提名权与常规能力，但仍可全程发言，并保留整局唯一 1 次死亡票。' },
  { icon: Compass, title: '信息未必为真', body: '能力可能被干扰，身份可能被伪装。倾听、试探与说服，往往比手上的信息更关键。' },
  { icon: BookMarked, title: '胜负如何决定', body: '善良方处决恶魔即获胜；存活玩家降至 2 人时邪恶获胜；特殊角色技能可能改写结局。' },
];

/** 舞台聊天要显示当前气泡主题；目录请求只在进入这一步时发生。 */
function StagePreview({ profile, panel }: { profile: UserProfile; panel: TourPanel }) {
  const themes = useBubbleThemes();
  const theme = profile.bubbleThemeId ? themes?.get(profile.bubbleThemeId) : undefined;
  return <TourStage profile={profile} panel={panel} theme={theme} />;
}

/** 背景图暂用现有素材占位，之后换成两张大厅的真实截图。 */
const LOBBY_CARDS: readonly { view: LobbyView; title: string; body: string; image: string }[] = [
  { view: '2d', title: '经典大厅', body: '钟盘卡片式布局，房间与入口一目了然。', image: '/art/clocktower-poster.webp' },
  { view: '3d', title: '星空大厅', body: '入口随星环排布的沉浸式大厅。', image: '/lobby3d/space-purple-dream.webp' },
];

/** locked：首次进入（未读完教程）的强制向导，除走完最后一步外不提供任何出口。 */
export function WelcomePage({ profile, transport, onUpdate, notify, onStay, onBack, locked = false }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
  onStay(): void; onBack(): void;
  locked?: boolean;
}) {
  const [step, setStep] = useState<WelcomeStep>('origin');
  const [spotIndex, setSpotIndex] = useState(0);
  const [nightStage, setNightStage] = useState<NightStage>('dusk');
  const layoutRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  const index = ORDER.indexOf(step);
  const prev = index > 0 ? ORDER[index - 1] : undefined;
  const next = index < ORDER.length - 1 ? ORDER[index + 1] : undefined;
  const spot = SPOTS[Math.min(spotIndex, SPOTS.length - 1)]!;

  useEffect(() => { if (step === 'table') setSpotIndex(0); }, [step]);
  useEffect(() => { if (step === 'night') setNightStage('dusk'); }, [step]);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    if (layoutRef.current) layoutRef.current.scrollTop = 0;
    const reduce = typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    if (step === 'table') return;
    window.requestAnimationFrame(() => layoutRef.current?.querySelector<HTMLElement>('.welcome-panel__title')?.focus({ preventScroll: true }));
  }, [step]);

  function panel() {
    switch (step) {
      case 'origin': return <section className="welcome-panel welcome-origin">
        <p className="eyebrow">BLOOD ON THE CLOCKTOWER</p>
        <h1 tabIndex={-1} className="welcome-panel__title welcome-panel__title--hero">欢迎来到钟楼。</h1>
        <p className="welcome-panel__lead">《血染钟楼》是一款围绕身份、信息与推理展开的阵营桌游。众人围坐圆桌，1 名说书人掌握全局，其余玩家秘密扮演镇民、外来者、爪牙或恶魔。</p>
        <p className="welcome-panel__lead">夜晚角色暗中行动，白天众人公开讨论、提名与投票。死亡并不会令你退场，收到的信息也未必为真——倾听、试探与判断缺一不可。</p>
        <ul className="welcome-tags" aria-label="游戏信息">
          <li>5–15 人</li><li>1 名说书人</li><li>约 30–60 分钟</li>
        </ul>
        <p className="welcome-arrival__note">钟声将响，静候入座。</p>
        <div className="welcome-panel__actions">
          <button type="button" className="button button--primary" onClick={() => setStep('table')}>开始向导<ArrowRight size={17} /></button>
          {!locked && <button type="button" className="button button--ghost" onClick={onStay}>进入大厅</button>}
        </div>
      </section>;
      case 'table': return <section className="welcome-panel welcome-table-step">
        <div className="welcome-table-step__heading">
          <p className="eyebrow">THE TABLE</p>
          <h1 tabIndex={-1} className="welcome-panel__title">读懂这张桌子</h1>
        </div>
        <StagePreview profile={profile} panel={spot.panel} />
        <Spotlight rootRef={layoutRef} spots={SPOTS} index={spotIndex} onIndex={setSpotIndex}
          onNextStep={() => setStep('night')} onPrevStep={() => setStep('origin')} onSkip={locked ? undefined : onStay} />
      </section>;
      case 'night': return <section className="welcome-panel">
        <p className="eyebrow">NIGHT AND DAY</p>
        <h1 tabIndex={-1} className="welcome-panel__title">昼夜交替，钟声为界</h1>
        <p className="welcome-panel__lead">开局前先熟悉昼夜流转：钟声提示何时闭眼、何时天明；入夜后，轮到你时会收到专属行动卡。</p>
        <div className="welcome-night__body">
          <div className="welcome-night__frame">
            <FirstNightScene stage={nightStage} onAdvance={setNightStage} />
          </div>
          <div className="welcome-rules">
            {NIGHT_RULES.map(({ icon: Icon, title, body }) => <article className="welcome-rule" key={title}>
              <span className="welcome-rule__icon"><Icon size={22} strokeWidth={1.6} aria-hidden="true" /></span>
              <div><h2>{title}</h2><p>{body}</p></div>
            </article>)}
          </div>
        </div>
      </section>;
      case 'personalize': return <PersonalizeStep profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />;
      case 'company': return <section className="welcome-panel">
        <p className="eyebrow">TOGETHER</p>
        <h1 tabIndex={-1} className="welcome-panel__title">一起入座</h1>
        <p className="welcome-panel__lead">叫上好友同桌，或由 AI 陪你完成第一场对局。</p>
        <div className="welcome-modes">
          <article className="welcome-mode">
            <span className="welcome-rule__icon"><UsersRound size={22} strokeWidth={1.6} aria-hidden="true" /></span>
            <div><h2>好友</h2><p>添加好友、发出邀请，在房间列表里看看谁正有空入座。</p></div>
          </article>
          <article className="welcome-mode">
            <span className="welcome-rule__icon"><Bot size={22} strokeWidth={1.6} aria-hidden="true" /></span>
            <div><h2>AI 玩家与 AI 说书</h2><p>让 AI 扮演玩家或说书人，独自一人也能走完完整对局，适合用来熟悉规则。</p></div>
          </article>
          <article className="welcome-mode">
            <span className="welcome-rule__icon"><BookOpen size={22} strokeWidth={1.6} aria-hidden="true" /></span>
            <div><h2>钟楼 Wiki</h2><p>随时查阅角色能力与规则细则，入座前先熟悉剧本。</p></div>
          </article>
        </div>
      </section>;
      case 'ready': return <section className="welcome-panel">
        <p className="eyebrow">READY</p>
        <h1 tabIndex={-1} className="welcome-panel__title">钟楼已为你留好座位</h1>
        <p className="welcome-panel__lead">规则与界面已悉数了解，现在可以入座开启你的第一局。</p>
        <div className="welcome-ready__checks">
          <p><Medal size={16} aria-hidden="true" />了解善良与邪恶阵营的胜负条件</p>
          <p><Compass size={16} aria-hidden="true" />熟悉夜晚行动与白天提名投票流程</p>
          <p><UserRound size={16} aria-hidden="true" />可随时在设置中调整头像、气泡与看板娘</p>
        </div>
        <div className="welcome-lobbies">
          {LOBBY_CARDS.map(card => <button key={card.view} type="button" className="welcome-lobby" style={{ backgroundImage: `url(${card.image})` }}
            onClick={() => { setLobbyView(card.view); onStay(); }}>
            <span className="welcome-lobby__title">{card.title}</span>
            <span className="welcome-lobby__note">{card.body}</span>
            <span className="welcome-lobby__cta">进入大厅<ArrowRight size={16} /></span>
          </button>)}
        </div>
      </section>;
    }
  }

  const middle = step !== 'origin' && step !== 'table' && step !== 'ready';
  return <main className="welcome-page" data-step={step}>
    <div className="welcome-page__atmosphere" aria-hidden="true">
      <img className="welcome-page__art" src="/art/clocktower-poster.webp" alt="" />
      <div className="welcome-page__veil" />
      <div className="welcome-page__halo" />
      <div className="welcome-page__vignette" />
    </div>
    <div className="welcome-chrome">
      {!locked && <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />返回上一页</button>}
      {index > 0 && <div className="welcome-chrome__right">
        <span className="welcome-chrome__step-name" aria-hidden="true">{STEP_NAMES[step]}</span>
        <ol className="welcome-progress" aria-label="向导进度">
          {ORDER.map((id, i) => <li key={id}
            className={`welcome-progress__step${i === index ? ' is-current' : ''}${i < index ? ' is-done' : ''}`}
            aria-current={i === index ? 'step' : undefined}
            aria-label={`第 ${i + 1} 步：${STEP_NAMES[id]}`}>
            <span className="welcome-progress__tick" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
          </li>)}
        </ol>
      </div>}
    </div>
    <p className="sr-only" role="status" aria-live="polite">第 {index + 1} 步，共 {ORDER.length} 步：{STEP_NAMES[step]}</p>
    <div className={`welcome-layout welcome-layout--${step}`} key={step} ref={layoutRef}>
      <div className="welcome-step">
        {panel()}
        {middle && <nav className="welcome-panel__nav" aria-label="向导操作">
          {prev && <button type="button" className="button button--small back-button" onClick={() => setStep(prev)}><ArrowLeft size={15} />上一步</button>}
          {next && <button type="button" className="button button--primary button--small" onClick={() => setStep(next)}>下一步<ArrowRight size={15} /></button>}
          {!locked && <button type="button" className="text-button welcome-panel__skip" onClick={onStay}>跳过向导</button>}
        </nav>}
      </div>
    </div>
  </main>;
}
