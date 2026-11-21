import {
  JOURNAL_HISTORY_PAGE_SIZE, type AccountId, type Alignment, type GameId, type JournalEntry, type RoleId,
} from '@ticktale/core';
import { AccountError } from '../errors.js';

/** 每个账号按时间保留的最近对局数；收藏可额外留在这个窗口之外，但收藏本身另有上限。 */
export const MAX_RECENT_GAMES = 20;
export const MAX_FAVORITE_GAMES = 20;

/** 一局中某个账号的最终身份与结果；由房间层在终局时提供。 */
export interface GamePlayerResult {
  readonly accountId: AccountId;
  readonly seat: number;
  readonly displayName: string;
  readonly role: RoleId;
  readonly alignment: Alignment;
  readonly won: boolean;
  readonly alive: boolean;
}

/** 一局已结束的对局；日志是封卷后的完整真相，重复落库保留首次写入。 */
export interface GameResult {
  readonly gameId: GameId;
  readonly winner: Alignment;
  readonly endedAt: number;
  readonly players: readonly GamePlayerResult[];
  readonly journal: readonly JournalEntry[];
}

/** 原始计数；胜率由消费方按 wins / games 自行换算。 */
export interface GameStatsCount {
  readonly games: number;
  readonly wins: number;
}

export interface GameStatsSummary {
  readonly total: GameStatsCount;
  readonly byAlignment: Readonly<Partial<Record<Alignment, GameStatsCount>>>;
  readonly byRole: readonly (GameStatsCount & { readonly role: RoleId })[];
}

/** 空维度补齐后的对外统计。 */
export interface AccountStats {
  readonly total: GameStatsCount;
  readonly byAlignment: Readonly<Record<Alignment, GameStatsCount>>;
  readonly byRole: readonly (GameStatsCount & { readonly role: RoleId })[];
}

/** 对局回顾中的一条账号视角记录；不含其他玩家的私密信息。 */
export interface GameHistoryEntry {
  readonly gameId: GameId;
  readonly role: RoleId;
  readonly alignment: Alignment;
  readonly won: boolean;
  readonly endedAt: number;
  readonly favorited: boolean;
}

/** 最近窗口与会话收藏分开返回；同一局可能同时出现在两边。 */
export interface GameHistory {
  readonly recent: readonly GameHistoryEntry[];
  readonly favorites: readonly GameHistoryEntry[];
}

/** 对局详情中的一名参与者；昵称是入房时的快照（终局写入），不含账号 id 等身份信息。 */
export interface GameDetailPlayer {
  readonly seat: number;
  readonly displayName: string;
  readonly role: RoleId;
  readonly alignment: Alignment;
  readonly won: boolean;
  readonly alive: boolean;
}

/** 终局公开结算信息；目标是账号仍保留该局引用时才可读取。 */
export interface GameDetail {
  readonly gameId: GameId;
  readonly winner: Alignment;
  readonly endedAt: number;
  readonly players: readonly GameDetailPlayer[];
}

/** 真相日志的一页；游标是上一页最后一条的 seq。 */
export interface GameJournalPage {
  readonly gameId: GameId;
  readonly entries: readonly JournalEntry[];
  readonly hasMore: boolean;
}

/** 仓库回答可见性：无本人引用、非参与者，或一页日志。 */
export type GameJournalRead = 'not-found' | 'forbidden' | {
  readonly entries: readonly JournalEntry[];
  readonly hasMore: boolean;
};

export type SetFavoriteResult = 'updated' | 'unchanged' | 'not-found' | 'limit-reached';

/**
 * 对局战绩账本：共享对局记录 + 账号引用。`(accountId, gameId)` 幂等，
 * 重复结束同一局不会重复计数；最近窗口裁剪由仓库负责，累计统计单独保存。
 */
export interface GameStatsRepository {
  record(result: GameResult): Promise<void>;
  summary(accountId: AccountId): Promise<GameStatsSummary>;
  history(accountId: AccountId): Promise<GameHistory>;
  /** 账号仍保留该局引用时返回终局快照；引用已滑出窗口或对局不存在时返回 undefined。 */
  detail(accountId: AccountId, gameId: GameId): Promise<GameDetail | undefined>;
  /**
   * 读取一页真相日志：owner 仍保留该局引用才可读，查看者须是该局入座玩家（owner 豁免，
   * 兼容无参与者快照的旧局）。旧局没有日志时返回空页而不是 not-found。
   */
  journal(viewerId: AccountId, ownerId: AccountId, gameId: GameId, afterSeq: number, limit: number): Promise<GameJournalRead>;
  setFavorite(accountId: AccountId, gameId: GameId, favorited: boolean): Promise<SetFavoriteResult>;
}

export interface GameStatsService {
  recordGame(result: GameResult): Promise<void>;
  getStats(accountId: AccountId): Promise<AccountStats>;
  getHistory(accountId: AccountId): Promise<GameHistory>;
  getDetail(accountId: AccountId, gameId: GameId): Promise<GameDetail>;
  getJournal(viewerId: AccountId, ownerId: AccountId, gameId: GameId, afterSeq: number): Promise<GameJournalPage>;
  setFavorite(accountId: AccountId, gameId: GameId, favorited: boolean): Promise<void>;
}

/** 统计口径集中在账号包，仓库只负责存取与分组。 */
export function createGameStatsService(repository: GameStatsRepository): GameStatsService {
  return {
    recordGame: result => repository.record(result),
    async getStats(accountId) {
      const summary = await repository.summary(accountId);
      return {
        total: summary.total,
        byAlignment: {
          good: summary.byAlignment.good ?? { games: 0, wins: 0 },
          evil: summary.byAlignment.evil ?? { games: 0, wins: 0 },
        },
        byRole: [...summary.byRole].sort((left, right) => right.games - left.games || left.role.localeCompare(right.role)),
      };
    },
    getHistory: accountId => repository.history(accountId),
    async getDetail(accountId, gameId) {
      const detail = await repository.detail(accountId, gameId);
      if (!detail) throw new AccountError('game-record-not-found', 'game record not found');
      return detail;
    },
    async getJournal(viewerId, ownerId, gameId, afterSeq) {
      const result = await repository.journal(viewerId, ownerId, gameId, afterSeq, JOURNAL_HISTORY_PAGE_SIZE);
      if (result === 'not-found') throw new AccountError('game-record-not-found', 'game record not found');
      if (result === 'forbidden') throw new AccountError('game-record-forbidden', 'game journal is restricted to participants');
      return { gameId, entries: result.entries, hasMore: result.hasMore };
    },
    async setFavorite(accountId, gameId, favorited) {
      const result = await repository.setFavorite(accountId, gameId, favorited);
      if (result === 'not-found') throw new AccountError('game-record-not-found', 'game record not found');
      if (result === 'limit-reached') throw new AccountError('favorite-limit-reached', 'favorite limit reached');
    },
  };
}
