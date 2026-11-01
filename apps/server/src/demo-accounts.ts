import type { AccountRepository, PasswordHasher } from '@ticktale/accounts';
import type { AccountId } from '@ticktale/core';

/** Explicit, disposable identities for the local six-browser demo. */
export async function seedDemoAccounts(repository: AccountRepository, passwords: PasswordHasher, now: () => number) {
  const passwordHash = await passwords.hash('Ticktale2026');
  const usernames = ['traveler', 'player1', 'player2', 'player3', 'player4', 'player5'];
  for (const [index, username] of usernames.entries()) {
    await repository.insert({ id: `demo-${username}` as AccountId, username, email: `${username}@demo.invalid`, avatar: null,
      displayName: index === 0 ? '钟楼旅人' : `演示玩家${index}`,
      passwordHash, status: 'active', createdAt: now() });
  }
}
