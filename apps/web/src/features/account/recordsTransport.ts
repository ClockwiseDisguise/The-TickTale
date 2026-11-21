import {
  accountGamesResponseSchema, accountStatsSchema, gameDetailSchema, gameFavoriteResponseSchema, gameJournalPageSchema,
} from '@ticktale/protocol';
import { http } from '../../shared/network';

export const loadHistory = async (accountId: string) => accountGamesResponseSchema.parse(await http(`/accounts/${encodeURIComponent(accountId)}/games`));
export const loadGameDetail = async (accountId: string, gameId: string) => gameDetailSchema.parse(
  await http(`/accounts/${encodeURIComponent(accountId)}/games/${encodeURIComponent(gameId)}`),
);
export const loadGameJournal = async (accountId: string, gameId: string, afterSeq: number) => gameJournalPageSchema.parse(
  await http(`/accounts/${encodeURIComponent(accountId)}/games/${encodeURIComponent(gameId)}/journal?afterSeq=${afterSeq}`),
);
export const loadStats = async (accountId: string) => accountStatsSchema.parse(await http(`/accounts/${encodeURIComponent(accountId)}/stats`));
export const setFavorite = async (gameId: string, favorite: boolean) => gameFavoriteResponseSchema.parse(
  await http(`/accounts/me/games/${encodeURIComponent(gameId)}/favorite`, undefined, favorite ? 'PUT' : 'DELETE'),
);
