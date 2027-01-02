import { canvasFont } from '../../shared/canvasFont';
import { CATEGORY_NAMES, roleById, scriptById } from '../../shared/roles/catalog';
import {
  displayFont, layoutScriptImage, margin, nightWidth, scriptImageContent, sheetWidth, type ScriptImagePage, type ScriptImageSource,
} from './scriptImageLayout';
import { defaultImageOptions, imageThemes, type ImageTheme } from './scriptImageOptions';

const brand = '46px Dumbledor, sans-serif';
const caption = () => canvasFont('body', 32, '"TickTale Text", sans-serif');
const recognition = '/grimoire/evil.png';
type Context = CanvasRenderingContext2D;
type Images = Map<string, HTMLImageElement>;
type Layout = ReturnType<typeof layoutScriptImage>;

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
function drawPaper(ctx: Context, page: ScriptImagePage, theme: ImageTheme, art?: HTMLImageElement) {
  const { height } = page;
  if (!art) {
    ctx.fillStyle = theme.paper;
    ctx.fillRect(0, 0, sheetWidth, height);
    ctx.fillStyle = theme.rail;
    ctx.fillRect(0, 0, nightWidth - 8, height);
    ctx.fillRect(sheetWidth, 0, 8 - nightWidth, height);
    if (!theme.frame && page.nights.length) {
      ctx.fillStyle = '#c2c7cc';
      ctx.fillRect(nightWidth, 0, 2, height);
      ctx.fillRect(sheetWidth - nightWidth, 0, -2, height);
    }
    return;
  }
  ctx.drawImage(art, 0, 0, 1024, 240, 0, 0, sheetWidth, 480);
  ctx.drawImage(art, 0, 240, 1024, 1176, 0, 480, sheetWidth, height - 720);
  ctx.drawImage(art, 0, 1416, 1024, 120, 0, height - 240, sheetWidth, 240);
}

function drawHeader(ctx: Context, title: Layout['title'], summary: string, theme: ImageTheme, logo?: HTMLImageElement) {
  const { height, lines, font, step, centerY: y } = title;
  const x = sheetWidth / 2;
  ctx.save();
  ctx.textAlign = 'center';
  if (logo) {
    ctx.drawImage(logo, x - 300, y - 300, 600, 600);
  } else {
    ctx.font = font;
    ctx.lineJoin = 'round';
    ctx.fillStyle = theme.title;
    if (theme === imageThemes.folio) {
      const tint = ctx.createLinearGradient(0, y - step / 2, 0, y + step / 2);
      tint.addColorStop(0, '#853446');
      tint.addColorStop(1, '#35152e');
      ctx.fillStyle = tint;
    } else if (theme === imageThemes.astral) {
      const tint = ctx.createLinearGradient(0, y - step / 2, 0, y + step / 2);
      tint.addColorStop(0, '#fff8dc');
      tint.addColorStop(1, '#e4ad52');
      ctx.fillStyle = tint;
    }
    lines.forEach((line, i) => {
      const baseline = y + step * (i - (lines.length - 1) / 2);
      if (theme === imageThemes.folio) {
        ctx.lineWidth = step * .05;
        ctx.strokeStyle = '#ac814d';
        ctx.strokeText(line, x, baseline + step * .023, title.width);
        ctx.strokeStyle = '#fff0c9';
        ctx.lineWidth = step * .026;
        ctx.strokeText(line, x, baseline, title.width);
      }
      ctx.fillText(line, x, baseline, title.width);
    });
  }
  ctx.font = caption();
  ctx.fillStyle = theme.summary;
  ctx.fillText(summary, x, height - 48, 960);
  const half = Math.min(ctx.measureText(summary).width, 960) / 2 + 34;
  ctx.fillStyle = theme.accent;
  for (const sign of [-1, 1]) {
    ctx.save();
    ctx.translate(x + sign * half, height - 48);
    ctx.fillRect(sign * 16, -1, sign * Math.min(132, 556 - half), 2);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
  }
  ctx.restore();
}

export interface RoleArea {
  roleIndex: number; x: number; y: number; width: number; height: number;
}

function drawSection(ctx: Context, section: ScriptImagePage['sections'][number], y: number, images: Images,
  theme: ImageTheme, metrics: Layout['metrics'], areas: RoleArea[]) {
  const { columnWidth, iconSpace, headingHeight, leading } = metrics;
  const color = section.category ? theme.factions[section.category] : theme.title;
  const baseline = y + Math.round(headingHeight * .42);
  const edge = nightWidth + margin;
  ctx.textAlign = 'left';
  ctx.font = displayFont(metrics.heading);
  ctx.fillStyle = color;
  ctx.fillText(section.title, edge, baseline);
  const start = edge + ctx.measureText(section.title).width + 24;
  ctx.font = caption();
  const count = String(section.count);
  const end = sheetWidth - edge - ctx.measureText(count).width;
  ctx.fillText(count, end, baseline);
  ctx.fillStyle = color + '9a';
  ctx.fillRect(start, baseline - 1, end - start - 22, 2);
  let top = y + headingHeight;
  ctx.save();
  if (theme === imageThemes.astral) {
    ctx.shadowColor = '#e4eeff';
    ctx.shadowBlur = 8;
  }
  for (const row of section.rows) {
    row.entries.forEach((item, index) => {
      const left = edge + index * (columnWidth + margin);
      const x = left + iconSpace;
      if (item.roleIndex !== undefined) {
        areas.push({ roleIndex: item.roleIndex, x: left, y: top, width: columnWidth, height: row.height });
      }
      item.icons.forEach((path, i) => {
        const icon = images.get(path);
        const size = item.icons.length === 1 ? metrics.icon : Math.round(metrics.icon * .69);
        if (icon) ctx.drawImage(icon, left + i * (metrics.icon - size - 2), top + i * (metrics.icon - size + 12), size, size);
      });
      ctx.save();
      ctx.shadowBlur = 0;
      ctx.fillStyle = item.category ? theme.factions[item.category] : color;
      ctx.font = displayFont(metrics.name);
      const label = !section.category && item.category ? `${item.name} · ${CATEGORY_NAMES[item.category]}` : item.name;
      ctx.fillText(label, x, top + metrics.name * .7, columnWidth - iconSpace);
      ctx.fillStyle = theme.ink;
      ctx.font = metrics.bodyFont;
      item.lines.forEach((line, i) => ctx.fillText(line, x, top + metrics.firstLine + i * leading, columnWidth - iconSpace));
      ctx.restore();
    });
    top += row.height;
  }
  ctx.restore();
  return top;
}

