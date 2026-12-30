import type { AccountId } from '@ticktale/core';
import type { CustomScriptRecord } from './ports.js';

export type ScriptOrigin = {
  publicationId: string;
  revision: number;
  author: string;
  publisher: string;
};

export type ScriptPublication = {
  id: string;
  revision: number;
  description: string;
  status: 'published' | 'withdrawn' | 'removed';
};

export type ScriptSnapshot = Pick<CustomScriptRecord, 'name' | 'roles' | 'minPlayers' | 'maxPlayers'> & {
  author: string;
  publisher: string;
  playable: number[];
};

export type PublishedScript = ScriptPublication & {
  publisherId: AccountId;
  sourceId: string;
  snapshot: ScriptSnapshot;
  publishedAt: number;
};

export type ReportReason = 'spam' | 'abuse' | 'credit' | 'other';
export type PoolViewer = { id: AccountId; admin: boolean };
export type PoolQuery = {
  q?: string;
  role?: string;
  players?: number;
  sort: 'newest' | 'popular';
  scope: 'all' | 'mine' | 'reported';
  offset: number;
  limit: number;
};
export type PoolEntry = Pick<PublishedScript, 'id' | 'revision' | 'description' | 'snapshot' | 'publishedAt'> & {
  mine: boolean;
  collected: boolean;
  collections: number;
  reported: boolean;
  reports?: Partial<Record<ReportReason, number>>;
};

export type PublishInput = {
  entry: PublishedScript;
  sourceUpdatedAt: number;
  previous: number;
  restoring?: boolean;
  limit: number;
};
export type PoolAction = { id: string; revision: number } & (
  | { action: 'collect'; copyId: string; now: number; limit: number }
  | { action: 'report'; reason: ReportReason }
  | { action: 'withdraw' | 'takedown' | 'dismiss' }
);
export type PoolResult = 'ok' | 'missing' | 'forbidden' | 'conflict' | 'library-full' | 'pool-full' | 'removed';

export interface ScriptPoolRepository {
  list(viewer: PoolViewer | undefined, query: PoolQuery): Promise<{ items: PoolEntry[]; more: boolean }>;
  publish(input: PublishInput): Promise<PoolResult>;
  act(viewer: PoolViewer, action: PoolAction): Promise<PoolResult>;
}

/** 发布和收录都只复制白名单字段。公共 ID 不能用于按 ID 读取原稿或其派生链。 */
export function collectCopy(entry: PublishedScript, accountId: AccountId, id: string, now: number): CustomScriptRecord {
  const { name, roles, minPlayers, maxPlayers, author, publisher } = entry.snapshot;
  return {
    id, creatorId: accountId, name, roles: [...roles], minPlayers, maxPlayers,
    derivedFromId: null, createdAt: now, updatedAt: now,
    origin: { publicationId: entry.id, revision: entry.revision, author, publisher },
  };
}

export function publicationInfo({ id, revision, status, description }: ScriptPublication): ScriptPublication {
  return { id, revision, status, description };
}

export function checkPublish(input: PublishInput, source: Pick<CustomScriptRecord, 'updatedAt' | 'name' | 'roles' | 'minPlayers' | 'maxPlayers'> | undefined,
  existing: PublishedScript | undefined, count: number): PoolResult {
  if (!source) return 'forbidden';
  if (existing?.status === 'removed') return 'removed';
  // 撤回不会改变内容版本。撤回前打开的更新弹窗不能把剧本意外重新上架。
  if (!!input.restoring !== (existing?.status === 'withdrawn')) return 'conflict';
  const { snapshot } = input.entry;
  if ((existing?.revision ?? 0) !== input.previous || source.updatedAt !== input.sourceUpdatedAt
    || source.name !== snapshot.name || source.minPlayers !== snapshot.minPlayers || source.maxPlayers !== snapshot.maxPlayers
    || source.roles.length !== snapshot.roles.length || source.roles.some((role, i) => role !== snapshot.roles[i])) return 'conflict';
  if (existing?.status !== 'published' && count >= input.limit) return 'pool-full';
  return 'ok';
}

export function checkAction(viewer: PoolViewer, action: PoolAction, entry: PublishedScript): PoolResult {
  if (entry.status !== 'published') return 'missing';
  if (entry.revision !== action.revision) return 'conflict';
  const mine = viewer.id === entry.publisherId;
  switch (action.action) {
    case 'withdraw': return mine ? 'ok' : 'forbidden';
    case 'takedown':
    case 'dismiss': return viewer.admin ? 'ok' : 'forbidden';
    case 'report': return mine ? 'forbidden' : 'ok';
    case 'collect': return 'ok';
  }
}
