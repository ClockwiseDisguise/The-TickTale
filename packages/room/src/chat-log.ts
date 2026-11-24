import type { AccountId, GameId } from '@ticktale/core';
import { RoomError } from './errors.js';

export const CHAT_MESSAGE_MAX_CODE_POINTS = 300;
export const CHAT_DEFAULT_PAGE_SIZE = 100;
/** 每账号 60s 内的消息上限；跨连接生效，弥补传输层的 per-connection 限流。 */
export const CHAT_ACCOUNT_BURST = 30;
export const CHAT_RATE_WINDOW_MS = 60_000;
/** 单局所有频道总条数预算，给纯内存存储一个可计算的上界。 */
export const CHAT_GAME_ENTRY_BUDGET = 20_000;

export interface ChatParticipant {
  readonly accountId: AccountId;
  readonly displayName: string;
  readonly avatar?: string;
}

export type ChatChannel =
  | { readonly kind: 'public' }
  | { readonly kind: 'direct'; readonly peer: ChatParticipant };

export interface ChatEntry {
  readonly seq: number;
  readonly at: number;
  readonly sender: ChatParticipant;
  /** 仅私聊填写。 */
  readonly recipient?: ChatParticipant;
  readonly body: string;
}

export interface ChatPage {
  readonly gameId: GameId;
  readonly entries: readonly ChatEntry[];
  /** 该频道已送达总条数。 */
  readonly head: number;
  readonly hasMore: boolean;
}

export interface ChatPageOptions {
  /** 频道内位置下标（从 0 开始），与日志分页同语义。 */
  readonly afterOffset: number;
  readonly limit: number;
}

export interface ChatLog {
  readonly gameId: GameId;
  readonly size: number;
  send(sender: ChatParticipant, channel: ChatChannel, body: string): ChatEntry;
  history(viewerId: AccountId, channel: ChatChannel, options: ChatPageOptions): ChatPage;
  /** Internal only. Includes all public chat and this account's direct threads. */
  authorizedCount(viewerId: AccountId): number;
  authorizedEntries(viewerId: AccountId): readonly ChatEntry[];
  clear(): void;
}

export interface ChatLogDeps {
  readonly gameId: GameId;
  readonly now: () => number;
  readonly maxEntries?: number;
}

const PUBLIC_KEY = 'public';

function directKey(left: AccountId, right: AccountId): string {
  return left < right ? `direct:${left}\u0000${right}` : `direct:${right}\u0000${left}`;
}

function channelKey(viewerId: AccountId, channel: ChatChannel): string {
  return channel.kind === 'public' ? PUBLIC_KEY : directKey(viewerId, channel.peer.accountId);
}

export function chatEntryId(gameId: GameId, entry: ChatEntry): string {
  const channel = entry.recipient ? [entry.sender.accountId, entry.recipient.accountId].sort() : PUBLIC_KEY;
  return `chat:${JSON.stringify([gameId, channel, entry.seq])}`;
}

function validateBody(value: string): string {
  const length = [...value].length;
  if (length === 0 || length > CHAT_MESSAGE_MAX_CODE_POINTS
    || value !== value.trim() || value !== value.normalize('NFC')
    || /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) {
    throw new RoomError('invalid-request', 'invalid chat text');
  }
  return value;
}

function copyEntry(entry: ChatEntry): ChatEntry {
  return {
    seq: entry.seq,
    at: entry.at,
    sender: { ...entry.sender },
    ...(entry.recipient ? { recipient: { ...entry.recipient } } : {}),
    body: entry.body,
  };
}

export function createChatLog(deps: ChatLogDeps): ChatLog {
  const maxEntries = deps.maxEntries ?? CHAT_GAME_ENTRY_BUDGET;
  if (!Number.isSafeInteger(maxEntries) || maxEntries <= 0) {
    throw new RoomError('invalid-configuration', 'invalid chat budget');
  }
  const channels = new Map<string, ChatEntry[]>();
  const directEntries = new Map<AccountId, ChatEntry[]>();
  const rates = new Map<AccountId, number[]>();
  let total = 0;

  const entriesOf = (key: string): ChatEntry[] => {
    let entries = channels.get(key);
    if (!entries) {
      entries = [];
      channels.set(key, entries);
    }
    return entries;
  };
  const admit = (accountId: AccountId, at: number): void => {
    const hits = (rates.get(accountId) ?? []).filter(time => time > at - CHAT_RATE_WINDOW_MS);
    if (hits.length >= CHAT_ACCOUNT_BURST) {
      rates.set(accountId, hits);
      throw new RoomError('rate-limited', 'chat is too frequent');
    }
    hits.push(at);
    rates.set(accountId, hits);
  };

  return {
    gameId: deps.gameId,
    get size() { return total; },
    send(sender, channel, body) {
      if (channel.kind === 'direct' && channel.peer.accountId === sender.accountId) {
        throw new RoomError('invalid-request', 'cannot message yourself');
      }
      const text = validateBody(body);
      const at = deps.now();
      admit(sender.accountId, at);
      if (total >= maxEntries) throw new RoomError('rate-limited', 'chat budget is exhausted');
      const entries = entriesOf(channelKey(sender.accountId, channel));
      const entry: ChatEntry = {
        seq: entries.length + 1,
        at,
        sender: { accountId: sender.accountId, displayName: sender.displayName, ...(sender.avatar ? { avatar: sender.avatar } : {}) },
        ...(channel.kind === 'direct'
          ? { recipient: { accountId: channel.peer.accountId, displayName: channel.peer.displayName, ...(channel.peer.avatar ? { avatar: channel.peer.avatar } : {}) } }
          : {}),
        body: text,
      };
      entries.push(entry);
      if (entry.recipient) {
        for (const { accountId } of [entry.sender, entry.recipient]) {
          let direct = directEntries.get(accountId);
          if (!direct) { direct = []; directEntries.set(accountId, direct); }
          direct.push(entry);
        }
      }
      total += 1;
      return copyEntry(entry);
    },
    history(viewerId, channel, options) {
      if (!Number.isSafeInteger(options.afterOffset) || options.afterOffset < 0) {
        throw new RoomError('invalid-request', 'invalid chat offset');
      }
      if (!Number.isSafeInteger(options.limit) || options.limit <= 0) {
        throw new RoomError('invalid-request', 'invalid chat page size');
      }
      if (channel.kind === 'direct' && channel.peer.accountId === viewerId) {
        throw new RoomError('invalid-request', 'cannot message yourself');
      }
      const entries = channels.get(channelKey(viewerId, channel)) ?? [];
      const page = entries.slice(options.afterOffset, options.afterOffset + options.limit);
      return {
        gameId: deps.gameId,
        entries: page.map(copyEntry),
        head: entries.length,
        hasMore: options.afterOffset + page.length < entries.length,
      };
    },
    authorizedCount(viewerId) {
      return (channels.get(PUBLIC_KEY)?.length ?? 0) + (directEntries.get(viewerId)?.length ?? 0);
    },
    authorizedEntries(viewerId) {
      return [...(channels.get(PUBLIC_KEY) ?? []), ...(directEntries.get(viewerId) ?? [])].map(copyEntry);
    },
    clear() {
      channels.clear();
      directEntries.clear();
      rates.clear();
      total = 0;
    },
  };
}
