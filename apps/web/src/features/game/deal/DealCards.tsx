import { useCopy } from '../../../shared/i18n';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ROOM_CATEGORY_NAMES, type RoomRole } from '../../../shared/roles/roomCatalog';
import { RoleIcon } from '../../../shared/roles/RoleIcon';
import { BUILT_IN_CARD_BACK, BUILT_IN_CARD_BACK_SIZE } from '../../../shared/cardBack';
import { useCardBacks } from '../../account/useCardBacks';
import type { Faction, Seat } from '../model';
import { prefersReducedMotion } from '../../../shared/motionPreference';

// Keep in sync with the .deal-card__inner transform transition in deal.css.
const FLIP_MS = 560;

type CardBackArt = { url: string; width: number; height: number };

type Phase = 'dealing' | 'ready' | 'lifting' | 'flipping' | 'flipped' | 'closing';

const reducedMotion = prefersReducedMotion;

/** Deal clockwise starting from the player after the viewer, with the viewer last. */
function orderAroundSelf(seats: readonly Seat[], selfSeatId?: string) {
  const dealt = seats.filter(seat => seat.playerId && seat.id !== selfSeatId).sort((a, b) => a.number - b.number);
  const self = seats.find(seat => seat.id === selfSeatId);
  if (!self) return dealt;
  return [...dealt.filter(seat => seat.number > self.number), ...dealt.filter(seat => seat.number < self.number), self];
}

