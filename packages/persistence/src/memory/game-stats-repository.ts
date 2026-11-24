import type { AccountId, Alignment, GameId, JournalEntry, RoleId } from '@ticktale/core';
import type {
  GameArchiveRepository, GameDetail, GameDetailPlayer, GameHistory, GameHistoryEntry, GameJournalRead, GameResult, GameStatsCount,
  GameStatsRepository, GameStatsSummary, SetFavoriteResult,
} from '@ticktale/accounts';
import { MAX_FAVORITE_GAMES, MAX_RECENT_GAMES } from '@ticktale/accounts';
import { archiveOutcome, legacyArchive, legacyArchiveEvents } from '../game-archive.js';
import { journalPage } from '../journal-page.js';
import { createInMemoryGameArchiveRepository } from './game-archive-repository.js';

interface StoredResult {
  role: RoleId;
  alignment: Alignment;
  won: boolean;
  favorited: boolean;
}

interface StoredGame {
  winner: Alignment;
  endedAt: number;
  /** 终局参与者快照独立于账号窗口。 */
  players: readonly GameDetailPlayer[];
  participants: ReadonlySet<AccountId>;
  journal: readonly JournalEntry[];
}

interface Totals {
  games: number;
  wins: number;
  goodGames: number;
  goodWins: number;
  evilGames: number;
  evilWins: number;
  roles: Map<RoleId, GameStatsCount>;
}

/**
 * 单进程内存账本，只用于开发和测试；共享档案、窗口引用与累计计数的语义
 * 与 PostgreSQL 实现一致。
 */