function nightMark(ctx: Context, x: number, y: number, mark: 'moon' | 'sun' | 'more', color: string) {
  ctx.save();
  ctx.translate(x, y);
  ctx.fillStyle = color;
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

function drawNights(ctx: Context, page: ScriptImagePage, images: Images, theme: ImageTheme) {
  ctx.textAlign = 'center';
  page.nights.forEach(({ title, items, first, last }, side) => {
    if (!items.length) return;
    const x = side ? sheetWidth - 54 : 54;
    const step = Math.min(110, (page.height - 360) / items.length);
    const size = Math.min(102, step);
    const top = (page.height - step * items.length) / 2 + 38;
    ctx.font = displayFont(39);
    ctx.fillStyle = theme.nightText;
    if (side) ctx.fillText(title.slice(0, 2), x, top - 174);
    ctx.fillText(title.slice(-2), x, top - 132);
    nightMark(ctx, x, top - 59, first ? 'moon' : 'more', theme.nightMark);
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
    nightMark(ctx, x, top + step * items.length + 54, last ? 'sun' : 'more', theme.nightMark);
  });
}

export async function prepareScriptImage(source: ScriptImageSource, options = defaultImageOptions) {
  const content = scriptImageContent(source);
  const theme: ImageTheme = imageThemes[options.theme];
  const summary = [content.summary, options.author.trim()].filter(Boolean).join('   ·   ');
  const preset = source.id && scriptById(source.id);
  const logo = preset && preset.kind === 'base' && preset.name === content.name ? preset.icon.replace('/compact/', '/') : '';
  const entries = [...content.roles, ...(options.showJinxes ? content.jinxes : [])];
  const names = content.name + entries.map(entry => entry.name).join('') + '角色善良阵营镇民外来者邪恶爪牙恶魔相克规则首夜其他夜晚（续）0123456789';
  const copy = entries.map(entry => entry.text).join('') + summary + names + '* 首夜除外 /';
  const [images] = await Promise.all([
    loadImages([...(theme.frame ? [theme.frame] : []), ...(logo ? [logo] : []), ...(options.showNights ? [recognition] : []),
      ...content.roles.map(role => role.icon)]),
    Promise.allSettled([document.fonts.load(displayFont(40), names), document.fonts.load(caption(), copy),
      document.fonts.load(brand, 'The TickTale')]),
  ]);
  const measure = document.createElement('canvas').getContext('2d');
  if (!measure) throw new Error('浏览器无法创建画布');
  let currentFont = '';
  const { title, pages, metrics } = layoutScriptImage(content, (value, font) => {
    if (currentFont !== font) measure.font = currentFont = font;
    return measure.measureText(value).width;
  }, options);

  // 工坊只绘制当前页，点击下载时再编码 PNG。对局和百科仍一次生成全部图片。
  function draw(canvas: HTMLCanvasElement, index: number) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('浏览器无法创建画布');
    const page = pages[index]!;
    const areas: RoleArea[] = [];
    canvas.width = sheetWidth;
    canvas.height = page.height;
    ctx.textBaseline = 'middle';
    drawPaper(ctx, page, theme, theme.frame ? images.get(theme.frame) : undefined);
    drawHeader(ctx, title, summary, theme, images.get(logo));
    let y = title.height;
    for (const section of page.sections) {
      y = drawSection(ctx, section, y, images, theme, metrics, areas);
    }
    drawNights(ctx, page, images, theme);
    ctx.fillStyle = theme.title;
    ctx.font = brand;
    ctx.textAlign = 'center';
    ctx.fillText('The TickTale', sheetWidth / 2, page.height - 65);
    ctx.font = caption();
    const note = content.roles.some(role => role.text.includes('*')) ? '* 首夜除外' : '';
    const number = pages.length > 1 ? `${index + 1} / ${pages.length}` : '';
    ctx.fillText([note, number].filter(Boolean).join('     ·     '), sheetWidth / 2, page.height - 136);
    return { areas, height: page.height, titleHeight: title.height };
  }
  return { draw, count: pages.length };
}

export function scriptImageBlob(canvas: HTMLCanvasElement) {
  return new Promise<Blob>((resolve, reject) =>
    canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('图片生成失败')), 'image/png'));
}

export async function createScriptImages(source: ScriptImageSource): Promise<Blob[]> {
  const { draw, count } = await prepareScriptImage(source);
  const canvas = document.createElement('canvas');
  const blobs: Blob[] = [];
  try {
    for (let index = 0; index < count; index++) {
      draw(canvas, index);
      blobs.push(await scriptImageBlob(canvas));
    }
  } finally {
    canvas.height = 0;
  }
  return blobs;
}
