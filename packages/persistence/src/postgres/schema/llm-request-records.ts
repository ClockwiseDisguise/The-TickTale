import type {
  LlmActorKind, LlmAttemptKind, LlmExecutionStatus, LlmParseStatus, LlmRequestError, LlmRequestStatus, LlmRequestUsage,
} from '@ticktale/accounts';
import type { GameId, RoomId } from '@ticktale/core';
import { sql } from 'drizzle-orm';
import { bigint, boolean, customType, index, integer, jsonb, pgTable, text } from 'drizzle-orm/pg-core';
import { gameRecords } from './game-results.js';

type ArchivedText = { text: string } | { base64: string };

function writeArchivedText(value: string): string {
  // JSONB 不接受 NUL 或无效代理字符，保留这些内容的原始 UTF-16 序列。
  return JSON.stringify(/[\u0000\uD800-\uDFFF]/u.test(value)
    ? { base64: Buffer.from(value, 'utf16le').toString('base64') } : { text: value });
}

function readArchivedText(driver: string | ArchivedText): string {
  // 对象包装明确区分已解析的 JSONB 对象与原本恰好是 JSON 的正文字符串。
  const value = typeof driver === 'string' ? JSON.parse(driver) as ArchivedText : driver;
  return 'text' in value ? value.text : Buffer.from(value.base64, 'base64').toString('utf16le');
}

const archiveText = customType<{ data: string; driverData: string | ArchivedText }>({
  dataType: () => 'jsonb', toDriver: writeArchivedText, fromDriver: readArchivedText,
});

function archivedJson<T>() {
  return customType<{ data: T; driverData: string | ArchivedText }>({
    dataType: () => 'jsonb',
    toDriver: value => writeArchivedText(JSON.stringify(value)),
    fromDriver: value => JSON.parse(readArchivedText(value)) as T,
  });
}

const archiveJson = archivedJson<unknown>();
const archiveError = archivedJson<LlmRequestError>();

export const llmRequestRecords = pgTable('llm_request_records', {
  attemptId: text('attempt_id').primaryKey(),
  requestId: text('request_id').notNull(),
  kind: text('kind').$type<LlmAttemptKind>().notNull(),
  gameId: text('game_id').$type<GameId>().notNull().references(() => gameRecords.gameId, { onDelete: 'cascade' }),
  roomId: text('room_id').$type<RoomId>().notNull(),
  actorId: text('actor_id').notNull(),
  actorKind: text('actor_kind').$type<LlmActorKind>().notNull(),
  roleId: text('role_id'),
  seat: integer('seat'),
  day: integer('day').notNull(),
  task: text('task').notNull(),
  model: text('model').notNull(),
  provider: text('provider'),
  promptDigest: text('prompt_digest'),
  contentDigest: text('content_digest'),
  startedAt: bigint('started_at', { mode: 'number' }).notNull(),
  completedAt: bigint('completed_at', { mode: 'number' }),
  durationMs: integer('duration_ms'),
  usage: jsonb('usage').$type<LlmRequestUsage>(),
  status: text('status').$type<LlmRequestStatus>().notNull(),
  parseStatus: text('parse_status').$type<LlmParseStatus>().notNull(),
  executionStatus: text('execution_status').$type<LlmExecutionStatus>().notNull(),
  expired: boolean('expired').notNull().default(false),
  requestBody: archiveText('request_body'),
  responseBody: archiveText('response_body'),
  responseText: archiveText('response_text'),
  parsedResult: archiveJson('parsed_result'),
  executionResult: archiveJson('execution_result'),
  error: archiveError('error'),
}, (table) => [
  index('llm_request_records_started_idx').on(table.startedAt.desc(), sql`${table.attemptId} collate "C" desc`),
  index('llm_request_records_game_started_idx').on(table.gameId, table.startedAt.desc(), sql`${table.attemptId} collate "C" desc`),
  index('llm_request_records_unexpired_idx').on(table.startedAt).where(sql`not ${table.expired}`),
]);
