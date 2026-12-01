import { loadContentCards, type CardSnapshot } from './card-assets.js';

export type { CardSnapshot } from './card-assets.js';

export async function loadStorytellerRoles(registeredRoleIds: readonly string[]): Promise<CardSnapshot<string>> {
  const { version, digest, rulesSource, storytellerRoles } = await loadContentCards(undefined, registeredRoleIds);
  return Object.freeze({ version, digest, rulesSource, cards: Object.freeze(storytellerRoles) });
}
