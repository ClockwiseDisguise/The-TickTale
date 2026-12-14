import type { AccountId } from '@ticktale/core';
import { describe, expect, it } from 'vitest';
import { createAccountTestKit, password } from './account-test-kit.js';

const admin = 'admin-account' as AccountId;
const invitationAdmission = (code: string) => ({ pluginId: 'invitation-code', credentials: { code } });

describe('registration invitation codes', () => {
  it('limits usage codes and releases a use when registration fails', async () => {
    const kit = createAccountTestKit();
    const invitation = await kit.invitationCodes.create({ kind: 'usage', maxUses: 1 }, admin);

    await kit.accounts.register({
      username: 'alice', email: 'alice@gmail.com', displayName: '爱丽丝', password, admission: invitationAdmission(invitation.code),
    });
    expect((await kit.invitationCodes.list()).invitations[0]?.usedCount).toBe(1);

    await expect(kit.accounts.register({
      username: 'alice', email: 'other@gmail.com', displayName: '另一个爱丽丝', password,
      admission: invitationAdmission(invitation.code),
    })).rejects.toMatchObject({ code: 'invitation-invalid' });

    const second = await kit.invitationCodes.create({ kind: 'usage', maxUses: 1 }, admin);
    await expect(kit.accounts.register({
      username: 'alice', email: 'other@gmail.com', displayName: '重复用户名', password,
      admission: invitationAdmission(second.code),
    })).rejects.toMatchObject({ code: 'username-taken' });
    expect((await kit.invitationCodes.list()).invitations.find((row) => row.id === second.id)?.usedCount).toBe(0);

    await kit.accounts.register({
      username: 'bob', email: 'bob@gmail.com', displayName: '鲍勃', password, admission: invitationAdmission(second.code),
    });
    expect((await kit.invitationCodes.list()).invitations.find((row) => row.id === second.id)?.usedCount).toBe(1);
  });

  it('enforces time windows, revocation and permanent codes', async () => {
    const kit = createAccountTestKit();
    kit.clock.time = 1_000;
    const timed = await kit.invitationCodes.create({ kind: 'time', expiresAt: 2_000 }, admin);
    const permanent = await kit.invitationCodes.create({ kind: 'permanent' }, admin);
    const revoked = await kit.invitationCodes.create({ kind: 'usage', maxUses: 5 }, admin);
    await kit.invitationCodes.revoke(revoked.id);

    expect((await kit.invitationCodes.consume(timed.code)).usedCount).toBe(1);
    kit.clock.time = 2_000;
    await expect(kit.invitationCodes.consume(timed.code)).rejects.toMatchObject({ code: 'invitation-invalid' });
    await expect(kit.invitationCodes.consume(revoked.code)).rejects.toMatchObject({ code: 'invitation-invalid' });
    expect((await kit.invitationCodes.consume(permanent.code)).usedCount).toBe(1);
    expect((await kit.invitationCodes.consume(permanent.code.toLowerCase())).usedCount).toBe(2);
  });

  it('validates each kind and lists newest first', async () => {
    const kit = createAccountTestKit();
    await expect(kit.invitationCodes.create({ kind: 'usage' }, admin))
      .rejects.toMatchObject({ code: 'invalid-invitation-config' });
    await expect(kit.invitationCodes.create({ kind: 'usage', maxUses: 2, expiresAt: 9_000 }, admin))
      .rejects.toMatchObject({ code: 'invalid-invitation-config' });
    await expect(kit.invitationCodes.create({ kind: 'time', expiresAt: 1_000 }, admin))
      .rejects.toMatchObject({ code: 'invalid-invitation-config' });
    await expect(kit.invitationCodes.create({ kind: 'permanent', maxUses: 1 }, admin))
      .rejects.toMatchObject({ code: 'invalid-invitation-config' });

    kit.clock.time = 2_000;
    const first = await kit.invitationCodes.create({ kind: 'permanent' }, admin);
    kit.clock.time = 3_000;
    const second = await kit.invitationCodes.create({ kind: 'usage', maxUses: 3 }, admin);
    const page = await kit.invitationCodes.list();
    expect(page.total).toBe(2);
    expect(page.invitations.map((row) => row.id)).toEqual([second.id, first.id]);
    expect(page.invitations[0]).toMatchObject({ kind: 'usage', maxUses: 3, usedCount: 0, expiresAt: null });
    await expect(kit.invitationCodes.revoke('missing')).rejects.toMatchObject({ code: 'invitation-not-found' });
    await expect(kit.invitationCodes.list({ limit: 101 })).rejects.toMatchObject({ code: 'invalid-request' });
  });
});
