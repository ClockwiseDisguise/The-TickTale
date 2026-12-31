import type { LoadingAnimation } from '@ticktale/core';
import { animate, bookDesign, designs, type LoadingDesign } from './loading-designs';
import './loading-dots.css';

// 游客首屏也会调用，保持这里仅依赖内置图案，避免提前下载整套工作台依赖。
export function selectLoadingDesign(preference?: LoadingAnimation): LoadingDesign {
  if (preference === 'random') return designs[Math.floor(Math.random() * designs.length)]!;
  return designs.find(([id]) => id === preference) ?? bookDesign;
}

export function mountEmblem(svg: SVGSVGElement, design: LoadingDesign, clipId: string, reduced: boolean) {
  const [id, , artwork, duration, ornament] = design;
  svg.dataset.design = id;
  // 仅使用模块内的固定 SVG，多个眼睛同时出现时各自使用独立的裁剪路径。
  svg.innerHTML = '<g class="loading-emblem__sides">' + ornament + '</g>' +
    artwork.replaceAll('aperture', clipId);
  if (reduced) {
    animate(svg, id, .25);
    return;
  }
  let frame: number;
  const start = performance.now();
  const tick = (now: number) => {
    animate(svg, id, Math.max(0, now - start) / (duration * 1000));
    frame = requestAnimationFrame(tick);
  };
  tick(start);
  return () => cancelAnimationFrame(frame);
}
