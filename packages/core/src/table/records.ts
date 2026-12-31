import type { JournalEntry, JournalEvent } from '../journal/index.js';

type Fact = NonNullable<Extract<JournalEvent, { type: 'ability.announced' }>['fact']>;
export const tableClaims = {
  beggar: true, gangster: true, jiaohuazi: true, cacklejack: true,
  matron: false, duchess: false, doomsayer: false,
} as const;
export type TableClaimKind = keyof typeof tableClaims;
export const isTableClaim = (tag: string): tag is TableClaimKind => Object.hasOwn(tableClaims, tag);

// 只在有明确声明契约时读 text。玩家自由输入的数字不构成座位引用。
export function tableClaim(claim: { type: string; tag?: string; text?: string }) {
  if (claim.type !== 'custom' || !claim.tag || !isTableClaim(claim.tag)) return;
  const kind = claim.tag;
  const seat = claim.text && /^[1-9]\d*$/.test(claim.text) ? Number(claim.text) : undefined;
  const target = tableClaims[kind] && seat && seat <= 20 ? seat : undefined;
  return { kind, target, valid: tableClaims[kind] ? !!target : claim.text === undefined };
}

export const travelerRecognition = 'traveler' as const;
export function demonNotice(message: { type: string; groupRole?: string }) {
  return message.type === 'teamRecognition' && message.groupRole === travelerRecognition;
}

// 记录的只有已公告的座次和公开角色。离席时保存公开昵称，绝不保存账号、备注或阵营。
export function tableFactSeats(fact?: Fact): number[] | undefined {
  if (!fact) return;
  const { key, seat, value } = fact;
  switch (key) {
    case 'table.arrive': case 'table.leave': case 'table.edit': case 'table.exileResult':
    case 'table.shot': case 'table.judge': return [seat];
    case 'table.move': case 'table.exile': case 'table.swap': case 'table.consent':
    case 'table.friend': case 'table.pair': case 'voteTokenDonated':
      return typeof value === 'number' && value > 0 ? [seat, value] : [seat];
    case 'table.protected': case 'table.silent': case 'table.finalists':
      return Array.isArray(value) && value.every(v => typeof v === 'number') ? value : undefined;
    default: return;
  }
}

export function travelerDeparture(event: JournalEvent) {
  if (event.type !== 'ability.announced') return;
  const fact = event.fact;
  if (fact?.key === 'table.leave') {
    return { seat: fact.seat, name: typeof fact.value === 'string' ? fact.value : undefined };
  }
  // 旧存档只有系统离席公告，没有历史昵称，退回座号。
  const old = !fact && /^(\d+)号旅行者已离席。$/.exec(event.text);
  if (old) return { seat: Number(old[1]), name: undefined };
}

// 魔典只授权当前展示的那一批人。旧访客即使使用相同的座号也不在这份授权中。
export function tableBookVisibility(entries: readonly JournalEntry[], visible: ReadonlySet<number>) {
  const departures = new Map<number, number>();
  for (const { seq, event, audience } of entries) {
    const left = audience.kind === 'public' && travelerDeparture(event);
    if (left && visible.has(left.seat)) departures.set(left.seat, seq);
  }
  return (seq: number) => {
    if (!departures.size) return visible;
    const allowed = new Set(visible);
    for (const [seat, end] of departures) if (seq <= end) allowed.delete(seat);
    return allowed;
  };
}
