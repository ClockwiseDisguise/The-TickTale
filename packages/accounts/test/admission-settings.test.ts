import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import type { AdmissionPlugin, AdmissionPluginStateRepository } from '../src/admission/ports.js';
import { createAdmissionRegistry } from '../src/admission/registry.js';
import { createAdmissionSettings } from '../src/admission/settings.js';
import type { AdmissionSettings } from '../src/admission/settings.js';
import { createMemoryAdmissionPluginStateRepository } from './account-test-kit.js';

const actor = 'admin-1' as AccountId;
const silentGrant = { async bind() {}, async confirm() {}, async release() {} };

function plugin(id: string, version = '1.0.0'): AdmissionPlugin {
  return {
    descriptor: { id, version, title: id, fields: [] },
    async admit() {
      return { status: 'admitted', grant: silentGrant };
    },
  };
}

function createSettings(
  plugins: readonly AdmissionPlugin[],
  states: AdmissionPluginStateRepository = createMemoryAdmissionPluginStateRepository(),
): AdmissionSettings {
  return createAdmissionSettings({ registry: createAdmissionRegistry(plugins), states, now: () => 1000 });
}

describe('admission settings', () => {
  it('treats a plugin without a state row as enabled', async () => {
    const alpha = plugin('alpha', '2.1.0');
    const settings = createSettings([alpha]);
    expect(await settings.list()).toEqual([
      { descriptor: alpha.descriptor, enabled: true, updatedAt: null, updatedBy: null },
    ]);
    expect(await settings.effective()).toEqual([alpha]);
    expect(await settings.resolve('alpha')).toBe(alpha);
  });

  it('resolves nothing once a plugin is disabled and restores it on enable', async () => {
    const alpha = plugin('alpha');
    const settings = createSettings([alpha]);
    const disabled = await settings.setEnabled('alpha', false, actor);
    expect(disabled).toEqual({ descriptor: alpha.descriptor, enabled: false, updatedAt: 1000, updatedBy: actor });
    expect(await settings.resolve('alpha')).toBeUndefined();
    expect(await settings.effective()).toEqual([]);

    const enabled = await settings.setEnabled('alpha', true, actor);
    expect(enabled).toEqual({ descriptor: alpha.descriptor, enabled: true, updatedAt: 1000, updatedBy: actor });
    expect(await settings.resolve('alpha')).toBe(alpha);
  });

  it('keeps the whitelist order and filters the effective set to enabled plugins', async () => {
    const alpha = plugin('alpha');
    const beta = plugin('beta');
    const settings = createSettings([alpha, beta]);
    await settings.setEnabled('beta', false, actor);
    expect(await settings.effective()).toEqual([alpha]);
    expect((await settings.list()).map((status) => [status.descriptor.id, status.enabled]))
      .toEqual([['alpha', true], ['beta', false]]);
  });

  it('refuses to change a plugin outside the whitelist without writing a state row', async () => {
    const states = createMemoryAdmissionPluginStateRepository();
    const settings = createSettings([plugin('alpha')], states);
    await expect(settings.setEnabled('ghost', false, actor)).rejects.toMatchObject({ code: 'admission-plugin-not-found' });
    expect(await states.list()).toEqual([]);
  });

  it('keeps repeated writes of the same state idempotent', async () => {
    const states = createMemoryAdmissionPluginStateRepository();
    const alpha = plugin('alpha');
    const settings = createSettings([alpha], states);
    const first = await settings.setEnabled('alpha', false, actor);
    const second = await settings.setEnabled('alpha', false, actor);
    expect(second).toEqual(first);
    expect(await states.list()).toHaveLength(1);
    expect(await settings.resolve('alpha')).toBeUndefined();
  });

  it('ignores state rows outside the whitelist and keeps them when a plugin comes back', async () => {
    const states = createMemoryAdmissionPluginStateRepository();
    const alpha = plugin('alpha');
    const beta = plugin('beta');
    const withAlpha = createSettings([alpha], states);
    await withAlpha.setEnabled('alpha', false, actor);
    await states.set('ghost', false, actor, 1000);

    const withoutAlpha = createSettings([beta], states);
    expect(await withoutAlpha.list()).toEqual([
      { descriptor: beta.descriptor, enabled: true, updatedAt: null, updatedBy: null },
    ]);
    expect(await withoutAlpha.effective()).toEqual([beta]);

    // 移出白名单再加回沿用旧禁用状态，必须管理员手动启用才重新参与准入。
    expect(await withAlpha.resolve('alpha')).toBeUndefined();
    expect((await withAlpha.list()).map((status) => status.descriptor.id)).toEqual(['alpha']);
  });

  it('resolves a plugin outside the whitelist without reading the state repository', async () => {
    const failure = new Error('state store unavailable');
    let reads = 0;
    const states: AdmissionPluginStateRepository = {
      async list() { reads += 1; throw failure; },
      async set() { throw failure; },
    };
    const settings = createSettings([plugin('alpha')], states);
    expect(await settings.resolve('ghost')).toBeUndefined();
    expect(reads).toBe(0);
  });

  it('propagates state repository failures instead of falling back to enabled', async () => {
    const failure = new Error('state store unavailable');
    const broken: AdmissionPluginStateRepository = {
      async list() { throw failure; },
      async set() { throw failure; },
    };
    const settings = createSettings([plugin('alpha')], broken);
    await expect(settings.list()).rejects.toBe(failure);
    await expect(settings.effective()).rejects.toBe(failure);
    await expect(settings.resolve('alpha')).rejects.toBe(failure);
    await expect(settings.setEnabled('alpha', false, actor)).rejects.toBe(failure);
  });
});