export function DealCards({ role, faction, selfSeatId, seats, guest, onDone, pass }: {
  role: RoomRole; faction?: Faction; selfSeatId?: string; seats: readonly Seat[]; guest?: boolean; onDone(): void; pass?: string;
}) {
  const { t } = useCopy();
  const cardBacks = useCardBacks(!guest);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const sceneRef = useRef<HTMLDivElement>(null);
  const selfRef = useRef<HTMLButtonElement>(null);
  const closed = useRef(false);
  const seatRest = useRef<{ dx: number; dy: number; scale: number } | null>(null);
  const flipTimer = useRef(0);
  const [phase, setPhase] = useState<Phase>('dealing');
  const [flipped, setFlipped] = useState(false);
  const others = seats.filter(seat => seat.playerId && seat.id !== selfSeatId);
  const side = faction === 'evil' ? 'evil' : 'good';
  // 入房时冻结的卡背 id：被停用的素材仍按冻结 id 显示，只有 id 缺失或素材已删除才回落内置。
  const backFor = (seat?: Seat): CardBackArt => {
    const card = seat?.cardBackId ? cardBacks?.get(seat.cardBackId) : undefined;
    return card ?? { url: BUILT_IN_CARD_BACK, ...BUILT_IN_CARD_BACK_SIZE };
  };
  const ordered = orderAroundSelf(seats, selfSeatId);
  const selfBack = backFor(seats.find(seat => seat.id === selfSeatId));
  // 牌堆是全员牌的叠放：最上层是下一张要发出的牌，不足三张时循环。
  const deckArt = (index: number) => backFor(ordered[index % Math.max(1, ordered.length)]);
  const deckTop = deckArt(0), deckMiddle = deckArt(1), deckBottom = deckArt(2);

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
      const urls = [...new Set([selfBack.url, ...others.map(seat => backFor(seat).url)])];
      await Promise.all(urls.map(async url => {
        const image = new Image();
        image.src = url;
        try { await image.decode(); } catch { /* fly with the undecoded art rather than stall */ }
      }));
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

      const elements = new Map<string, HTMLElement>();
      scene.querySelectorAll<HTMLElement>('.deal-card--other').forEach(element => {
        if (element.dataset.dealSeat) elements.set(element.dataset.dealSeat, element);
      });

      const dealt = ordered.filter(seat => seat.id !== selfSeatId);
      const stagger = Math.min(70, 700 / Math.max(1, dealt.length));
      const pending: Promise<unknown>[] = [];

      dealt.forEach((seat, index) => {
        const element = elements.get(seat.id);
        if (!element) return;
        const rect = targets.get(seat.id);
        if (!rect || !element.animate) { element.style.display = 'none'; return; }
        const back = backFor(seat);
        const width = rect.width * .92;
        const height = width * back.height / back.width;
        const targetX = rect.left + rect.width / 2;
        const targetY = rect.top + rect.height / 2;
        element.style.width = `${width}px`;
        element.style.height = `${height}px`;
        element.style.left = `${targetX - width / 2}px`;
        element.style.top = `${targetY - height / 2}px`;
        const dx = origin.x - targetX;
        const dy = origin.y - targetY;
        const animation = element.animate([
          { transform: `translate(${dx}px, ${dy}px) scale(.55) rotate(-6deg)`, opacity: 0 },
          { opacity: 1, offset: .14 },
          { transform: 'translate(0,0) scale(1) rotate(0deg)', opacity: 1 },
        ], { duration: 900, delay: 200 + index * stagger, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
        animations.push(animation);
        pending.push(animation.finished.catch(() => undefined));
      });

      const selfCard = selfRef.current;
      const selfSeat = ordered.find(seat => seat.id === selfSeatId);
      const selfRect = selfSeat ? targets.get(selfSeat.id) : undefined;
      const rest = selfCard?.getBoundingClientRect();
      if (selfCard?.animate && selfRect && rest && rest.width > 0) {
        const restX = rest.left + rest.width / 2;
        const restY = rest.top + rest.height / 2;
        const seatX = selfRect.left + selfRect.width / 2;
        const seatY = selfRect.top + selfRect.height / 2;
        const scale = (selfRect.width * .92) / rest.width;
        const dx = seatX - restX;
        const dy = seatY - restY;
        seatRest.current = { dx, dy, scale };
        const animation = selfCard.animate([
          { transform: `translate(${origin.x - restX}px, ${origin.y - restY}px) scale(${scale * .9}) rotate(-6deg)`, opacity: 0 },
          { opacity: 1, offset: .14 },
          { transform: `translate(${dx}px, ${dy}px) scale(${scale}) rotate(0deg)`, opacity: 1 },
        ], { duration: 900, delay: 200 + dealt.length * stagger, easing: 'cubic-bezier(.2,.8,.2,1)', fill: 'both' });
        animations.push(animation);
        pending.push(animation.finished.catch(() => undefined));
      }

      if (pending.length === 0) setPhase('ready');
      else void Promise.all(pending).then(() => { if (!cancelled) setPhase('ready'); });
    };

    if (pass) {
      scene.style.opacity = '1';
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          setFlipped(true);
          setPhase('flipped');
        });
      });
    } else if (reducedMotion()) {
      scene.classList.add('deal-scene--reduced');
      frame = requestAnimationFrame(() => {
        scene.style.opacity = '1';
        setPhase('ready');
      });
    } else {
      void start();
    }

    return () => {
      cancelled = true;
      cancelAnimationFrame(frame);
      window.clearTimeout(flipTimer.current);
      animations.forEach(animation => animation.cancel());
      root.style.overflow = previousOverflow;
      if (dialog.open) dialog.close();
    };
  }, []);

  useEffect(() => {
    if (phase === 'ready') selfRef.current?.focus({ preventScroll: true });
  }, [phase]);

  function revealSelf() {
    if (phase !== 'ready') return;
    const selfCard = selfRef.current;
    const rest = seatRest.current;
    if (!selfCard || !rest || !selfCard.animate || reducedMotion()) {
      setFlipped(true);
      setPhase('flipped');
      return;
    }
    setPhase('lifting');
    const animation = selfCard.animate([
      { transform: `translate(${rest.dx}px, ${rest.dy}px) scale(${rest.scale}) rotate(0deg)` },
      { transform: 'translate(0, 0) scale(1) rotate(-4deg)', offset: .72 },
      { transform: 'translate(0, 0) scale(1) rotate(0deg)' },
    ], { duration: 560, easing: 'cubic-bezier(.16,1,.3,1)', fill: 'both' });
    void animation.finished.then(() => {
      if (closed.current) return;
      setFlipped(true);
      setPhase('flipping');
      flipTimer.current = window.setTimeout(() => {
        if (!closed.current) setPhase('flipped');
      }, FLIP_MS + 40);
    }, () => undefined);
  }

  function close() {
    if (closed.current) return;
    closed.current = true;
    if (pass) { onDone(); return; }
    window.clearTimeout(flipTimer.current);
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

  return <dialog ref={dialogRef} className={pass ? 'deal-layer live-flip' : 'deal-layer'} aria-label={t('分发身份牌')}
    onCancel={event => { event.preventDefault(); if (phase === 'flipped') close(); }}>
    <div ref={sceneRef} className="deal-scene" style={{ opacity: 0 }}
      onClick={() => {
        if (pass) return;
        if (phase === 'ready') revealSelf();
        else if (phase === 'flipped') close();
      }}>
      {!pass && <div className="deal-deck" aria-hidden="true" style={{ height: 'auto', aspectRatio: `${deckTop.width} / ${deckTop.height}` }}>
        <span className="deal-deck__card"><img src={deckBottom.url} alt="" draggable={false} /></span>
        <span className="deal-deck__card"><img src={deckMiddle.url} alt="" draggable={false} /></span>
        <span className="deal-deck__card"><img src={deckTop.url} alt="" draggable={false} /></span>
      </div>}
      {others.map(seat => <span key={seat.id} className="deal-card deal-card--other" data-deal-seat={seat.id} aria-hidden="true">
        <span className="deal-card__face deal-card__back"><img src={backFor(seat).url} alt="" draggable={false} /></span>
      </span>)}
      <div className="deal-self">
        {pass && <strong>{pass}</strong>}
        <button ref={selfRef} type="button" className={`deal-card deal-card--self${flipped ? ' is-flipped' : ''}`}
          onClick={pass && flipped ? close : undefined}
          style={{ aspectRatio: `${selfBack.width} / ${selfBack.height}` }}
          disabled={phase === 'dealing'} aria-label={flipped ? `你的身份：${role.name}` : '翻开你的身份牌'}>
          <span className="deal-card__inner">
            <span className="deal-card__face deal-card__back"><img src={selfBack.url} alt="" draggable={false} /></span>
            <span className={`deal-card__face deal-card__front deal-front--${side}`} aria-hidden={!flipped}>
              <span className="deal-front__frame" aria-hidden="true" />
              <span className="deal-front__body">
                <span className="deal-front__eyebrow">{t('你的身份')}</span>
                <span className="deal-front__crest">
                  <RoleIcon role={role} size={96} />
                </span>
                <span className="deal-front__name">{role.name}</span>
                <span className="deal-front__rule" aria-hidden="true"><span /><span /></span>
                <span className={`deal-front__meta deal-front__meta--${side}`}>
                  <span className="deal-front__side">{side === 'evil' ? t('邪恶阵营') : t('善良阵营')}</span>
                  <span className="deal-front__sep" aria-hidden="true" />
                  <span>{ROOM_CATEGORY_NAMES[role.category]}</span>
                </span>
                <span className="deal-front__mark" aria-hidden="true" />
              </span>
            </span>
          </span>
        </button>
        {pass ? <div className="live-description" aria-hidden={!flipped}>
          <p>{role.text}</p>
          <button type="button" className="button button--primary" onClick={close} disabled={!flipped}>我记住了，隐藏身份</button>
        </div> : <p className="deal-hint" role="status">
          {phase === 'dealing' ? '正在分发身份牌…' : phase === 'ready' ? '点击任意位置翻开身份牌' : phase === 'flipped' ? '点击任意位置关闭' : ''}
        </p>}
      </div>
    </div>
  </dialog>;
}
