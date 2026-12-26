import { roleById, scriptById, type Category } from '../../shared/roles/catalog';
import '../../styles/full-fonts.css';
import {
  bodyFont, columnWidth, displayFont, headingHeight, iconSpace, layoutScriptImage,
  leading, margin, nightWidth, scriptImageContent, sheetWidth, type ScriptImagePage, type ScriptImageSource,
} from './scriptImageLayout';

const ink = '#2e2022';
const paper = '#fff2df';
const plum = '#572339';
const colors: Record<Category, string> = {
  townsfolk: '#105483', outsider: '#126086', minion: '#972526', demon: '#81152b',
};
const brand = '46px Dumbledor, sans-serif';
const caption = '500 32px "TickTale Text", sans-serif';
const frame = '/art/script-folio.webp';
const recognition = '/grimoire/evil.png';
type Context = CanvasRenderingContext2D;
type Images = Map<string, HTMLImageElement>;

async function loadImages(paths: string[]) {
  const images: Images = new Map();
  await Promise.all([...new Set(paths)].map(async path => {
    const image = new Image();
    image.src = path;
    try {
      await image.decode();
      images.set(path, image);
    } catch { /* 图标缺失时保留完整的名称和说明。 */ }
  }));
  return images;
}

// 保留纸张上、下角的原始比例，只拉伸中间的空白区。
function drawPaper(ctx: Context, height: number, art?: HTMLImageElement) {
  if (!art) {
    ctx.fillStyle = paper;
    ctx.fillRect(0, 0, sheetWidth, height);
    ctx.fillStyle = plum;
    ctx.fillRect(0, 0, nightWidth - 8, height);
    ctx.fillRect(sheetWidth, 0, 8 - nightWidth, height);
    return;
  }
  ctx.drawImage(art, 0, 0, 1024, 240, 0, 0, sheetWidth, 480);
  ctx.drawImage(art, 0, 240, 1024, 1176, 0, 480, sheetWidth, height - 720);
  ctx.drawImage(art, 0, 1416, 1024, 120, 0, height - 240, sheetWidth, 240);
}

function drawHeader(ctx: Context, title: ReturnType<typeof layoutScriptImage>['title'], summary: string, logo?: HTMLImageElement) {
  const { height, lines, font, step } = title;
  const x = sheetWidth / 2;
  const y = (height - 48) / 2;
  ctx.save();
  ctx.textAlign = 'center';
  if (logo) {
    ctx.drawImage(logo, x - 300, y - 300, 600, 600);
  } else {
    ctx.font = font;
    ctx.lineJoin = 'round';
    const tint = ctx.createLinearGradient(0, y - step / 2, 0, y + step / 2);
    tint.addColorStop(0, '#853446');
    tint.addColorStop(1, '#35152e');
    ctx.fillStyle = tint;
    lines.forEach((line, i) => {
      const baseline = y + step * (i - (lines.length - 1) / 2);
      ctx.lineWidth = step * .05;
      ctx.strokeStyle = '#ac814d';
      ctx.strokeText(line, x, baseline + step * .023, title.width);
      ctx.strokeStyle = '#fff0c9';
      ctx.lineWidth = step * .026;
      ctx.strokeText(line, x, baseline, title.width);
      ctx.fillText(line, x, baseline, title.width);
    });
  }
  ctx.font = caption;
  ctx.fillStyle = '#714634';
  ctx.fillText(summary, x, height - 48);
  const half = ctx.measureText(summary).width / 2 + 34;
  ctx.fillStyle = '#aa7e46';
  for (const sign of [-1, 1]) {
    ctx.save();
    ctx.translate(x + sign * half, height - 48);
    ctx.fillRect(sign * 16, -1, sign * 132, 2);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
  }
  ctx.restore();
}

function drawSection(ctx: Context, section: ScriptImagePage['sections'][number], y: number, images: Images) {
  const color = section.category ? colors[section.category] : plum;
  const edge = nightWidth + margin;
  ctx.textAlign = 'left';
  ctx.font = displayFont(44);
  ctx.fillStyle = color;
  ctx.fillText(section.title, edge, y + 35);
  const start = edge + ctx.measureText(section.title).width + 24;
  ctx.font = caption;
  const count = String(section.count);
  const end = sheetWidth - edge - ctx.measureText(count).width;
  ctx.fillText(count, end, y + 35);
  ctx.fillStyle = color + '9a';
  ctx.fillRect(start, y + 34, end - start - 22, 2);
  let top = y + headingHeight;
  for (const row of section.rows) {
    row.entries.forEach((item, index) => {
      const left = edge + index * (columnWidth + margin);
      const x = left + iconSpace;
      item.icons.forEach((path, i) => {
        const icon = images.get(path);
        const size = item.icons.length === 1 ? 124 : 86;
        if (icon) ctx.drawImage(icon, left + i * 36, top + i * 50, size, size);
      });
      ctx.fillStyle = color;
      ctx.font = displayFont(40);
      ctx.fillText(item.name, x, top + 28, columnWidth - iconSpace);
      ctx.fillStyle = ink;
      ctx.font = bodyFont;
      item.lines.forEach((line, i) => ctx.fillText(line, x, top + 82 + i * leading, columnWidth - iconSpace));
    });
    top += row.height;
  }
  return top;
}

