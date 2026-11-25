import {
  adminGameRecordDetailSchema, adminGameRecordListSchema, gameRecordDetailSchema, gameRecordEventsSchema,
  gameRecordListSchema, type GameRecordEventsDto,
} from '@ticktale/protocol';
import { http } from '../../shared/network';

export type Query = Record<string, string | number | boolean | undefined>;
export function queryString(values: Query) {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(values)) {
    if (value !== '' && value !== undefined) params.set(key, String(value));
  }
  const query = params.toString();
  return query ? '?' + query : '';
}
const gamesPath = (admin: boolean) => admin ? '/admin/games' : '/games';
export async function games(admin: boolean, search: string) {
  const result = await http(gamesPath(admin) + search);
  return admin ? adminGameRecordListSchema.parse(result) : gameRecordListSchema.parse(result);
}
export async function gameDetail(admin: boolean, id: string) {
  const result = await http(gamesPath(admin) + '/' + encodeURIComponent(id));
  return admin ? adminGameRecordDetailSchema.parse(result) : gameRecordDetailSchema.parse(result);
}
export async function gameEvents(admin: boolean, id: string, cursor: GameRecordEventsDto['nextCursor']) {
  const search = cursor ? queryString({ scope: cursor.scope, afterOrder: cursor.order }) : '';
  return gameRecordEventsSchema.parse(await http(gamesPath(admin) + '/' + encodeURIComponent(id) + '/events' + search));
}