export function createInMemoryGameStatsRepository(
  archive: GameArchiveRepository = createInMemoryGameArchiveRepository(),
): GameStatsRepository {
  const byAccount = new Map<AccountId, Map<GameId, StoredResult>>();
  const byGame = new Map<GameId, StoredGame>();
  const totals = new Map<AccountId, Totals>();
  const pending = new Map<GameId, Promise<void>>();

  const entryOf = (gameId: GameId, result: StoredResult): GameHistoryEntry => ({
    gameId,
    role: result.role,
    alignment: result.alignment,
    won: result.won,
    endedAt: byGame.get(gameId)!.endedAt,
    favorited: result.favorited,
  });

  const entriesOf = (accountId: AccountId): GameHistoryEntry[] => {
    const account = byAccount.get(accountId);
    if (!account) return [];
    return [...account.entries()]
      .map(([gameId, result]) => entryOf(gameId, result))
      .sort((left, right) => right.endedAt - left.endedAt || right.gameId.localeCompare(left.gameId));
  };

  const remove = (accountId: AccountId, gameId: GameId): void => {
    const account = byAccount.get(accountId);
    if (!account) return;
    account.delete(gameId);
    if (account.size === 0) byAccount.delete(accountId);
  };

  /** 只裁非收藏引用；收藏可以落在最近窗口之外。 */
  const prune = (accountId: AccountId): void => {
    const stale = entriesOf(accountId).slice(MAX_RECENT_GAMES).filter(entry => !entry.favorited);
    for (const entry of stale) remove(accountId, entry.gameId);
  };

  const increment = (player: GameResult['players'][number]): void => {
    let account = totals.get(player.accountId);
    if (!account) {
      account = { games: 0, wins: 0, goodGames: 0, goodWins: 0, evilGames: 0, evilWins: 0, roles: new Map() };
      totals.set(player.accountId, account);
    }
    const win = player.won ? 1 : 0;
    const good = player.alignment === 'good';
    account.games += 1;
    account.wins += win;
    if (good) {
      account.goodGames += 1;
      account.goodWins += win;
    } else {
      account.evilGames += 1;
      account.evilWins += win;
    }
    const role = account.roles.get(player.role) ?? { games: 0, wins: 0 };
    account.roles.set(player.role, { games: role.games + 1, wins: role.wins + win });
  };

  const record = async (result: GameResult): Promise<void> => {
    const existing = await archive.detail({ kind: 'admin' }, result.gameId);
    if (existing && existing.roster !== 'human') return;
    if (!existing || existing.source === 'legacy') {
      const archived = legacyArchive(result);
      await archive.start(archived);
      await archive.upsertEvents(result.gameId, legacyArchiveEvents(result));
      await archive.update(result.gameId, { ...archiveOutcome(result, archived.participants), revealed: true, incomplete: true });
    } else {
      await archive.update(result.gameId, archiveOutcome(result, existing.participants));
    }
    const confirmed = await archive.detail({ kind: 'admin' }, result.gameId);
    byGame.set(result.gameId, {
      winner: confirmed?.winner ?? result.winner,
      endedAt: confirmed?.endedAt ?? result.endedAt,
      players: result.players.map(({ seat, displayName, role, alignment, won, alive }) => (
        { seat, displayName, role, alignment, won, alive }
      )).sort((left, right) => left.seat - right.seat),
      participants: new Set(result.players.map(player => player.accountId)),
      journal: [...result.journal],
    });
    const changed = new Set<AccountId>();
    for (const player of result.players) {
      let account = byAccount.get(player.accountId);
      if (!account) {
        account = new Map();
        byAccount.set(player.accountId, account);
      }
      if (account.has(result.gameId)) continue;
      account.set(result.gameId, {
        role: player.role, alignment: player.alignment, won: player.won, favorited: false,
      });
      increment(player);
      changed.add(player.accountId);
    }
    for (const accountId of changed) prune(accountId);
  };

  return {
    async record(result) {
      if (result.players.length === 0 || byGame.has(result.gameId)) return;
      const inFlight = pending.get(result.gameId);
      if (inFlight) return inFlight;
      const work = record(result);
      pending.set(result.gameId, work);
      try {
        await work;
      } finally {
        pending.delete(result.gameId);
      }
    },
    async summary(accountId): Promise<GameStatsSummary> {
      const account = totals.get(accountId);
      const good: GameStatsCount | undefined = account && account.goodGames > 0
        ? { games: account.goodGames, wins: account.goodWins } : undefined;
      const evil: GameStatsCount | undefined = account && account.evilGames > 0
        ? { games: account.evilGames, wins: account.evilWins } : undefined;
      return {
        total: { games: account?.games ?? 0, wins: account?.wins ?? 0 },
        byAlignment: { ...(good ? { good } : {}), ...(evil ? { evil } : {}) },
        byRole: account ? [...account.roles].map(([role, count]) => ({ role, ...count })) : [],
      };
    },
    async history(accountId): Promise<GameHistory> {
      const entries = entriesOf(accountId);
      return {
        recent: entries.slice(0, MAX_RECENT_GAMES),
        favorites: entries.filter(entry => entry.favorited),
      };
    },
    async detail(accountId, gameId): Promise<GameDetail | undefined> {
      if (!byAccount.get(accountId)?.has(gameId)) return undefined;
      const game = byGame.get(gameId);
      if (!game) return undefined;
      return { gameId, winner: game.winner, endedAt: game.endedAt, players: game.players };
    },
    async journal(viewerId, ownerId, gameId, afterSeq, limit): Promise<GameJournalRead> {
      if (!byAccount.get(ownerId)?.has(gameId)) return 'not-found';
      const game = byGame.get(gameId);
      if (!game) return 'not-found';
      // 本人豁免参与者校验：兼容参与者快照表出现之前结束的旧局。
      if (viewerId !== ownerId && !game.participants.has(viewerId)) return 'forbidden';
      const ordered = game.journal.filter(entry => entry.seq > afterSeq).sort((left, right) => left.seq - right.seq);
      return journalPage(ordered, limit);
    },
    async setFavorite(accountId, gameId, favorited): Promise<SetFavoriteResult> {
      const account = byAccount.get(accountId);
      const current = account?.get(gameId);
      if (!current) return 'not-found';
      if (current.favorited === favorited) return 'unchanged';
      if (favorited) {
        const count = [...(account?.values() ?? [])].filter(result => result.favorited).length;
        if (count >= MAX_FAVORITE_GAMES) return 'limit-reached';
      }
      current.favorited = favorited;
      if (!favorited) prune(accountId);
      return 'updated';
    },
  };
}
