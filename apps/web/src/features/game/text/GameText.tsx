import { useCopy } from '../../../shared/i18n';
import { ROLES, roleById, type Category } from '../../../shared/roles/catalog';
import { roomRoleById, type RoomRole } from '../../../shared/roles/roomCatalog';
import type { Faction } from '../model';
import { playerName } from './playerName';

type Tone = 'good' | 'evil' | 'seat' | 'quantity' | 'victory' | 'warning' | 'positive' | 'muted' | 'poisoned' | 'drunk' | 'madness';
export const roleTone = (category?: RoomRole['category']): 'good' | 'evil' | undefined =>
  category === 'townsfolk' || category === 'outsider' ? 'good' : category === 'minion' || category === 'demon' ? 'evil' : undefined;

export function RoleName({ id, fallback = '身份未知' }: { id?: string; fallback?: string }) {
  const { label } = useCopy();
  const role = roomRoleById(id);
  const tone = roleTone(role?.category);
  return <span data-role-kind={role?.category} className={tone ? `game-text game-text--${tone}` : undefined}>{role ? label(role.name) : fallback}</span>;
}

/** Same name, coloured by the role's own team instead of the good/evil pair. */
export function FactionRoleName({ id, fallback = '身份未知' }: { id?: string; fallback?: string }) {
  const { label } = useCopy();
  const role = roomRoleById(id);
  return <span className={`game-text game-text--${role?.category ?? 'unknown'}`}>{role ? label(role.name) : fallback}</span>;
}

const words = new Map<string, Tone>([
  ['善良阵营', 'good'], ['邪恶阵营', 'evil'], ['善良', 'good'], ['邪恶', 'evil'],
  ['镇民', 'good'], ['外来者', 'good'], ['恶魔', 'evil'], ['爪牙', 'evil'],
  ['醉酒', 'drunk'], ['中毒', 'poisoned'], ['疯狂', 'madness'], ['未生效', 'warning'], ['失效', 'warning'],
  ['未中毒', 'muted'], ['没有中毒', 'muted'], ['已解毒', 'muted'],
  ['未醉酒', 'muted'], ['没有醉酒', 'muted'], ['已醒酒', 'muted'],
  ['未疯狂', 'muted'], ['没有疯狂', 'muted'],
  ['无人死亡', 'muted'], ['未造成死亡', 'muted'], ['未造成新的死亡', 'muted'],
  ['未死亡', 'muted'], ['没有死亡', 'muted'], ['免于死亡', 'positive'], ['免死', 'positive'],
  ['无人被处决', 'muted'], ['未触发处决', 'muted'], ['不予处决', 'muted'],
  ['死亡', 'warning'], ['处决', 'warning'],
  ['复活', 'positive'], ['生效', 'positive'], ['获胜', 'victory'],
]);
const roleKinds = new Map<string, Category>([
  ['镇民', 'townsfolk'], ['外来者', 'outsider'], ['爪牙', 'minion'], ['恶魔', 'demon'],
]);
for (const role of ROLES) {
  const tone = roleTone(role.category);
  if (tone) {
    roleKinds.set(role.name, role.category);
    words.set(role.name, tone);
    words.set(`（${role.name}）`, tone);
  }
}
words.set('（镇民）', 'good');
words.set('（外来者）', 'good');
words.set('（爪牙）', 'evil');
words.set('（恶魔）', 'evil');
const escape = (value: string) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// Match longest names first (小恶魔 before 恶魔). Never look up a player's hidden role.
function createTokens(seatLabels: string[] = []) {
  const names = [...seatLabels, ...words.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
  return new RegExp(names + '|(?:20|1\\d|[1-9])号|\\d+\\s*票', 'gu');
}
const tokens = createTokens();

export interface GameTextPart { text: string; tone?: Tone; seatKind?: Category }
type SeatLabels = readonly { number: number; name?: string }[];
type VisibleRoles = ReadonlyMap<number, string>;

/** Only tokenize already-visible text. Both the room and exported journal use these tones. */
export function gameTextParts(text: string, seats?: SeatLabels, factions?: ReadonlyMap<number, Faction>, seatRoles?: VisibleRoles): GameTextPart[] {
  const seatLabels = seats?.map(seat => playerName(seat.number, seat.name)).filter(Boolean) ?? [];
  const matcher = seatLabels.length ? createTokens(seatLabels) : tokens;
  const seatSet = seatLabels.length ? new Set(seatLabels) : undefined;
  const parts: GameTextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(matcher)) {
    const start = match.index;
    const value = match[0];
    // Safari 16.4 之前不支持正则后行断言，在这里排除 120号 中的 20号等数字后缀。
    if (/^\d/.test(value) && /\d/.test(text.charAt(start - 1))) continue;
    if (start > end) parts.push({ text: text.slice(end, start) });
    if (seatSet?.has(value) || value.endsWith('号')) {
      const seat = Number.parseInt(value.replace(/^#/, ''), 10);
      // Only the authorized role at this event can color a name. Claims and received information can be false.
      const kind = roleById(seatRoles?.get(seat))?.category;
      const original = roleTone(kind);
      const tone = factions?.get(seat) ?? original ?? 'seat';
      parts.push({ text: value, tone, ...(kind && tone === original && { seatKind: kind }) });
    } else parts.push({ text: value, tone: words.get(value) ?? 'quantity' });
    end = start + value.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}

export function GameText({ text, seats, factions, seatRoles }: {
  text: string; seats?: SeatLabels; factions?: ReadonlyMap<number, Faction>; seatRoles?: VisibleRoles;
}) {
  return <>{gameTextParts(text, seats, factions, seatRoles).map(({ text: value, tone, seatKind }, index) => {
    if (!tone) return value;
    const category = seatKind ?? (tone === 'good' || tone === 'evil' ? roleKinds.get(value.replace(/^（|）$/g, '')) : undefined);
    return <span key={index} data-role-kind={category} data-seat-label={/^(?:#\d+|\d+号)/u.test(value) || undefined}
      className={`game-text game-text--${tone}`}>{value}</span>;
  })}</>;
}
