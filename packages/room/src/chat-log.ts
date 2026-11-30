import type { AccountId, GameId } from '@ticktale/core';
import { RoomError } from './errors.js';

export const CHAT_MESSAGE_MAX_CODE_POINTS = 300;
export const CHAT_DEFAULT_PAGE_SIZE = 100;
/** 每账号 60s 内的消息上限；跨连接生效，弥补传输层的 per-connection 限流。 */
export const CHAT_ACCOUNT_BURST = 30;
export const CHAT_RATE_WINDOW_MS = 60_000;
/** 单个房间所有频道总条数预算，给纯内存存储一个可计算的上界。 */
export const CHAT_GAME_ENTRY_BUDGET = 20_000;

/** 只留身份：头像与头像框由展示层按房间成员快照或公开资料解析。 */
export interface ChatParticipant {
  readonly accountId: AccountId;
  readonly displayName: string;
}

export type ChatChannel =
  | { readonly kind: 'public' }
  | { readonly kind: 'evil' }
  | { readonly kind: 'direct'; readonly peer: ChatParticipant };

export interface ChatEntry {
  /** 发言时的对局位置；开局前的房间聊天不填写。 */
  readonly game?: { readonly id: GameId; readonly day: number; readonly phase: 'day' | 'night' };
  readonly group?: 'evil';
  readonly seq: number;
  readonly at: number;
  readonly sender: ChatParticipant;
  /** 仅私聊填写。 */
  readonly recipient?: ChatParticipant;
  readonly body: string;
}

export interface ChatPage {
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
  readonly size: number;
  send(sender: ChatParticipant, channel: ChatChannel, body: string, game?: ChatEntry['game']): ChatEntry;
  history(viewerId: AccountId, channel: ChatChannel, options: ChatPageOptions): ChatPage;
  clear(): void;
}

export interface ChatLogDeps {
  readonly now: () => number;
  readonly maxEntries?: number;
}

const PUBLIC_KEY = 'public';

function directKey(left: AccountId, right: AccountId): string {
  return left < right ? `direct:${left}\u0000${right}` : `direct:${right}\u0000${left}`;
}

function channelKey(viewerId: AccountId, channel: ChatChannel): string {
  return channel.kind === 'direct' ? directKey(viewerId, channel.peer.accountId) : channel.kind;
}

export function chatEntryId(gameId: GameId, entry: ChatEntry): string {
  const channel = entry.group ?? (entry.recipient ? [entry.sender.accountId, entry.recipient.accountId].sort() : PUBLIC_KEY);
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
    ...(entry.game ? { game: { ...entry.game } } : {}),
    ...(entry.group ? { group: entry.group } : {}),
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
    get size() { return total; },
    send(sender, channel, body, game) {
      if (channel.kind === 'direct' && channel.peer.accountId === sender.accountId) {
        throw new RoomError('invalid-request', 'cannot message yourself');
      }
      const text = validateBody(body);
      const at = deps.now();
      admit(sender.accountId, at);
      if (total >= maxEntries) throw new RoomError('rate-limited', 'chat budget is exhausted');
      const entries = entriesOf(channelKey(sender.accountId, channel));
      const entry: ChatEntry = {
        ...(game ? { game: { ...game } } : {}),
        ...(channel.kind === 'evil' ? { group: 'evil' as const } : {}),
        seq: entries.length + 1,
        at,
        sender: { accountId: sender.accountId, displayName: sender.displayName },
        ...(channel.kind === 'direct'
          ? { recipient: { accountId: channel.peer.accountId, displayName: channel.peer.displayName } }
          : {}),
        body: text,
      };
      entries.push(entry);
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
        entries: page.map(copyEntry),
        head: entries.length,
        hasMore: options.afterOffset + page.length < entries.length,
      };
    },
    clear() {
      channels.clear();
      rates.clear();
      total = 0;
    },
  };
}
