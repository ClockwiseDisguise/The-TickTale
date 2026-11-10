import type { AccountId } from '@ticktale/core';
import type { InvitationCode, InvitationCodeRepository } from '@ticktale/accounts';

export interface StoredInvitation extends InvitationCode {
  readonly registrationTokenHash: string | null;
  readonly registrationInvitationId: string | null;
  readonly usedAt: number | null;
  readonly usedBy: AccountId | null;
}
export interface MemoryInvitationStore {
  readonly rows: Map<string, StoredInvitation>;
  readonly idsByCode: Map<string, string>;
  readonly idsByHash: Map<string, string>;
  readonly idsByRegistrationId: Map<string, string>;
  exclusive<T>(operation: () => Promise<T> | T): Promise<T>;
}
const stores = new WeakMap<InvitationCodeRepository, MemoryInvitationStore>();
export function attachMemoryInvitationStore(repository: InvitationCodeRepository) {
  let pending = Promise.resolve();
  const store: MemoryInvitationStore = {
    rows: new Map(), idsByCode: new Map(), idsByHash: new Map(), idsByRegistrationId: new Map(),
    exclusive(operation) {
      const result = pending.then(operation);
      pending = result.then(() => {}, () => {});
      return result;
    },
  };
  stores.set(repository, store);
  return store;
}
export function memoryInvitationStore(repository: InvitationCodeRepository) {
  const store = stores.get(repository);
  if (!store) throw new Error('An in-memory invitation code repository is required');
  return store;
}
export function publicMemoryInvitation(row: StoredInvitation): InvitationCode {
  const { registrationTokenHash, registrationInvitationId: _id, usedAt, usedBy, ...view } = row;
  return { ...view, ...(registrationTokenHash !== null ? { usedAt, usedBy } : {}) };
}
