import type { GameRecordListQuery } from '@ticktale/protocol';

export const modes = { room: '联机', 'live-storytelling': '线下说书' };
export const periods = { today: '今天', yesterday: '昨天', week: '近 7 天', month: '近 30 天' };
export const gameStates = { running: '进行中', finished: '已完成', interrupted: '已中断' };
export type InterruptionFilter = NonNullable<GameRecordListQuery['interruptionReason']>;
export const interruptionLabels: Record<InterruptionFilter, string> = {
  'guest-exit': '游客清除本局', 'guest-expired': '游客进度过期', restart: '重新开始',
  'save-switch': '切换存档', 'save-delete': '删除存档', 'server-restart': '服务重启', error: '运行异常', unknown: '原因未记录',
};
export function interruptionLabel(game: { status: string | null; interruptionReason?: InterruptionFilter }) {
  return game.status === 'interrupted' ? interruptionLabels[game.interruptionReason ?? 'unknown'] : undefined;
}
export type Mode = keyof typeof modes;
export type Period = keyof typeof periods;
export type GameFilter = {
  view: 'games'; mode?: Mode; period?: Period; status?: keyof typeof gameStates; roomId?: string; interruptionReason?: InterruptionFilter;
  analytics?: Omit<GameRecordListQuery, 'limit'>; title?: string;
};
export type Destination = GameFilter | { view: 'detail'; gameId: string };
export type Explore = (target: Destination) => void;

const formatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export const beijingTime = (at: number | null) => at === null ? '未知' : formatter.format(at);
