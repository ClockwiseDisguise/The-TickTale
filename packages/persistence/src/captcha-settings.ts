import type { AccountId } from '@ticktale/core';
import type { PgDatabase, PgQueryResultHKT } from 'drizzle-orm/pg-core';
import * as schema from './postgres/schema/index.js';

export interface CaptchaSettings {
  readonly enabled: boolean;
  setEnabled(enabled: boolean, actorId: AccountId): Promise<void>;
}

/** 与准入开关一样，单进程内读取快照。管理员写入按顺序落库，成功后才切换校验策略。 */
export function createCaptchaSettings(enabled = true, save?: CaptchaSettings['setEnabled']): CaptchaSettings {
  let pending = Promise.resolve();
  return {
    get enabled() { return enabled; },
    setEnabled(next, actorId) {
      const write = pending.then(async () => {
        await save?.(next, actorId);
        enabled = next;
      });
      pending = write.catch(() => {});
      return write;
    },
  };
}

export async function createPostgresCaptchaSettings<TResult extends PgQueryResultHKT>(
  db: PgDatabase<TResult, typeof schema>, now: () => number,
): Promise<CaptchaSettings> {
  const table = schema.authSettings;
  const [row] = await db.select().from(table).limit(1);
  return createCaptchaSettings(row?.captchaEnabled ?? true, async (captchaEnabled, updatedBy) => {
    const values = { captchaEnabled, updatedBy, updatedAt: now() };
    await db.insert(table).values({ id: 'default', ...values })
      .onConflictDoUpdate({ target: table.id, set: values });
  });
}
