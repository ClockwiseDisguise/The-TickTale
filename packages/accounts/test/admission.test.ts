import { describe, expect, it, vi } from 'vitest';
import { createAccountService } from '../src/account-service.js';
import type {
  AdmissionField, AdmissionGrant, AdmissionPlugin, AdmissionPluginStateRepository,
} from '../src/admission/ports.js';
import { createAdmissionRegistry } from '../src/admission/registry.js';
import { createAdmissionSettings } from '../src/admission/settings.js';
import { accountId, createAccountTestKit, password } from './account-test-kit.js';

const base = { username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password };
const silentGrant: AdmissionGrant = { async bind() {}, async confirm() {}, async release() {} };

function probePlugin(
  admit: AdmissionPlugin['admit'],
  fields: readonly AdmissionField[] = [],
): AdmissionPlugin {
  return {
    descriptor: { id: 'probe', version: '1.0.0', title: 'Probe', fields },
    admit,
  };
}

describe('registration admission', () => {
  it('rejects an unknown plugin before admitting and writes no account', async () => {
    const kit = createAccountTestKit();
    await expect(kit.accounts.register({ ...base, admission: { pluginId: 'missing', credentials: {} } }))
      .rejects.toMatchObject({ code: 'admission-plugin-not-found' });
    expect(kit.accountRows.size).toBe(0);
  });

  it('accepts an open registration without credentials', async () => {
    const kit = createAccountTestKit();
    const profile = await kit.accounts.register({ ...base, admission: { pluginId: 'open', credentials: {} } });
    expect(kit.accountRows.get(profile.id)?.username).toBe('alice');
  });

  it('rejects a plugin the admin disabled as if it were absent', async () => {
    const kit = createAccountTestKit();
    const admit = vi.fn(async () => ({ status: 'admitted' as const, grant: silentGrant }));
    const plugin = probePlugin(admit);
    const admissions = kit.admissionSettings([plugin]);
    await admissions.setEnabled('probe', false, accountId);
    const accounts = createAccountService({ ...kit.accountDeps, admissions });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } }))
      .rejects.toMatchObject({ code: 'admission-plugin-not-found' });
    expect(admit).not.toHaveBeenCalled();
    expect(kit.accountRows.size).toBe(0);
  });

  it('fails closed when the state store cannot be read instead of admitting', async () => {
    const kit = createAccountTestKit();
    const failure = new Error('state store unavailable');
    const admit = vi.fn(async () => ({ status: 'admitted' as const, grant: silentGrant }));
    const states: AdmissionPluginStateRepository = {
      async list() { throw failure; },
      async set() { throw failure; },
    };
    const admissions = createAdmissionSettings({
      registry: createAdmissionRegistry([probePlugin(admit)]),
      states,
      now: () => kit.clock.time,
    });
    const insert = vi.spyOn(kit.repository, 'insert');
    const accounts = createAccountService({ ...kit.accountDeps, admissions });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } })).rejects.toBe(failure);
    expect(admit).not.toHaveBeenCalled();
    expect(insert).not.toHaveBeenCalled();
    expect(kit.accountRows.size).toBe(0);
  });

  it('rejects credential fields the descriptor does not declare', async () => {
    const kit = createAccountTestKit();
    const admit = vi.fn(async () => ({ status: 'admitted' as const, grant: silentGrant }));
    const plugin = probePlugin(admit, [{ name: 'code', label: 'Code', required: true, maxLength: 8 }]);
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: { token: 'x' } } }))
      .rejects.toMatchObject({ code: 'invalid-request' });
    expect(admit).not.toHaveBeenCalled();
    expect(kit.accountRows.size).toBe(0);
  });

  it('rejects a missing required credential and an overlong value without admitting', async () => {
    const kit = createAccountTestKit();
    const admit = vi.fn(async () => ({ status: 'admitted' as const, grant: silentGrant }));
    const plugin = probePlugin(admit, [{ name: 'code', label: 'Code', required: true, maxLength: 4 }]);
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } }))
      .rejects.toMatchObject({ code: 'invalid-request' });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: { code: '12345' } } }))
      .rejects.toMatchObject({ code: 'invalid-request' });
    expect(admit).not.toHaveBeenCalled();
    expect(kit.accountRows.size).toBe(0);
  });

  it('passes a declared optional field through and admits a value at the limit', async () => {
    const kit = createAccountTestKit();
    const plugin = probePlugin(
      async () => ({ status: 'admitted', grant: silentGrant }),
      [{ name: 'code', label: 'Code', required: true, maxLength: 4 },
        { name: 'note', label: 'Note', required: false, maxLength: 4 }],
    );
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    const profile = await accounts.register({ ...base, admission: { pluginId: 'probe', credentials: { code: '1234', note: 'ok' } } });
    expect(kit.accountRows.get(profile.id)?.username).toBe('alice');
  });

  it('surfaces a rejected outcome as its stable code without touching storage', async () => {
    const kit = createAccountTestKit();
    const insert = vi.spyOn(kit.repository, 'insert');
    const plugin = probePlugin(async () => ({ status: 'rejected', code: 'admission-unavailable' }));
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } }))
      .rejects.toMatchObject({ code: 'admission-unavailable' });
    expect(insert).not.toHaveBeenCalled();
  });

  it('binds the subject before insert and confirms only after the account is stored', async () => {
    const kit = createAccountTestKit();
    const events: string[] = [];
    const originalInsert = kit.repository.insert;
    kit.repository.insert = async (account) => {
      events.push('insert');
      return originalInsert(account);
    };
    const grant: AdmissionGrant = {
      async bind(id) { events.push(`bind:${id}`); },
      async confirm() { events.push('confirm'); },
      async release() { events.push('release'); },
    };
    const plugin = probePlugin(async () => ({ status: 'admitted', grant }));
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    const profile = await accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } });
    expect(events).toEqual([`bind:${profile.id}`, 'insert', 'confirm']);
  });

  it('releases the grant and skips insert when binding fails', async () => {
    const kit = createAccountTestKit();
    const failure = new Error('subject unavailable');
    let released = 0;
    const grant: AdmissionGrant = {
      async bind() { throw failure; },
      async confirm() {},
      async release() { released += 1; },
    };
    const plugin = probePlugin(async () => ({ status: 'admitted', grant }));
    const insert = vi.spyOn(kit.repository, 'insert');
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } })).rejects.toBe(failure);
    expect(released).toBe(1);
    expect(insert).not.toHaveBeenCalled();
  });

  it('releases the grant when storage fails during insert', async () => {
    const kit = createAccountTestKit();
    const failure = new Error('database unavailable');
    kit.repository.insert = async () => { throw failure; };
    const events: string[] = [];
    const grant: AdmissionGrant = {
      async bind() { events.push('bind'); },
      async confirm() { events.push('confirm'); },
      async release() { events.push('release'); },
    };
    const plugin = probePlugin(async () => ({ status: 'admitted', grant }));
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } })).rejects.toBe(failure);
    expect(events).toEqual(['bind', 'release']);
  });

  it('releases the grant when the username was taken atomically', async () => {
    const kit = createAccountTestKit();
    await kit.accounts.register({ ...base, admission: { pluginId: 'open', credentials: {} } });
    const events: string[] = [];
    const grant: AdmissionGrant = {
      async bind() { events.push('bind'); },
      async confirm() { events.push('confirm'); },
      async release() { events.push('release'); },
    };
    const plugin = probePlugin(async () => ({ status: 'admitted', grant }));
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    await expect(accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } }))
      .rejects.toMatchObject({ code: 'username-taken' });
    expect(events).toEqual(['bind', 'release']);
    expect(kit.accountRows.size).toBe(1);
  });

  it('keeps the account when confirmation fails after a successful insert', async () => {
    const kit = createAccountTestKit();
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    const events: string[] = [];
    const grant: AdmissionGrant = {
      async bind() { events.push('bind'); },
      async confirm() { events.push('confirm'); throw new Error('confirmation failed'); },
      async release() { events.push('release'); },
    };
    const plugin = probePlugin(async () => ({ status: 'admitted', grant }));
    const accounts = createAccountService({ ...kit.accountDeps, admissions: kit.admissionSettings([plugin]) });
    const profile = await accounts.register({ ...base, admission: { pluginId: 'probe', credentials: {} } });
    expect(events).toEqual(['bind', 'confirm']);
    expect(kit.accountRows.get(profile.id)?.username).toBe('alice');
    expect(logged).toHaveBeenCalled();
    logged.mockRestore();
  });
});
