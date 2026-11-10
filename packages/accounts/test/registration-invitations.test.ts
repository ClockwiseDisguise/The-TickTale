import { describe, expect, it } from 'vitest';
import { createAccountTestKit, password } from './account-test-kit.js';

describe('invited registration', () => {
  it('rejects an invitation when no invitation repository is configured', async () => {
    const kit = createAccountTestKit();
    await expect(kit.accounts.register({
      username: 'alice', email: 'alice@gmail.com', displayName: 'Alice', password,
      invitationToken: 'a'.repeat(43),
    })).rejects.toMatchObject({ code: 'registration-invitation-invalid' });
    expect(await kit.repository.findByUsername('alice')).toBeUndefined();
  });
});
