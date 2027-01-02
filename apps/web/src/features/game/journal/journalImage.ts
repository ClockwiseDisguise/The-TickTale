import { canvasFont } from '../../../shared/canvasFont';
import { roomRoleById } from '../../../shared/roles/roomCatalog';
import type { RoomSnapshot } from '../model';
import type { GameTextPart } from '../text/GameText';
import { journalGroups } from './journalGroups';
import { footerHeight, imageWidth, layoutJournal, textLeft, type JournalPage } from './journalImageLayout';

const ink = '#17283b';
const gold = '#e8c686';
const paper = '#fff9e9';
const colors: Record<NonNullable<GameTextPart['tone']>, string> = {
  good: '#126198', evil: '#a52840', seat: '#185886', quantity: '#78501b', victory: '#825412',
  warning: '#a12f3d', positive: '#166859', muted: '#536375', poisoned: '#754593', drunk: '#754593', madness: '#754593',
};
const body = () => canvasFont('body', 34, '"TickTale Text", "PingFang SC", "Microsoft YaHei", sans-serif');
const display = (size: number) => canvasFont('display', size, '"TickTale Display", "Songti SC", SimSun, serif');
const brand = '46px Dumbledor, Georgia, serif';
type Context = CanvasRenderingContext2D;

function circle(ctx: Context, x: number, y: number, radius: number, fill: string, stroke?: string) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, 2 * Math.PI);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = 2;
    ctx.stroke();
  }
}

function drawTable(ctx: Context, snapshot: RoomSnapshot, icons: (HTMLImageElement | undefined)[]) {
  const center = imageWidth / 2;
  const count = snapshot.seats.length;
  const sky = ctx.createRadialGradient(center, center, 80, center, center, 700);
  sky.addColorStop(0, '#233f56');
  sky.addColorStop(1, '#091421');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, imageWidth, imageWidth);
  ctx.save();
  ctx.translate(center, center - 20);
  ctx.textAlign = 'center';
  circle(ctx, 0, 0, 284, '#0b182844', '#e8c68677');
  circle(ctx, 0, 0, 245, '#101f3066', '#e8c68644');
  ctx.save();
  for (let tick = 0; tick < 60; tick++) {
    const hour = tick % 5 === 0;
    ctx.fillStyle = hour ? gold : '#e8c68666';
    ctx.fillRect(hour ? -2 : -1, -276, hour ? 4 : 2, hour ? 20 : 9);
    ctx.rotate(Math.PI / 30);
  }
  ctx.restore();
  ctx.fillStyle = gold;
  ctx.font = brand;
  ctx.fillText('The TickTale', 0, -120);
  ctx.fillStyle = paper;
  ctx.font = display(60);
  ctx.fillText(snapshot.winner === 'good' ? '善良阵营获胜' : '邪恶阵营获胜', 0, -35);
  ctx.fillStyle = gold;
  ctx.fillRect(-116, 24, 100, 2);
  ctx.fillRect(16, 24, 100, 2);
  ctx.save();
  ctx.translate(0, 25);
  ctx.rotate(Math.PI / 4);
  ctx.fillRect(-6, -6, 12, 12);
  ctx.restore();
  ctx.font = display(40);
  ctx.fillText(snapshot.script?.name || '对局日志', 0, 82, 365);
  ctx.font = body();
  ctx.fillStyle = paper;
  ctx.fillText(`${count} 人  ·  ${snapshot.round} 夜`, 0, 145);

  // The label and numbered seal must fit between neighbouring portraits even at 20 seats.
  const dense = count > 15;
  const radius = dense ? 436 : 420;
  const size = dense ? 74 : count > 12 ? 98 : 128;
  snapshot.seats.forEach((seat, index) => {
    const role = roomRoleById(seat.revealedRole);
    const angle = Math.PI * 2 * index / count;
    const x = Math.sin(angle) * radius;
    const y = -Math.cos(angle) * radius;
    const color = seat.revealedFaction === 'evil' ? '#ffacac' : seat.revealedFaction === 'good' ? '#b9e3ff' : paper;
    circle(ctx, x, y, size / 2 + 4, '#101f30', gold);
    circle(ctx, x, y, size / 2, '#f5e6c8');
    const icon = icons[index];
    if (icon) ctx.drawImage(icon, x - size / 2, y - size / 2, size, size);
    else {
      ctx.fillStyle = ink;
      ctx.font = display(40);
      ctx.fillText(role?.name.slice(0, 1) ?? '?', x, y);
    }
    const dx = x - size * .36;
    const dy = y + size * .32;
    circle(ctx, dx, dy, dense ? 19 : 23, ink, gold);
    ctx.fillStyle = paper;
    ctx.font = `bold ${dense ? 23 : 28}px Georgia, serif`;
    ctx.fillText(String(seat.number), dx, dy);
    ctx.fillStyle = color;
    ctx.font = display(dense ? 25 : 30);
    ctx.fillText(role?.name ?? '未揭晓', x, y + size / 2 + 29, dense ? 108 : 144);
  });
  ctx.restore();
}

