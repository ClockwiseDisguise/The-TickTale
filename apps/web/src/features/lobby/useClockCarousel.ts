import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { RefObject } from 'react';
import { prefersReducedMotion, reduceMotion, REDUCED_MOTION_QUERY } from '../../shared/motionPreference';

const modulo = (value: number, count: number) => ((value % count) + count) % count;
const wrappedOffset = (value: number, count: number) => modulo(value + count / 2, count) - count / 2;

// Keep the responsive stride in CSS. Inherited per-frame variables would invalidate the card's entire subtree.
function positionCard(card: HTMLElement, offset: number) {
  const distance = Math.abs(offset);
  const style = card.style;
  style.transform = `translate3d(calc(${offset} * var(--stride)), ${distance * 20}px, ${distance * -110}px) rotateY(${offset * -17}deg) scale(${1 - distance * .08})`;
  style.opacity = String(Math.max(.22, 1 - distance * .45));
  style.filter = `blur(${distance * .7}px)`;
  const zIndex = String(10 - Math.round(distance * 3));
  if (style.zIndex !== zIndex) style.zIndex = zIndex;
}

/** One RAF: direct tracking during drags, damped settling, no per-frame React renders. */
export function useClockCarousel(count: number, root: RefObject<HTMLElement | null>, compact: boolean, enabled = true) {
  const [station, setStation] = useState(1);
  const position = useRef(1);
  const target = useRef(1);
  const stationRef = useRef(1);
  const frame = useRef(0);
  const lastTime = useRef(0);
  const idle = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const reduced = useRef(false);
  const followingPointer = useRef(false);
  const wasEnabled = useRef(enabled);
  const hand = useRef({ angle: 0, velocity: 0 });
  const dialDirection = useRef(1);
  const cards = useRef<HTMLElement[]>([]);
  const dial = useRef<HTMLElement | null>(null);
  const rotor = useRef<HTMLElement | null>(null);
  const needle = useRef<SVGSVGElement | null>(null);
  const navigation = useRef<{ marker: HTMLElement | null; centers: number[]; cycle: number; startIndex: number }>({ marker: null, centers: [], cycle: 0, startIndex: 0 });

  const paint = useCallback((value: number, remeasure = false) => {
    const element = root.current;
    if (!element) return;
    const direction = dialDirection.current;
    if (needle.current) needle.current.style.transform = `rotate(calc(var(--hand-bearing) + ${direction * hand.current.angle}deg))`;
    // The hand can still be settling after the cards have stopped.
    if (!remeasure && value === position.current) return;
    position.current = value;
    // The signed-out dial rests at zero. Keep the carousel ready on Play (slot 1).
    const dialPosition = enabled ? value : 0;
    element.dataset.position = String(dialPosition);
    if (rotor.current) rotor.current.style.transform = `rotate(${direction * dialPosition * 30}deg)`;
    cards.current.forEach((card, index) => positionCard(card, wrappedOffset(index - value, count)));
    const { marker, centers, cycle, startIndex } = navigation.current;
    if (marker && centers.length === count) {
      // Navigation starts at the second mounted card (play); the mounted cycle starts at index 0.
      const phase = modulo(value - startIndex, count);
      const from = Math.floor(phase);
      const next = (from + 1) % count;
      const start = centers[from]!;
      const end = centers[next]! + (next === 0 ? cycle : 0);
      marker.style.transform = `translate3d(${start + (end - start) * (phase - from)}px, 0, 0)`;
    }
    const next = Math.round(value);
    if (next !== stationRef.current) { stationRef.current = next; setStation(next); }
  }, [count, enabled, root]);

  const finishEntrance = useCallback(() => {
    const element = root.current;
    if (element && element.dataset.contentEntered !== 'true') element.dataset.contentEntered = 'true';
    const clock = dial.current;
    if (clock && clock.dataset.entered !== 'true') clock.dataset.entered = 'true';
    if (clock?.dataset.loginTurn) delete clock.dataset.loginTurn;
  }, [root]);
  const stopAnimation = useCallback(() => {
    if (!frame.current) return;
    cancelAnimationFrame(frame.current);
    frame.current = 0;
    rotor.current?.removeAttribute('data-rotating');
  }, []);
  const animate = useCallback(() => {
    if (reduced.current) { hand.current = { angle: 0, velocity: 0 }; paint(target.current); return; }
    if (frame.current) return;
    rotor.current?.toggleAttribute('data-rotating', true);
    lastTime.current = 0;
    const tick = (time: number) => {
      const dt = lastTime.current ? Math.min(40, time - lastTime.current) : 16;
      lastTime.current = time;
      const difference = target.current - position.current;
      const positionSettled = Math.abs(difference) < .0004;
      // A restrained mechanical response: wind slightly with input, then return to the exact marker.
      const desiredAngle = positionSettled ? 0 : Math.max(-1.25, Math.min(1.25, difference * 4));
      const seconds = dt / 1000;
      hand.current.velocity += ((desiredAngle - hand.current.angle) * 240 - hand.current.velocity * 20) * seconds;
      hand.current.angle += hand.current.velocity * seconds;
      if (positionSettled && Math.abs(hand.current.angle) < .003 && Math.abs(hand.current.velocity) < .03) {
        hand.current = { angle: 0, velocity: 0 };
        paint(target.current); stopAnimation(); return;
      }
      paint(followingPointer.current || positionSettled ? target.current : position.current + difference * (1 - Math.exp(-dt / 85)));
      frame.current = requestAnimationFrame(tick);
    };
    frame.current = requestAnimationFrame(tick);
  }, [paint, stopAnimation]);

  const moveTo = useCallback((value: number) => {
    finishEntrance();
    clearTimeout(idle.current); idle.current = undefined;
    target.current = value;
    animate();
  }, [animate, finishEntrance]);
  const select = useCallback((index: number) => {
    moveTo(target.current + wrappedOffset(index - target.current, count));
  }, [count, moveTo]);
  const step = useCallback((direction: number) => moveTo(Math.round(target.current) + direction), [moveTo]);

  // Only a mounted login screen becoming interactive triggers the two turns.
  // A restored session, a resize and ordinary lobby navigation leave the hand alone.
  useLayoutEffect(() => {
    const clock = root.current?.querySelector<HTMLElement>('.clock-dial') ?? null;
    dial.current = clock;
    if (clock && !wasEnabled.current && enabled && !document.hidden && !reduced.current) {
      clock.dataset.entered = 'true';
      clock.dataset.loginTurn = 'true';
    }
    wasEnabled.current = enabled;
    return () => { if (clock) delete clock.dataset.loginTurn; };
  }, [enabled, root]);

  useLayoutEffect(() => {
    // Advancing moves the top of the mobile dial left, the desktop dial's left edge up.
    dialDirection.current = compact ? -1 : 1;
    rotor.current = root.current?.querySelector<HTMLElement>('.clock-dial__rotor') ?? null;
    needle.current = root.current?.querySelector<SVGSVGElement>('.clock-dial__hand') ?? null;
    if (!enabled) {
      target.current = position.current = 1;
      hand.current = { angle: 0, velocity: 0 };
    }
    cards.current = Array.from(root.current?.querySelectorAll<HTMLElement>('[data-clock-card]') ?? []);
    const list = root.current?.querySelector<HTMLElement>('[data-clock-navigation]');
    const marker = list?.querySelector<HTMLElement>('[data-clock-indicator]') ?? null;
    const tabs = Array.from(list?.querySelectorAll<HTMLElement>('[role="tab"]') ?? []);
    const measure = () => {
      const bounds = tabs.map(tab => ({ left: tab.offsetLeft, width: tab.offsetWidth }));
      const first = bounds[0], last = bounds.at(-1);
      const gap = bounds[1] && first ? Math.max(0, bounds[1].left - first.left - first.width) : 0;
      const cycle = first && last ? last.left + last.width - first.left + gap : 0;
      navigation.current = { marker, cycle, startIndex: Number(tabs[0]?.dataset.clockIndex ?? 0), centers: bounds.map(tab => tab.left + tab.width / 2 - (marker?.offsetWidth ?? 0) / 2) };
      if (marker) {
        marker.style.setProperty('--clock-rail-cycle', `${cycle}px`);
        marker.style.opacity = bounds.some(tab => tab.width > 0) ? '1' : '0';
      }
      paint(position.current, true);
    };
    measure();
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (list) observer?.observe(list);
    tabs.forEach(tab => observer?.observe(tab));
    document.fonts?.addEventListener('loadingdone', measure);
    window.addEventListener('resize', measure);
    return () => {
      observer?.disconnect();
      document.fonts?.removeEventListener('loadingdone', measure);
      window.removeEventListener('resize', measure);
      navigation.current = { marker: null, centers: [], cycle: 0, startIndex: 0 };
    };
  }, [compact, enabled, paint, root]);
  useEffect(() => {
    const media = window.matchMedia?.(REDUCED_MOTION_QUERY);
    const change = () => {
      reduced.current = prefersReducedMotion();
      if (reduced.current) {
        if (dial.current) delete dial.current.dataset.loginTurn;
        stopAnimation();
        hand.current = { angle: 0, velocity: 0 };
        target.current = Math.round(target.current); paint(target.current);
      }
    };
    change(); media?.addEventListener('change', change);
    const unsubscribe = reduceMotion.subscribe(change);
    return () => { media?.removeEventListener('change', change); unsubscribe(); };
  }, [paint, stopAnimation]);

  useEffect(() => {
    const element = root.current;
    if (!element || !enabled) return;
    let origin = target.current;
    let dragging = false;
    let suppressClick = false;
    const settle = () => {
      followingPointer.current = false;
      idle.current = undefined;
      let nearest = Math.round(target.current);
      // Deliberate input reaches the adjacent station, even when grabbed between stations.
      if (nearest === Math.round(origin) && Math.abs(target.current - origin) > .12) {
        nearest = target.current > origin ? Math.floor(origin) + 1 : Math.ceil(origin) - 1;
      }
      target.current = nearest; animate();
    };
    const push = (delta: number, sensitivity = 520, direct = false) => {
      // Internal settling after a native page scroll must not consume the entrance.
      if (delta) finishEntrance();
      if (direct && !followingPointer.current) {
        // Grabbing an easing carousel starts at its visible position, not its old destination.
        origin = target.current = position.current;
        followingPointer.current = true;
      }
      target.current += delta / sensitivity;
      animate();
    };
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const source = event.target instanceof Element ? event.target : null;
      const horizontal = Math.abs(event.deltaX) > Math.abs(event.deltaY);
      if (!horizontal && element.scrollHeight > window.innerHeight - 60 && source?.closest('.clock-lobby__welcome, .clock-resume, .clock-lobby__footer')) return;
      if (window.innerWidth <= 900 && !source?.closest('[data-clock-gesture]')) return;
      // Vertical swipes over the mobile cards keep ordinary page navigation available.
      if (window.innerWidth <= 900 && !horizontal && source?.closest('.clock-deck')) return;
      event.preventDefault();
      if (idle.current === undefined) origin = target.current;
      clearTimeout(idle.current);
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? element.clientHeight : 1;
      push(Math.max(-520, Math.min(520, (horizontal ? event.deltaX : event.deltaY) * unit)));
      idle.current = setTimeout(settle, 170);
    };
    let touch: { id: number; x: number; y: number; axis: 'x' | 'y' | null; clock: boolean } | null = null;
    const start = (event: TouchEvent) => {
      const source = event.target instanceof Element ? event.target : null;
      if (event.touches.length !== 1 || !source?.closest('[data-clock-gesture]')) { if (touch) settle(); touch = null; return; }
      clearTimeout(idle.current); idle.current = undefined;
      origin = target.current;
      const first = event.touches[0]!;
      touch = { id: first.identifier, x: first.clientX, y: first.clientY, axis: null, clock: !!source.closest('.clock-stage') };
    };
    const drag = (event: TouchEvent) => {
      if (!touch || event.touches.length !== 1) { if (touch) settle(); touch = null; return; }
      const next = event.touches[0]!;
      if (next.identifier !== touch.id) return;
      const dx = touch.x - next.clientX;
      const dy = touch.y - next.clientY;
      if (!touch.axis && Math.max(Math.abs(dx), Math.abs(dy)) > 6) touch.axis = Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (!touch.axis || (touch.axis === 'y' && !touch.clock)) return;
      event.preventDefault();
      push(touch.axis === 'x' ? dx : dy, 300, true);
      touch.x = next.clientX; touch.y = next.clientY;
    };
    const end = () => { if (touch) { touch = null; settle(); } };
    let mouseX = 0;
    let mouseStart = 0;
    const mouseDown = (event: PointerEvent) => {
      if (event.pointerType !== 'mouse' || event.button !== 0) return;
      suppressClick = false;
      const source = event.target instanceof Element ? event.target : null;
      if (!source?.closest('.clock-deck') || source.closest('button')) return;
      origin = target.current = position.current;
      followingPointer.current = true;
      mouseX = event.clientX; mouseStart = event.clientX; dragging = true;
      clearTimeout(idle.current); idle.current = undefined;
      // Keep an ordinary click targeted at the card; main capture would swallow it.
      (source.closest<HTMLElement>('[data-clock-card]') ?? element).setPointerCapture(event.pointerId);
    };
    const mouseMove = (event: PointerEvent) => {
      if (!dragging) return;
      const delta = mouseX - event.clientX;
      if (Math.abs(mouseStart - event.clientX) > 6) suppressClick = true;
      push(delta, 420, true); mouseX = event.clientX;
    };
    const mouseUp = (event: PointerEvent) => { if (dragging) { dragging = false; settle(); } if (event.type === 'pointercancel') suppressClick = false; };
    const click = (event: MouseEvent) => { if (suppressClick) { event.preventDefault(); event.stopPropagation(); suppressClick = false; } };
    element.addEventListener('wheel', wheel, { passive: false });
    element.addEventListener('touchstart', start, { passive: true });
    element.addEventListener('touchmove', drag, { passive: false });
    element.addEventListener('touchend', end);
    element.addEventListener('touchcancel', end);
    element.addEventListener('pointerdown', mouseDown);
    element.addEventListener('pointermove', mouseMove);
    element.addEventListener('pointerup', mouseUp);
    element.addEventListener('pointercancel', mouseUp);
    element.addEventListener('click', click, true);
    return () => {
      followingPointer.current = false;
      stopAnimation(); clearTimeout(idle.current);
      element.removeEventListener('wheel', wheel);
      element.removeEventListener('touchstart', start);
      element.removeEventListener('touchmove', drag);
      element.removeEventListener('touchend', end);
      element.removeEventListener('touchcancel', end);
      element.removeEventListener('pointerdown', mouseDown);
      element.removeEventListener('pointermove', mouseMove);
      element.removeEventListener('pointerup', mouseUp);
      element.removeEventListener('pointercancel', mouseUp);
      element.removeEventListener('click', click, true);
    };
  }, [animate, enabled, finishEntrance, root, stopAnimation]);
  return { selected: modulo(station, count), station, select, step };
}
