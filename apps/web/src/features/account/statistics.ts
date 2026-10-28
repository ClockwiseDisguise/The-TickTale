import type { DemoMatchRecord } from '../../shared/matchHistory';

export type ResultRecord = Pick<DemoMatchRecord, 'role' | 'faction' | 'result'>;
export function summarizeMatches(matches: ResultRecord[]) {
  const settled = matches.filter(match => match.result !== 'aborted');
  const rate = (records: ResultRecord[]) => records.length ? Math.round(records.filter(record => record.result === 'win').length / records.length * 100) : 0;
  const roles = new Map<string, { role: string; count: number; wins: number; winRate: number }>();
  for (const match of settled) {
    const role = roles.get(match.role) ?? { role: match.role, count: 0, wins: 0, winRate: 0 };
    role.count++; if (match.result === 'win') role.wins++;
    role.winRate = Math.round(role.wins / role.count * 100);
    roles.set(match.role, role);
  }
  return { total: settled.length, winRate: rate(settled), goodRate: rate(settled.filter(match => match.faction === 'good')), evilRate: rate(settled.filter(match => match.faction === 'evil')), roles: [...roles.values()] };
}

export type MatchRecord = DemoMatchRecord;
export const DEMO_MATCHES: MatchRecord[] = Array.from({ length: 24 }, (_, index): MatchRecord => ({
  id: `sample-${index + 1}`, time: Date.UTC(2026, 9, 26 - index, 12, 30), script: index % 4 === 0 ? '暗流涌动' : '灾祸滋生',
  playerCount: index % 3 === 0 ? 12 : 9, duration: 65 + index % 5 * 12,
  role: ['洗衣妇', '共情者', '小恶魔', '占卜师', '投毒者', '僧侣'][index % 6]!,
  faction: index % 6 === 2 || index % 6 === 4 ? 'evil' : 'good', result: index === 7 ? 'aborted' : index % 3 === 0 ? 'loss' : 'win',
})).map(match => ({
  ...match,
  seats: ['钟楼旅人', '晚风', '南烛', '织雾', '余烬', '星河', '渡鸦', '山月', '青禾', '白露', '无声', '暮色'].slice(0, match.playerCount).map((name, index) => ({
    seat: index + 1, name, role: index === 0 ? match.role : ['洗衣妇', '共情者', '小恶魔', '占卜师', '投毒者', '僧侣', '管家', '送葬者', '猎手', '圣女', '男爵', '士兵'][index]!,
    faction: index === 0 ? match.faction : [2, 4, 10].includes(index) ? 'evil' as const : 'good' as const,
    alive: ![2, 3, 6].includes(index),
  })),
  events: [
    { phase: '第一夜', text: '小镇入夜，所有玩家完成首次夜间行动。' },
    { phase: '第一天', text: '天亮后无人死亡。玩家展开讨论，首轮提名未达处决票数。' },
    { phase: '第二夜', text: '夜间行动结束，天亮后公布 4 号玩家死亡。' },
    { phase: '第二天', text: '3 号玩家被提名并以足够票数被处决。' },
    { phase: '对局结束', text: match.result === 'aborted' ? '本局异常终止，不计入胜率统计。' : `${match.result === 'win' ? (match.faction === 'good' ? '善良' : '邪恶') : (match.faction === 'good' ? '邪恶' : '善良')}阵营获胜。` },
  ],
}));