function drawPage(ctx: Context, page: JournalPage, index: number, total: number) {
  for (const section of page.sections) {
    const { y, night, title } = section;
    const background = night ? '#edf2f8' : '#fffdf8';
    const accent = night ? '#476489' : '#986424';
    ctx.fillStyle = background;
    ctx.fillRect(0, y, imageWidth, section.height);
    const mid = y + 73;
    circle(ctx, 71, mid, night ? 21 : 14, accent);
    if (night) circle(ctx, 80, mid - 7, 18, background);
    else {
      for (let i = 0; i < 8; i++) circle(ctx, 71 + 22 * Math.cos(i * Math.PI / 4), mid + 22 * Math.sin(i * Math.PI / 4), 2.5, accent);
    }
    ctx.font = display(54);
    ctx.fillStyle = ink;
    ctx.fillText(title, 120, mid);
    const labelX = 142 + ctx.measureText(title).width;
    ctx.font = 'italic 34px Georgia, serif';
    ctx.fillStyle = accent;
    const label = (night ? 'Night ' : 'Day ') + section.round;
    ctx.fillText(label, labelX, mid + 5);
    const ruleX = labelX + ctx.measureText(label).width + 30;
    ctx.fillStyle = night ? '#cad6e2' : '#e4d8c5';
    ctx.fillRect(ruleX, mid, imageWidth - ruleX - 54, 2);
    ctx.font = body();
    for (const line of section.lines) {
      if (line.first) circle(ctx, 61, line.y, 5, accent);
      let x = textLeft;
      for (const part of line.parts) {
        ctx.fillStyle = part.tone ? colors[part.tone] : ink;
        ctx.fillText(part.text, x, line.y);
        x += ctx.measureText(part.text).width;
      }
    }
  }
  ctx.fillStyle = ink;
  ctx.fillRect(0, page.height, imageWidth, footerHeight);
  ctx.fillStyle = gold;
  ctx.font = brand;
  ctx.fillText('The TickTale', 54, page.height + footerHeight / 2);
  ctx.textAlign = 'right';
  ctx.font = body();
  ctx.fillText(total > 1 ? `对局日志   ${index + 1} / ${total}` : '对局日志', imageWidth - 54, page.height + footerHeight / 2);
}

export function exportGroups(snapshot: RoomSnapshot) {
  // Seat.name can be a private friend remark. Only pass revealed roles and seat numbers to the shared formatter.
  const seats = snapshot.seats.map(({ number, revealedRole, revealedFaction }) => ({ number, revealedRole, revealedFaction }));
  return journalGroups(snapshot.journal, seats, { storyteller: true, settlement: true });
}

export async function createJournalImages(snapshot: RoomSnapshot): Promise<Blob[]> {
  const groups = exportGroups(snapshot);
  if (!groups.length) throw new Error('暂无可导出的对局日志');
  const icons = snapshot.seats.map(async seat => {
    const role = roomRoleById(seat.revealedRole);
    if (!role) return undefined;
    const image = new Image();
    image.src = role.icon;
    try { await image.decode(); return image; } catch { return undefined; }
  });
  const headings = [snapshot.script?.name, '第夜天善良邪恶阵营获胜未揭晓对局日志（续）0123456789',
    ...snapshot.seats.map(seat => roomRoleById(seat.revealedRole)?.name)].join('');
  const text = groups.flatMap(group => group.rows.map(row => row.text)).join('');
  const [portraits] = await Promise.all([Promise.all(icons), Promise.allSettled([
    document.fonts.load(display(54), headings), document.fonts.load(body(), text + '人夜对局日志 · 0123456789'),
    document.fonts.load(brand, 'The TickTale'),
  ])]);
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d', { alpha: false });
  if (!ctx) throw new Error('浏览器无法创建画布');
  ctx.font = body();
  const pages = layoutJournal(groups, value => ctx.measureText(value).width);
  const images: Blob[] = [];
  canvas.width = imageWidth;
  try {
    for (const [index, page] of pages.entries()) {
      canvas.height = page.height + footerHeight;
      ctx.textBaseline = 'middle';
      if (!index) drawTable(ctx, snapshot, portraits);
      drawPage(ctx, page, index, pages.length);
      images.push(await new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(blob => blob ? resolve(blob) : reject(new Error('无法生成图片')), 'image/png')));
    }
  } finally {
    canvas.height = 0;
  }
  return images;
}
