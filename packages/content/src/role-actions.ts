import { loadContentCards, type CardSnapshot } from './card-assets.js';

export type { CardSnapshot } from './card-assets.js';

export async function loadRoleActions(registeredRoleIds: readonly string[]): Promise<CardSnapshot<string>> {
  const { version, digest, rulesSource, roleActions } = await loadContentCards(undefined, registeredRoleIds);
  return Object.freeze({ version, digest, rulesSource, cards: Object.freeze(roleActions) });
}
