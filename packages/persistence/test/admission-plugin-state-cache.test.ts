import type { AdmissionPluginState, AdmissionPluginStateRepository } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';
import { describe, expect, it, vi } from 'vitest';
import { createCachedAdmissionPluginStateRepository, createInMemoryAdmissionPluginStateRepository } from '../src/index.js';

const admin = 'admin-1' as AccountId;

/** 记录底层调用次数与顺序的替身；行为与真实适配器一致，只多一层计数。 */
function createSpyRepository() {
  const inner = createInMemoryAdmissionPluginStateRepository();
  const list = vi.fn(inner.list);
  const set = vi.fn(inner.set);
  return { repository: { list, set } as AdmissionPluginStateRepository, list, set };
}

describe('cached admission plugin state repository', () => {
  it('reads the underlying repository once and serves later reads from memory', async () => {
    const spy = createSpyRepository();
    await spy.repository.set('open', false, admin, 1_000);
    const cached = createCachedAdmissionPluginStateRepository(spy.repository);

    expect(await cached.list()).toEqual([{ pluginId: 'open', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin }]);
    expect(await cached.list()).toEqual([{ pluginId: 'open', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin }]);
    expect(spy.list).toHaveBeenCalledTimes(1);
  });

  it('shares a single load between concurrent readers', async () => {
    const spy = createSpyRepository();
    const cached = createCachedAdmissionPluginStateRepository(spy.repository);

    await Promise.all([cached.list(), cached.list(), cached.list()]);
    expect(spy.list).toHaveBeenCalledTimes(1);
  });

  it('writes through to the underlying repository and reflects the new state immediately', async () => {
    const spy = createSpyRepository();
    const cached = createCachedAdmissionPluginStateRepository(spy.repository);
    await cached.list();

    expect(await cached.set('invitation-code', false, admin, 2_000))
      .toEqual({ pluginId: 'invitation-code', disabledAt: 2_000, updatedAt: 2_000, updatedBy: admin });
    expect(spy.set).toHaveBeenCalledTimes(1);
    expect(await cached.list()).toEqual([{ pluginId: 'invitation-code', disabledAt: 2_000, updatedAt: 2_000, updatedBy: admin }]);
    expect(spy.list).toHaveBeenCalledTimes(1);
    // 底层也落了行：重启后由它恢复，内存只是请求期的读视图。
    expect(await spy.repository.list()).toEqual([{ pluginId: 'invitation-code', disabledAt: 2_000, updatedAt: 2_000, updatedBy: admin }]);
  });

  it('keeps memory unchanged when the underlying write fails', async () => {
    const spy = createSpyRepository();
    await spy.repository.set('open', false, admin, 1_000);
    const cached = createCachedAdmissionPluginStateRepository(spy.repository);
    await cached.list();
    spy.set.mockRejectedValueOnce(new Error('write failed'));

    await expect(cached.set('open', true, admin, 2_000)).rejects.toThrow('write failed');
    expect(await cached.list()).toEqual([{ pluginId: 'open', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin }]);
  });

  it('never degrades to an empty list when the first load fails, and retries afterwards', async () => {
    const spy = createSpyRepository();
    await spy.repository.set('open', false, admin, 1_000);
    spy.list.mockRejectedValueOnce(new Error('read failed'));
    const cached = createCachedAdmissionPluginStateRepository(spy.repository);

    // 读失败必须抛出：空列表等于「全部启用」，会把已被关闭的通道重新打开。
    await expect(cached.list()).rejects.toThrow('read failed');
    expect(await cached.list()).toEqual([{ pluginId: 'open', disabledAt: 1_000, updatedAt: 1_000, updatedBy: admin }]);
    expect(spy.list).toHaveBeenCalledTimes(2);
  });

  it('reloads when a write lands while the first load is still in flight', async () => {
    const rows: AdmissionPluginState[] = [{ pluginId: 'open', disabledAt: null, updatedAt: 1_000, updatedBy: admin }];
    let release: (() => void) | undefined;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const inner: AdmissionPluginStateRepository = {
      list: vi.fn(async () => { await gate; return rows.map((row) => ({ ...row })); }),
      set: vi.fn(async (pluginId, enabled, updatedBy, now) => {
        const state: AdmissionPluginState = { pluginId, disabledAt: enabled ? null : now, updatedAt: now, updatedBy };
        rows.push(state);
        return { ...state };
      }),
    };
    const cached = createCachedAdmissionPluginStateRepository(inner);

    const pending = cached.list();
    await cached.set('invitation-code', false, admin, 2_000);
    release?.();

    expect(byPluginId(await pending)).toEqual({
      open: { pluginId: 'open', disabledAt: null, updatedAt: 1_000, updatedBy: admin },
      'invitation-code': { pluginId: 'invitation-code', disabledAt: 2_000, updatedAt: 2_000, updatedBy: admin },
    });
    expect(inner.list).toHaveBeenCalledTimes(2);
  });

  it('hands out copies so callers cannot mutate the cached rows', async () => {
    const spy = createSpyRepository();
    await spy.repository.set('open', false, admin, 1_000);
    const cached = createCachedAdmissionPluginStateRepository(spy.repository);

    const first = await cached.list();
    (first[0] as { disabledAt: number | null }).disabledAt = null;
    expect((await cached.list())[0]?.disabledAt).toBe(1_000);
  });
});

const byPluginId = (list: readonly AdmissionPluginState[]) =>
  Object.fromEntries(list.map((row) => [row.pluginId, row]));
