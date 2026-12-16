import { clamp01, sineInOut } from './tween';

// Sample once at double resolution. The finished line is ordinary DOM text.
export function createInscription(canvas: HTMLCanvasElement, label: string) {
  const context = canvas.getContext('2d');
  const container = canvas.parentElement;
  if (!container) return;
  if (!context) {
    container.classList.add('is-written');
    return;
  }
  const { width, height } = canvas;
  context.font = '600 32px "Songti SC", SimSun, serif';
  context.textBaseline = 'middle';
  context.fillStyle = '#f1ecff';
  context.fillText(label, 48, height / 2);
  const { data } = context.getImageData(0, 0, width, height);
  context.clearRect(0, 0, width, height);
  const particles: { x: number; y: number; dx: number; dy: number; seed: number }[] = [];
  for (let y = 0; y < height; y += 2) {
    for (let x = 0; x < width; x += 2) {
      if (data[(y * width + x) * 4 + 3]! < 96) continue;
      particles.push({ x, y, dx: Math.random() * 92 - 46, dy: Math.random() * 96 - 48, seed: Math.random() });
    }
  }
  let finished = false;
  container.classList.remove('is-written');
  return (elapsed: number) => {
    if (finished || elapsed < 2.05) return;
    context.clearRect(0, 0, width, height);
    if (elapsed >= 3.35) {
      container.classList.add('is-written');
      finished = true;
      return;
    }
    const scatter = 1 - sineInOut((elapsed - 2.1) / 1.27);
    const opacity = clamp01((elapsed - 2.05) / 0.52);
    for (const { x, y, dx, dy, seed } of particles) {
      context.globalAlpha = opacity * (0.38 + 0.62 * seed);
      context.fillRect(x + dx * scatter, y + dy * scatter, 2.4, 2.4);
    }
  };
}
