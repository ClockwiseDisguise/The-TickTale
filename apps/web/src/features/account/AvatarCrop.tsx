import { useCopy } from '../../shared/i18n';
import { useEffect, useRef, useState } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { ImagePlus } from 'lucide-react';
import { Field } from '../../shared/ui/Field';
import { Modal } from '../../shared/ui/Modal';
import type { Notify } from '../../shared/ui/useToast';
import { AVATAR_SIZE, encodeAvatar } from './avatarImage';

type CropView = { zoom: number; left: number; top: number };
type ImageDims = { width: number; height: number };
type Point = { x: number; y: number };

const MIN_ZOOM = 1;
const MAX_ZOOM = 3;

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function clampView(view: CropView, dims: ImageDims): CropView {
  const size = Math.min(dims.width, dims.height) / view.zoom;
  return { zoom: view.zoom, left: clamp(view.left, 0, dims.width - size), top: clamp(view.top, 0, dims.height - size) };
}

export function AvatarCrop({ file, onClose, onSave, notify }: { file: File; onClose: () => void; onSave: (avatar: string) => Promise<void>; notify: Notify }) {
  const { look, common } = useCopy();
  const [view, setView] = useState<CropView>({ zoom: MIN_ZOOM, left: 0, top: 0 });
  const [dims, setDims] = useState<ImageDims | null>(null);
  const [saving, setSaving] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const source = useRef<HTMLImageElement | null>(null);
  const pointers = useRef(new Map<number, Point>());

  useEffect(() => { const url = URL.createObjectURL(file); const image = new Image(); image.onload = () => { source.current = image; const width = image.naturalWidth; const height = image.naturalHeight; const size = Math.min(width, height); setDims({ width, height }); setView({ zoom: MIN_ZOOM, left: (width - size) / 2, top: (height - size) / 2 }); }; image.onerror = () => { notify(look.readFailed, 'error'); onClose(); }; image.src = url; return () => { image.onload = null; image.onerror = null; URL.revokeObjectURL(url); }; }, [file]);

  useEffect(() => {
    const image = source.current;
    const context = canvas.current?.getContext('2d');
    if (!dims || !image || !context) return;
    const size = Math.min(dims.width, dims.height) / view.zoom;
    context.clearRect(0, 0, 384, 384);
    context.drawImage(image, view.left, view.top, size, size, 0, 0, 384, 384);
  }, [dims, view]);

  function toSourcePoint(prev: CropView, clientX: number, clientY: number, rect: DOMRect): Point {
    const size = Math.min(dims!.width, dims!.height) / prev.zoom;
    return {
      x: prev.left + (clientX - rect.left) / rect.width * size,
      y: prev.top + (clientY - rect.top) / rect.height * size,
    };
  }

  function zoomAt(prev: CropView, nextZoom: number, anchor: Point | null): CropView {
    if (!dims) return prev;
    const zoom = clamp(nextZoom, MIN_ZOOM, MAX_ZOOM);
    const base = Math.min(dims.width, dims.height);
    const oldSize = base / prev.zoom;
    const size = base / zoom;
    const ax = anchor ? anchor.x : prev.left + oldSize / 2;
    const ay = anchor ? anchor.y : prev.top + oldSize / 2;
    const relX = clamp((ax - prev.left) / oldSize, 0, 1);
    const relY = clamp((ay - prev.top) / oldSize, 0, 1);
    return clampView({ zoom, left: ax - relX * size, top: ay - relY * size }, dims);
  }

  useEffect(() => {
    const element = frame.current;
    if (!element || !dims) return;
    function onWheel(event: WheelEvent) {
      event.preventDefault();
      const rect = element!.getBoundingClientRect();
      setView(prev => zoomAt(prev, prev.zoom * Math.exp(-event.deltaY * 0.0015), toSourcePoint(prev, event.clientX, event.clientY, rect)));
    }
    element.addEventListener('wheel', onWheel, { passive: false });
    return () => element.removeEventListener('wheel', onWheel);
  }, [dims]);

  function onPointerDown(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dims || saving) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
  }

  function onPointerMove(event: ReactPointerEvent<HTMLDivElement>) {
    if (!dims || !pointers.current.has(event.pointerId)) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const before = new Map(pointers.current);
    pointers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pointers.current.size === 1) {
      const start = before.get(event.pointerId)!;
      const dx = event.clientX - start.x;
      const dy = event.clientY - start.y;
      setView(prev => {
        const size = Math.min(dims.width, dims.height) / prev.zoom;
        return clampView({ ...prev, left: prev.left - dx * size / rect.width, top: prev.top - dy * size / rect.height }, dims);
      });
      return;
    }
    if (pointers.current.size === 2) {
      const [entryA, entryB] = [...pointers.current.entries()];
      if (!entryA || !entryB) return;
      const [idA, a] = entryA;
      const [idB, b] = entryB;
      const pa = before.get(idA) ?? a;
      const pb = before.get(idB) ?? b;
      const oldDistance = Math.hypot(pa.x - pb.x, pa.y - pb.y);
      const distance = Math.hypot(a.x - b.x, a.y - b.y);
      if (oldDistance === 0) return;
      const oldMid: Point = { x: (pa.x + pb.x) / 2, y: (pa.y + pb.y) / 2 };
      const mid: Point = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      setView(prev => {
        const anchor = toSourcePoint(prev, oldMid.x, oldMid.y, rect);
        const zoom = clamp(prev.zoom * distance / oldDistance, MIN_ZOOM, MAX_ZOOM);
        const zoomed = zoomAt(prev, zoom, anchor);
        const size = Math.min(dims.width, dims.height) / zoomed.zoom;
        return clampView({ ...zoomed, left: zoomed.left - (mid.x - oldMid.x) * size / rect.width, top: zoomed.top - (mid.y - oldMid.y) * size / rect.height }, dims);
      });
    }
  }

  function onPointerEnd(event: ReactPointerEvent<HTMLDivElement>) {
    pointers.current.delete(event.pointerId);
  }

  async function save() {
    if (!canvas.current || !dims || saving) return;
    setSaving(true);
    try {
      const output = document.createElement('canvas');
      output.width = AVATAR_SIZE;
      output.height = AVATAR_SIZE;
      output.getContext('2d')!.drawImage(canvas.current, 0, 0, AVATAR_SIZE, AVATAR_SIZE);
      await onSave(encodeAvatar(output));
    } catch (failure) { notify(failure instanceof Error ? failure.message : look.uploadFailed, 'error'); } finally { setSaving(false); }
  }

  return <Modal title={look.crop} onClose={onClose} dismissible={!saving} footer={<><button type="button" className="button button--ghost" onClick={onClose} disabled={saving}>{common.cancel}</button><button type="button" className="button button--primary" onClick={() => void save()} disabled={!dims || saving}>{saving ? look.save : look.saveAvatar}</button></>}><p className="muted">{look.cropHint}</p><div ref={frame} className="avatar-crop-canvas" onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerEnd} onPointerCancel={onPointerEnd}>{!dims && <ImagePlus size={30} />}<canvas ref={canvas} width={384} height={384} aria-label={look.cropPreview} /></div><div className="crop-controls"><Field label={look.zoom}><input type="range" min={MIN_ZOOM} max={MAX_ZOOM} step="0.05" value={view.zoom} onChange={event => setView(prev => zoomAt(prev, Number(event.target.value), null))} /></Field></div><p className="stats-note">{look.compress}</p></Modal>;
}
