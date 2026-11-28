import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CATEGORY_NAMES, type Role } from '../../../shared/roles/catalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import type { Faction, Seat } from '../model';

const CARD_BACK = '/card-back/1.webp';
const CARD_RATIO = 698 / 404;

type Phase = 'dealing' | 'ready' | 'flipped' | 'closing';

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;

/** Deal clockwise starting from the player after the viewer. */
function orderAroundSelf(seats: readonly Seat[], selfSeatId?: string) {
  const dealt = seats.filter(seat => seat.playerId && seat.id !== selfSeatId).sort((a, b) => a.number - b.number);
  const self = seats.find(seat => seat.id === selfSeatId);
  if (!self) return dealt;
  return [...dealt.filter(seat => seat.number > self.number), ...dealt.filter(seat => seat.number < self.number)];
}

export function DealCards({ role, faction, selfSeatId, seats, onDone }: {
  role: Role; faction?: Faction; selfSeatId?: string; seats: readonly Seat[]; onDone(): void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const selfRef = useRef<HTMLButtonElement>(null);
  const continueRef = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  const [armed, setArmed] = useState(false);
  const [phase, setPhase] = useState<Phase>('dealing');
  const others = seats.filter(seat => seat.playerId && seat.id !== selfSeatId);

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    const scene = sceneRef.current;
    if (!dialog || !scene) return;
    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = 'hidden';
    if (!dialog.open) dialog.showModal();
    const animations: Animation[] = [];
    let frame = 0;
    let cancelled = false;

    const start = async () => {
      const image = new Image();
      image.src = CARD_BACK;
      try { await image.decode(); } catch { /* fly with the undecoded art rather than stall */ }
      if (cancelled) return;
      const viewport = { width: window.innerWidth, height: window.innerHeight };
      const center = { x: viewport.width / 2, y: viewport.height / 2 };
      const targets = new Map<string, DOMRect>();
      document.querySelectorAll<HTMLElement>('.game-box--static [data-seat-id]').forEach(element => {
        const rect = element.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0 && element.dataset.seatId) targets.set(element.dataset.seatId, rect);
      });
      const ringRect = document.querySelector<HTMLElement>('.game-box--static .seat-ring')?.getBoundingClientRect();
      let origin = center;
      if (ringRect && ringRect.width > 0) {
        const point = { x: ringRect.left + ringRect.width / 2, y: ringRect.top + ringRect.height / 2 };
        if (point.x > 0 && point.x < viewport.width && point.y > 0 && point.y < viewport.height) origin = point;
      }
      scene.style.opacity = '1';

      const deck = scene.querySelector<HTMLElement>('.deal-deck');
      if (deck?.animate) {
        deck.style.left = `${origin.x}px`;
        deck.style.top = `${origin.y}px`;
        animations.push(deck.animate([
          { opacity: 0, transform: 'translate(-50%,-50%) scale(.8)' },
          { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: .2 },
          { opacity: 1, transform: 'translate(-50%,-50%) scale(1)', offset: .55 },
          { opacity: 0, transform: 'translate(-50%,-50%) scale(.92)' },
        ], { duration: 900, easing: 'ease-out', fill: 'both' }));
      }

      const selfCard = selfRef.current;
      if (selfCard?.animate) {
        const rest = selfCard.getBoundingClientRect();
        const dx = origin.x - (rest.left + rest.width / 2);
        const dy = origin.y - (rest.top + rest.height / 2);
        const animation = selfCard.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(.48) rotate(-8deg)`, opacity: 0 },
          { opacity: 1, offset: .16 },
          { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
        ], { duration: 640, delay: 140, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' });
        animations.push(animation);
        void animation.finished.then(() => {
          if (cancelled) return;
          setArmed(true);
          setPhase('ready');
          selfCard.focus({ preventScroll: true });
        }, () => undefined);
      } else {
        setArmed(true);
        setPhase('ready');
      }

      const elements = new Map<string, HTMLElement>();
      scene.querySelectorAll<HTMLElement>('.deal-card--other').forEach(element => {
        if (element.dataset.dealSeat) elements.set(element.dataset.dealSeat, element);
      });
      const ordered = orderAroundSelf(seats, selfSeatId);
      const stagger = Math.min(70, 700 / Math.max(1, ordered.length));
      ordered.forEach((seat, index) => {
        const element = elements.get(seat.id);
        if (!element) return;
        const rect = targets.get(seat.id);
        if (!rect || !element.animate) { element.style.display = 'none'; return; }
        const width = rect.width * .92;
        const height = width * CARD_RATIO;
        const targetX = rect.left + rect.width / 2;
        const targetY = rect.top + rect.height / 2;
        element.style.width = `${width}px`;
        element.style.height = `${height}px`;
        element.style.left = `${targetX - width / 2}px`;
        element.style.top = `${targetY - height / 2}px`;
        const dx = origin.x - targetX;
        const dy = origin.y - targetY;
        animations.push(element.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(.55) rotate(-6deg)`, opacity: 0 },
          { opacity: 1, offset: .14 },
          { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
        ], { duration: 900, delay: 200 + index * stagger, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' }));
      });
    };

    if (reducedMotion()) {
      scene.classList.add('deal-scene--reduced');
      frame = requestAnimationFrame(() => {
        scene.style.opacity = '1';
        setArmed(true);
        setPhase('ready');
        selfRef.current?.focus({ preventScroll: true });
      });
    } else {
      void start();
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      animations.forEach(animation => animation.cancel());
      root.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    if (phase === 'flipped') continueRef.current?.focus({ preventScroll: true });
  }, [phase]);

  function close() {
    if (closed.current) return;
    closed.current = true;
    setPhase('closing');
    const dialog = dialogRef.current;
    const scene = sceneRef.current;
    const finish = () => {
      if (dialog?.open) dialog.close();
      onDone();
    };
    if (!scene || !scene.animate || reducedMotion()) { finish(); return; }
    const otherCards = Array.from(scene.querySelectorAll<HTMLElement>('.deal-card--other'))
      .filter(element => element.style.display !== 'none');
    const fadeScene = () => {
      scene.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 180, easing: 'ease-out', fill: 'forwards' })
        .finished.then(finish, finish);
    };
    if (otherCards.length === 0) { fadeScene(); return; }
    void Promise.all(otherCards.map(element =>
      element.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 300, easing: 'ease-out', fill: 'forwards' }).finished.catch(() => undefined),
    )).then(fadeScene);
  }

  return <dialog ref={dialogRef} className="deal-layer" aria-label="分发身份牌"
    onCancel={event => { event.preventDefault(); if (phase === 'flipped') close(); }}>
    <div ref={sceneRef} className="deal-scene" style={{ opacity: 0 }}
      onClick={event => { if (event.target === event.currentTarget && phase === 'flipped') close(); }}>
      <div className="deal-deck" aria-hidden="true">
        {[0, 1, 2].map(index => <span key={index} className="deal-deck__card">
          <img src={CARD_BACK} alt="" draggable={false} />
        </span>)}
      </div>
      {others.map(seat => <span key={seat.id} className="deal-card deal-card--other" data-deal-seat={seat.id} aria-hidden="true">
        <span className="deal-card__face deal-card__back"><img src={CARD_BACK} alt="" draggable={false} /></span>
      </span>)}
      <div className="deal-self">
        <button ref={selfRef} type="button" className={`deal-card deal-card--self${phase === 'flipped' || phase === 'closing' ? ' is-flipped' : ''}`}
          disabled={!armed} aria-label={phase === 'flipped' || phase === 'closing' ? `你的身份：${role.name}` : '翻开你的身份牌'}
          onClick={() => { if (armed && phase === 'ready') setPhase('flipped'); }}>
          <span className="deal-card__inner">
            <span className="deal-card__face deal-card__back"><img src={CARD_BACK} alt="" draggable={false} /></span>
            <span className="deal-card__face deal-card__front" aria-hidden={phase !== 'flipped' && phase !== 'closing'}>
              <RoleIcon role={role} size={96} />
              <span className="deal-front__name">{role.name}</span>
              <span className={`deal-front__meta deal-front__meta--${faction === 'evil' ? 'evil' : 'good'}`}>
                {faction === 'evil' ? '邪恶阵营' : '善良阵营'} · {CATEGORY_NAMES[role.category]}
              </span>
            </span>
          </span>
        </button>
        <p className="deal-hint" role="status">
          {phase === 'dealing' ? '正在分发身份牌…' : phase === 'ready' ? '点击翻开你的身份牌' : ''}
        </p>
        {phase === 'flipped' && <button ref={continueRef} type="button" className="button button--primary deal-continue" onClick={close}>继续</button>}
      </div>
    </div>
  </dialog>;
}
