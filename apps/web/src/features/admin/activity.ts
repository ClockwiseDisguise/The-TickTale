import { useCallback } from 'react';
import { adminActivityResponseSchema, type AdminActivityQuery, type AdminActivityResponse } from '@ticktale/protocol';
import { http } from '../../shared/network';
import { queryString } from '../records/transport';
import { useArchiveRead } from '../records/useArchiveRead';

export const modes = { room: '联机', 'live-storytelling': '线下说书' };
export const periods = { today: '今天', yesterday: '昨天', week: '近 7 天', month: '近 30 天' };
export const gameStates = { running: '进行中', finished: '已完成', interrupted: '已中断' };
export type Mode = keyof typeof modes;
export type Period = keyof typeof periods;
export type Activity = AdminActivityResponse['items'][number];
export type HistoryFilter = Omit<AdminActivityQuery, 'offset' | 'limit' | 'view'> & { view: 'games' | 'spaces' | 'events' };
export type Destination = HistoryFilter | { view: 'detail'; gameId: string };
export type Explore = (target: Destination) => void;

const formatter = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit',
  day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
export const beijingTime = (at: number | null) => at === null ? '未知' : formatter.format(at);
export const historyPageSize = 30;

export function useActivity(filter: HistoryFilter, offset: number, live: boolean, onDenied: () => void) {
  const query = queryString({ ...filter, offset, limit: historyPageSize });
  const load = useCallback(async () => adminActivityResponseSchema.parse(await http('/admin/usage/history' + query)), [query]);
  return useArchiveRead(load, live && offset === 0, onDenied);
}
