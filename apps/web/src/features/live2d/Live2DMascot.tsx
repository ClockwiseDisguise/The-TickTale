import { useEffect, useRef, useState } from 'react';
import type { CSSProperties, PointerEvent as ReactPointerEvent } from 'react';
import type { L2D } from 'l2d';
import { startInteractions, type MascotConfig } from './interactions';
import { clampLayout, heightForWidth, readLayout, saveLayout, type Live2DLayout } from './layout';
import { getLive2DModelOption, type Live2DModelId } from './models';

interface DragState {
  pointerId: number;
  startX: number;
  startY: number;
  moved: boolean;
  origin: Live2DLayout;
}

interface ResizeState {
  pointerId: number;
  startX: number;
  origin: Live2DLayout;
}

function releaseModel(instance: L2D) {
  try {
    instance.destroy();
  } catch (error) {
    console.warn('Live2D mascot failed to clean up', error);
  }
}

export function Live2DMascot({ modelId }: { modelId: Live2DModelId }) {
  const model = getLive2DModelOption(modelId);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dockRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const interactions = useRef<ReturnType<typeof startInteractions> | null>(null);
  const resizeRef = useRef<ResizeState | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [layout, setLayout] = useState<Live2DLayout | null>(() => readLayout(model.aspect));

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    let disposed = false;
    let loaded = false;
    let instance: L2D | null = null;
    const controller = new AbortController();
    // l2d 的 load() 对部分失败只打日志不 reject，甚至可能永不结算，用超时兜底收掉加载态
    const watchdog = window.setTimeout(fail, 15000);
    function dispose() {
      disposed = true;
      controller.abort();
      interactions.current?.dispose();
      interactions.current = null;
      window.clearTimeout(watchdog);
      if (instance) releaseModel(instance);
      instance = null;
    }
    function fail() {
      if (disposed) return;
      dispose();
      setFailed(true);
    }

    void (async () => {
      try {
        const { init } = await import('l2d/dist/index.js');
        if (disposed) return;
        const live2d = init(canvas);
        instance = live2d;
        live2d.on('loaded', () => {
          // l2d 可能在网络请求结束后才创建渲染器，此时原组件可能已经退出。
          if (disposed) {
            releaseModel(live2d);
            return;
          }
          loaded = true;
          window.clearTimeout(watchdog);
          setReady(true);
          // l2d exposes filenames but not the exporter's hit-area commands.
          void fetch(model.path, { signal: controller.signal })
            .then(response => response.json() as Promise<MascotConfig>)
            .then(config => {
              if (!disposed) interactions.current = startInteractions(live2d, config);
            })
            .catch(error => {
              if (!disposed) console.warn('Live2D interactions unavailable', error);
            });
        });
        await live2d.load({ path: model.path, scale: model.scale });
        if (!loaded) fail();
      } catch (error) {
        if (disposed) return;
        console.warn('Live2D mascot failed to load', error);
        fail();
      }
    })();

    return dispose;
  }, [model]);

  useEffect(() => {
    if (failed) return;
    const handleResize = () => {
      setLayout(current => current ? clampLayout(current, window.innerWidth, window.innerHeight, model.aspect) : current);
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, [model.aspect, failed]);

  if (failed) return null;

  const materialize = (): Live2DLayout => {
    if (layout) return layout;
    const rect = dockRef.current?.getBoundingClientRect();
    if (!rect) return { left: 12, top: 12, width: 240 };
    return { left: rect.left, top: rect.top, width: rect.width };
  };

  const handlePointerDown = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (!ready || event.button !== 0 || resizeRef.current) return;
    const origin = materialize();
    setLayout(origin);
    dragRef.current = { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, origin, moved: false };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.preventDefault();
  };

  const handleResizeStart = (event: ReactPointerEvent<HTMLSpanElement>) => {
    if (!ready || event.button !== 0) return;
    const origin = materialize();
    setLayout(origin);
    resizeRef.current = { pointerId: event.pointerId, startX: event.clientX, origin };
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
    event.stopPropagation();
    event.preventDefault();
  };

  const handlePointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (drag && drag.pointerId === event.pointerId) {
      if (!drag.moved && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) return;
      drag.moved = true;
      const next = {
        ...drag.origin,
        left: drag.origin.left + event.clientX - drag.startX,
        top: drag.origin.top + event.clientY - drag.startY,
      };
      setLayout(clampLayout(next, window.innerWidth, window.innerHeight, model.aspect));
      return;
    }
    const resize = resizeRef.current;
    if (resize && resize.pointerId === event.pointerId) {
      const next = {
        ...resize.origin,
        width: resize.origin.width + event.clientX - resize.startX,
      };
      setLayout(clampLayout(next, window.innerWidth, window.innerHeight, model.aspect));
    }
  };

  const handlePointerEnd = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const resize = resizeRef.current;
    const origin = drag?.pointerId === event.pointerId ? drag.origin
      : resize?.pointerId === event.pointerId ? resize.origin
      : null;
    if (!origin) return;
    dragRef.current = null;
    resizeRef.current = null;
    setDragging(false);

    const rect = dockRef.current?.getBoundingClientRect();
    if (!rect) return;
    if (event.type === 'pointerup' && drag && !drag.moved && rect.width && rect.height
      && Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < 5) {
      interactions.current?.tap((event.clientX - rect.left) / rect.width, (event.clientY - rect.top) / rect.height);
      return;
    }
    const moved = Math.abs(rect.left - origin.left) > 0.5
      || Math.abs(rect.top - origin.top) > 0.5
      || Math.abs(rect.width - origin.width) > 0.5;
    if (moved) {
      saveLayout({ left: Math.round(rect.left), top: Math.round(rect.top), width: Math.round(rect.width) });
    }
  };

  const style = {
    '--live2d-aspect': String(model.aspect),
    ...(layout
      ? {
          left: `${layout.left}px`,
          top: `${layout.top}px`,
          width: `${layout.width}px`,
          height: `${heightForWidth(layout.width, model.aspect)}px`,
        }
      : {}),
  } as CSSProperties;

  return <div
    ref={dockRef}
    className="live2d-dock"
    data-live2d-ready={ready ? 'true' : 'false'}
    data-dragging={dragging ? 'true' : 'false'}
    style={style}
    aria-hidden="true"
    onPointerDown={handlePointerDown}
    onPointerMove={handlePointerMove}
    onPointerUp={handlePointerEnd}
    onPointerCancel={handlePointerEnd}
  >
    {!ready && <span className="live2d-dock__loading" />}
    <canvas ref={canvasRef} className="live2d-dock__canvas" />
    <span className="live2d-dock__resize" onPointerDown={handleResizeStart} />
  </div>;
}
