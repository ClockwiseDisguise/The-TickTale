import { randomInt } from 'node:crypto';

const WIDTH = 150;
const HEIGHT = 46;
const INK = ['#ead7ae', '#e6d3a8', '#f0e0bd'] as const;

/** 生成前端可直接放进 <img src> 的 SVG Data URL；字符只来自安全字母表。 */
export function renderCaptchaImage(code: string): string {
  const lines = Array.from({ length: 3 }, () => {
    const x1 = randomInt(0, WIDTH);
    const y1 = randomInt(0, HEIGHT);
    const x2 = randomInt(0, WIDTH);
    const y2 = randomInt(0, HEIGHT);
    const controlX = randomInt(0, WIDTH);
    const controlY = randomInt(-10, HEIGHT + 10);
    return `<path d="M${x1} ${y1} Q${controlX} ${controlY} ${x2} ${y2}" stroke="#77758d" stroke-width="1" fill="none" opacity="0.6"/>`;
  }).join('');

  const noise = Array.from({ length: 24 }, () => {
    const fill = INK[randomInt(INK.length)]!;
    return `<circle cx="${randomInt(2, WIDTH - 2)}" cy="${randomInt(2, HEIGHT - 2)}" r="${randomInt(1, 2)}" fill="${fill}" opacity="0.45"/>`;
  }).join('');

  const glyphs = [...code].map((letter, index) => {
    const x = 14 + index * 26 + randomInt(-3, 4);
    const y = 32 + randomInt(-3, 4);
    const rotation = randomInt(-14, 15);
    const fill = INK[randomInt(INK.length)]!;
    return `<text x="${x}" y="${y}" font-size="${randomInt(23, 28)}" font-family="Georgia, 'Times New Roman', serif" fill="${fill}" transform="rotate(${rotation} ${x} ${y})">${letter}</text>`;
  }).join('');

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" viewBox="0 0 ${WIDTH} ${HEIGHT}"><rect width="100%" height="100%" fill="#293044"/>${lines}${noise}${glyphs}</svg>`;
  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}
