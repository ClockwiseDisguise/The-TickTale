import { loadContentCards, type AiCopySnapshot } from './card-assets.js';

export type { CardSnapshot, AiCopySnapshot } from './card-assets.js';

export async function loadRoleActions(registeredRoleIds: readonly string[]): Promise<AiCopySnapshot> {
  const { version, digest, rulesSource, roleActions, pendingAiCopy } = await loadContentCards(undefined, registeredRoleIds);
  return Object.freeze({ version, digest, rulesSource, pendingAiCopy, cards: Object.freeze(roleActions) });
}