function nightMark(ctx: Context, x: number, y: number, mark: 'moon' | 'sun' | 'more') {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = '#f4d9a1';
  ctx.beginPath();
  if (mark === 'moon') {
    ctx.moveTo(7, -29);
    ctx.bezierCurveTo(-39, -34, -38, 39, 9, 27);
    ctx.quadraticCurveTo(24, 24, 29, 9);
    ctx.bezierCurveTo(-1, 22, -16, -12, 7, -29);
  } else if (mark === 'sun') {
    ctx.arc(0, 0, 16, 0, Math.PI * 2);
    for (let i = 0; i < 12; i++) {
      ctx.rotate(Math.PI / 6);
      ctx.moveTo(-3, 20);
      ctx.lineTo(0, i % 2 ? 28 : 34);
      ctx.lineTo(3, 20);
    }
  } else {
    ctx.moveTo(-19, -9);
    ctx.lineTo(0, 2);
    ctx.lineTo(19, -9);
    ctx.lineTo(0, 12);
  }
  ctx.fill();
  ctx.restore();
}

function drawNights(ctx: Context, page: ScriptImagePage, images: Images) {
  ctx.textAlign = 'center';
  page.nights.forEach(({ title, items, first, last }, side) => {
    if (!items.length) return;
    const x = side ? sheetWidth - 54 : 54;
    const step = Math.min(110, (page.height - 360) / items.length);
    const size = Math.min(102, step);
    const top = (page.height - step * items.length) / 2 + 38;
    ctx.font = displayFont(39);
    ctx.fillStyle = paper;
    if (side) ctx.fillText(title.slice(0, 2), x, top - 174);
    ctx.fillText(title.slice(-2), x, top - 132);
    nightMark(ctx, x, top - 59, first ? 'moon' : 'more');
    ctx.save();
    ctx.shadowColor = '#fff8df';
    ctx.shadowBlur = 6;
    items.forEach((item, index) => {
      const y = top + (index + .5) * step;
      const icon = images.get(roleById(item.id)?.icon ?? recognition);
      if (icon) ctx.drawImage(icon, x - size / 2, y - size / 2, size, size);
      else ctx.fillText('?', x, y);
    });
    ctx.restore();
    nightMark(ctx, x, top + step * items.length + 54, last ? 'sun' : 'more');
  });
}

export async function createScriptImages(source: ScriptImageSource): Promise<Blob[]> {
  const content = scriptImageContent(source);
  const preset = source.id && scriptById(source.id);
  const logo = preset && preset.kind === 'base' && preset.name === content.name ? preset.icon.replace('/compact/', '/') : '';
  const entries = [...content.roles, ...content.jinxes];
  const names = content.name + entries.map(entry => entry.name).join('') + '善良阵营镇民外来者邪恶爪牙恶魔相克规则首夜其他夜晚（续）0123456789';
  const copy = entries.map(entry => entry.text).join('') + content.summary + names + '* 首夜除外 /';
  const [images] = await Promise.all([
    loadImages([frame, ...(logo ? [logo] : []), recognition, ...content.roles.map(role => role.icon)]),
    Promise.allSettled([document.fonts.load(displayFont(40), names), document.fonts.load(bodyFont, copy),
      document.fonts.load(brand, 'The TickTale')]),
  ]);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('浏览器无法创建画布');
  let currentFont = '';
  const { title, pages } = layoutScriptImage(content, (value, font) => {
    if (currentFont !== font) ctx.font = currentFont = font;
    return ctx.measureText(value).width;
  });
  const blobs: Blob[] = [];
  canvas.width = sheetWidth;
  try {
    for (const [index, page] of pages.entries()) {
      canvas.height = page.height;
      ctx.textBaseline = 'middle';
      drawPaper(ctx, page.height, images.get(frame));
      drawHeader(ctx, title, content.summary, images.get(logo));
      let y = title.height;
      for (const section of page.sections) {
        y = drawSection(ctx, section, y, images);
      }
      drawNights(ctx, page, images);
      ctx.fillStyle = plum;
      ctx.font = brand;
      ctx.textAlign = 'center';
      ctx.fillText('The TickTale', sheetWidth / 2, page.height - 65);
      ctx.font = caption;
      const note = content.roles.some(role => role.text.includes('*')) ? '* 首夜除外' : '';
      const number = pages.length > 1 ? `${index + 1} / ${pages.length}` : '';
      ctx.fillText([note, number].filter(Boolean).join('     ·     '), sheetWidth / 2, page.height - 136);
      blobs.push(await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片生成失败')), 'image/png')));
    }
  } finally {
    canvas.height = 0;
  }
  return blobs;
}
