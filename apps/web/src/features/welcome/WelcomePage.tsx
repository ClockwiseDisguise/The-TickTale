import { useCopy } from '../../shared/i18n';
import { LanguageSelect } from '../../shared/ui/LanguageSelect';
import { Prologue } from './Prologue';
import { useEffect, useMemo, useRef, useState } from 'react';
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
import { prefersReducedMotion } from '../../shared/motionPreference';
import './welcome.css';
import './welcome-tour.css';

export type WelcomeStep = 'origin' | 'table' | 'night' | 'personalize' | 'company' | 'ready';

const ORDER: WelcomeStep[] = ['origin', 'table', 'night', 'personalize', 'company', 'ready'];

/** 舞台聊天要显示当前气泡主题；目录请求只在进入这一步时发生。 */
function StagePreview({ profile, panel }: { profile: UserProfile; panel: TourPanel }) {
  const themes = useBubbleThemes();
  const theme = profile.bubbleThemeId ? themes?.get(profile.bubbleThemeId) : undefined;
  return <TourStage profile={profile} panel={panel} theme={theme} />;
}

export function WelcomePage({ profile, transport, onUpdate, notify, onStay, onBack, locked = false }: {
  profile: UserProfile; transport: ProfileTransport; onUpdate(profile: UserProfile): void; notify: Notify;
  onStay(): void; onBack(): void;
  locked?: boolean;
}) {
  const { tour, spots, common } = useCopy();
  const tableSpots = useMemo<readonly Spot[]>(() => [
    { id: 'seats', target: 'seats', panel: 'role', ...spots.seats },
    { id: 'tabs', target: 'tabs', panel: 'role', ...spots.tabs },
    { id: 'role', target: 'role', panel: 'role', ...spots.role },
    { id: 'vote', target: 'vote', panel: 'vote', ...spots.vote },
    { id: 'chat', target: 'chat', panel: 'chat', ...spots.chat },
    { id: 'logs', target: 'logs', panel: 'logs', ...spots.logs },
  ], [spots]);

  const nightRules = [
    { icon: SunMoon, ...spots.cycle },
    { icon: Vote, ...spots.voting },
    { icon: Skull, ...spots.afterDeath },
    { icon: Compass, ...spots.trust },
    { icon: BookMarked, ...spots.victory },
  ];
  const lobbies: readonly { view: LobbyView; title: string; body: string; image: string }[] = [
    { view: '2d', title: tour.classic, body: tour.classicText, image: '/compact/lobby2d.webp' },
    { view: '3d', title: tour.stars, body: tour.starsText, image: '/compact/lobby3d.webp' },
  ];
  const [step, setStep] = useState<WelcomeStep>('origin');
  const [spotIndex, setSpotIndex] = useState(0);
  const [nightStage, setNightStage] = useState<NightStage>('dusk');
  const layoutRef = useRef<HTMLDivElement>(null);
  const firstRender = useRef(true);
  const index = ORDER.indexOf(step);
  const prev = index > 0 ? ORDER[index - 1] : undefined;
  const next = index < ORDER.length - 1 ? ORDER[index + 1] : undefined;
  const spot = tableSpots[Math.min(spotIndex, tableSpots.length - 1)]!;

  useEffect(() => { if (step === 'table') setSpotIndex(0); }, [step]);
  useEffect(() => { if (step === 'night') setNightStage('dusk'); }, [step]);
  useEffect(() => {
    if (firstRender.current) { firstRender.current = false; return; }
    if (layoutRef.current) layoutRef.current.scrollTop = 0;
    const reduce = prefersReducedMotion();
    window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
    if (step === 'table') return;
    window.requestAnimationFrame(() => layoutRef.current?.querySelector<HTMLElement>('.welcome-panel__title')?.focus({ preventScroll: true }));
  }, [step]);

  function panel() {
    switch (step) {
      case 'origin': return <Prologue onEnter={() => setStep('table')} />;
      case 'table': return <section className="welcome-panel welcome-table-step">
        <div className="welcome-table-step__heading">
          <p className="eyebrow">THE TABLE</p>
          <h1 tabIndex={-1} className="welcome-panel__title">{tour.table}</h1>
        </div>
        <StagePreview profile={profile} panel={spot.panel} />
        <Spotlight rootRef={layoutRef} spots={tableSpots} index={spotIndex} onIndex={setSpotIndex}
          onNextStep={() => setStep('night')} onPrevStep={() => setStep('origin')} onSkip={locked ? undefined : onStay} />
      </section>;
      case 'night': return <section className="welcome-panel">
        <p className="eyebrow">NIGHT AND DAY</p>
        <h1 tabIndex={-1} className="welcome-panel__title">{tour.nightHeading}</h1>
        <div className="welcome-night__body">
          <div className="welcome-night__frame">
            <FirstNightScene stage={nightStage} onAdvance={setNightStage} />
          </div>
          <div className="welcome-rules">
            {nightRules.map(({ icon: Icon, title, body }) => <article className="welcome-rule" key={title}>
              <span className="welcome-rule__icon"><Icon size={22} strokeWidth={1.6} aria-hidden="true" /></span>
              <div><h2>{title}</h2><p>{body}</p></div>
            </article>)}
          </div>
        </div>
      </section>;
      case 'personalize': return <PersonalizeStep profile={profile} transport={transport} onUpdate={onUpdate} notify={notify} />;
      case 'company': return <section className="welcome-panel">
        <p className="eyebrow">TOGETHER</p>
        <h1 tabIndex={-1} className="welcome-panel__title">{tour.company}</h1>
        <p className="welcome-panel__lead">{tour.companyIntro}</p>
        <div className="welcome-modes">
          <article className="welcome-mode">
            <span className="welcome-rule__icon"><UsersRound size={22} strokeWidth={1.6} aria-hidden="true" /></span>
            <div><h2>{tour.friends}</h2><p>{tour.friendsDetail}</p></div>
          </article>
          <article className="welcome-mode">
            <span className="welcome-rule__icon"><Bot size={22} strokeWidth={1.6} aria-hidden="true" /></span>
            <div><h2>{tour.ai}</h2><p>{tour.aiDetail}</p></div>
          </article>
          <article className="welcome-mode">
            <span className="welcome-rule__icon"><BookOpen size={22} strokeWidth={1.6} aria-hidden="true" /></span>
            <div><h2>{tour.wiki}</h2><p>{tour.wikiDetail}</p></div>
          </article>
        </div>
      </section>;
      case 'ready': return <section className="welcome-panel">
        <p className="eyebrow">READY</p>
        <h1 tabIndex={-1} className="welcome-panel__title">{tour.readyHeading}</h1>
        <p className="welcome-panel__lead">{tour.readyIntro}</p>
        <div className="welcome-ready__checks">
          <p><Medal size={16} aria-hidden="true" />{tour.winCheck}</p>
          <p><Compass size={16} aria-hidden="true" />{tour.voteCheck}</p>
          <p><UserRound size={16} aria-hidden="true" />{tour.settingsCheck}</p>
        </div>
        <div className="welcome-lobbies">
          {lobbies.map(card => <button key={card.view} type="button" className="welcome-lobby" style={{ backgroundImage: `url(${card.image})` }}
            onClick={() => { setLobbyView(card.view); onStay(); }}>
            <span className="welcome-lobby__title">{card.title}</span>
            <span className="welcome-lobby__note">{card.body}</span>
            <span className="welcome-lobby__cta">{tour.lobby}<ArrowRight size={16} /></span>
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
      <LanguageSelect />
      {!locked && <button type="button" className="back-link" onClick={onBack}><ArrowLeft size={16} />{common.back}</button>}
      {index > 0 && <div className="welcome-chrome__right">
        <span className="welcome-chrome__step-name" aria-hidden="true">{tour[step]}</span>
        <ol className="welcome-progress" aria-label={tour.progress}>
          {ORDER.map((id, i) => <li key={id}
            className={`welcome-progress__step${i === index ? ' is-current' : ''}${i < index ? ' is-done' : ''}`}
            aria-current={i === index ? 'step' : undefined}
            aria-label={tour.step(i + 1, tour[id])}>
            <span className="welcome-progress__tick" aria-hidden="true">{String(i + 1).padStart(2, '0')}</span>
          </li>)}
        </ol>
      </div>}
    </div>
    <p className="sr-only" role="status" aria-live="polite">{tour.status(index + 1, ORDER.length, tour[step])}</p>
    <div className={`welcome-layout welcome-layout--${step}`} key={step} ref={layoutRef}>
      <div className="welcome-step">
        {panel()}
        {middle && <nav className="welcome-panel__nav" aria-label={tour.controls}>
          {prev && <button type="button" className="button button--small back-button" onClick={() => setStep(prev)}><ArrowLeft size={15} />{tour.prev}</button>}
          {next && <button type="button" className="button button--primary button--small" onClick={() => setStep(next)}>{tour.next}<ArrowRight size={15} /></button>}
          {!locked && <button type="button" className="text-button welcome-panel__skip" onClick={onStay}>{tour.skip}</button>}
        </nav>}
      </div>
    </div>
  </main>;
}
