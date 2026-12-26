import type { PlayerActionTask, PlayerContext } from './types.js';

// Keep the claimant attached to the words. A Dreamer result such as
// "2号是博学者或邪恶双子" alone does not identify a pair.
function twinClaims(text: string, from: number, twins: Set<number>) {
  if (!text.includes('双子')) return;
  const pair = /(?<!\d)(\d+)号?(?:和|与|跟|、|\/)(\d+)号?(?:这对|是|为|互指|互认|对跳|是对|是一对)?(?:镜像|邪恶|善良)?双子/u.exec(text)
    ?? /双子(?:是|为|[:：])(\d+)号?(?:和|与|跟|、|\/)(\d+)号/u.exec(text);
  if (pair) {
    twins.add(Number(pair[1]));
    twins.add(Number(pair[2]));
    return;
  }
  const claim = /(?<!\d)(\d+)号(?:的角色)?(?:就是|是|为|是我的|和我(?:是|互认)?)?(?:镜像|邪恶|善良|好|坏)?双子/u.exec(text)
    ?? /(?:我的(?:镜像|邪恶|善良)?双子|我是(?:善良|好)双子[，,]?(?:另一半|对面)|邪恶双子)(?:就是|是|为)?(\d+)号/u.exec(text);
  if (claim) {
    twins.add(Number(claim[1]));
    const reporter = /(?<!\d)(\d+)号(?:说|报|称|指|认|开局|告诉我)/u.exec(text);
    twins.add(reporter ? Number(reporter[1]) : from);
  } else if (/我(?:就是|是|认|跳)(?:镜像|邪恶|善良|好|坏)?双子/u.test(text)) {
    twins.add(from);
  }
}

/** Advisory only. Scan delivered statements and receipts, never inferred roles or host game state. */
export function detectVisibleRiskFlags(
  context: PlayerContext, task: PlayerActionTask, scriptRoleIds: readonly string[], nearDeadline = false,
): readonly string[] {
  if (task.kind !== 'vote' && task.kind !== 'nominate') return [];
  const roles = new Set(scriptRoleIds);
  const targets = new Set(task.kind === 'vote' ? [task.nominee] : task.candidates);
  const { board, dayCourt, self } = context;
  const twins = new Set<number>();
  const saints = new Set<number>();
  const mayors = new Set<number>();
  if (self.role === 'saint') saints.add(self.seat);
  if (self.role === 'mayor') mayors.add(self.seat);
  const scan = (from: number, source: string) => {
    const text = source.replace(/\s+/gu, '');
    if (roles.has('eviltwin')) twinClaims(text, from, twins);
    const claim = /(?:我(?:这边|这张牌|的角色)?(?:就是|是|认|跳|报|明跳|自称|拿的(?:是)?)?|^(?:认|跳|报|明跳|自称))真?(圣徒|镇长)(?!吗|[？?])/u.exec(text)
      ?? /^(圣徒|镇长)(?:$|[，,。！!])/u.exec(text);
    if (claim?.[1] === '圣徒') saints.add(from);
    if (claim?.[1] === '镇长') mayors.add(from);
  };
  for (const rows of [context.publicChat, context.currentCourtSpeeches ?? [], context.privateChat]) {
    for (const row of rows) if (typeof row.from === 'number') scan(row.from, row.text);
  }
  for (const day of context.publicLedger.days) {
    for (const event of day.publicEvents ?? []) {
      const [name, text] = event.split('公开声明：');
      if (!text) continue;
      const speaker = board.find(row => row.name === name || name === row.seat + '号');
      if (speaker) scan(speaker.seat, text);
    }
  }
  if (roles.has('eviltwin')) {
    for (const receipt of context.information) {
      twinClaims(receipt.text, self.seat, twins);
      if (self.role === 'eviltwin') {
        const partner = /(?<!\d)(\d+)号的角色是/u.exec(receipt.text);
        if (partner) twins.add(Number(partner[1]));
      }
    }
  }

  const warnings: string[] = [];
  const named = (seats: readonly number[]) => seats.map(seat => seat + '号').join('、');
  const twinTargets = board.filter(row => targets.has(row.seat) && twins.has(row.seat)).map(row => row.seat);
  if (twinTargets.length) {
    warnings.push('镜像双子风险（' + named(twinTargets) + '）：处决善良双子会让好人立刻失败。善良方不能为验信息源盲投，先找独立证据分辨邪恶一方。');
  }
  const saintTargets = board.filter(row => row.alive && targets.has(row.seat) && saints.has(row.seat)).map(row => row.seat);
  if (roles.has('saint') && saintTargets.length) {
    warnings.push('圣徒风险（' + named(saintTargets) + '）：真圣徒死于处决会让好人立刻失败。核对外来者配比与对跳，有充分伪装证据仍可投。');
  }
  const goblins = board.filter(row => targets.has(row.seat) && row.publicFlags?.includes('claimed_goblin'));
  if (roles.has('goblin') && goblins.length) {
    warnings.push('哥布林风险：' + named(goblins.map(row => row.seat)) + '今天已公开宣称哥布林。若属实且死于处决，邪恶立即获胜，请核实。');
  }
  if (roles.has('vortox') && nearDeadline && dayCourt?.onBlock === null && dayCourt.executedToday === null) {
    warnings.push('涡流风险：今日仍无人待处决。若涡流在场且生效，空过将使善良在黄昏直接失败，善良方应争取有效处决。');
  }
  if (roles.has('mayor') && dayCourt?.aliveCount === 3 && dayCourt.executedToday === null
    && board.some(row => row.alive && mayors.has(row.seat))) {
    warnings.push('镇长残局：仅三人存活，若真镇长能力生效，今日不处决将使其阵营获胜。核验身份与醉毒可能。');
  }
  return warnings;
}
