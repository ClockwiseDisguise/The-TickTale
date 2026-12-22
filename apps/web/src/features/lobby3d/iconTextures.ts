import type { Lobby3DEntryId } from './entries';
import { glyphSvg } from './glyphs';

const SIZE = 256;
const INSET = 26;

function decode(svg: string, signal: AbortSignal): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image();
    function finish() {
      window.clearTimeout(timeout);
      signal.removeEventListener('abort', fail);
      image.onload = image.onerror = null;
    }
    function fail() {
      finish();
      reject(new Error('Unable to decode lobby icon'));
    }
    const timeout = window.setTimeout(fail, 3000);
    signal.addEventListener('abort', fail, { once: true });
    image.onload = () => { finish(); resolve(image); };
    image.onerror = fail;
    image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
  });
}

async function iconCanvas(id: Lobby3DEntryId, signal: AbortSignal): Promise<HTMLCanvasElement> {
  const image = await decode(glyphSvg(id), signal);
  signal.throwIfAborted();
  const canvas = document.createElement('canvas');
  canvas.width = SIZE;
  canvas.height = SIZE;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('Canvas 2D context is unavailable');
  context.imageSmoothingEnabled = true;
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, INSET, INSET, SIZE - INSET * 2, SIZE - INSET * 2);
  return canvas;
}

export async function loadIconCanvases(ids: readonly Lobby3DEntryId[], signal: AbortSignal): Promise<Map<Lobby3DEntryId, HTMLCanvasElement>> {
  const settled = await Promise.allSettled(ids.map(id => iconCanvas(id, signal)));
  const canvases = new Map<Lobby3DEntryId, HTMLCanvasElement>();
  settled.forEach((result, index) => {
    if (result.status === 'fulfilled') canvases.set(ids[index]!, result.value);
  });
  return canvases;
}
