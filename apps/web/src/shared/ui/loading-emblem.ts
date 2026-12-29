import { animate, designs, type LoadingDesign } from './loading-designs';
import './loading-dots.css';

export function randomDesign() {
  return designs[Math.floor(Math.random() * designs.length)]!;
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
