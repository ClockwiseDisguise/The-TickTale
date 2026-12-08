import { loadContentCards, type AiCopySnapshot } from './card-assets.js';

export type { CardSnapshot, AiCopySnapshot } from './card-assets.js';

export async function loadRoleStrategies(registeredRoleIds: readonly string[]): Promise<AiCopySnapshot> {
  const { version, digest, rulesSource, strategies, pendingAiCopy } = await loadContentCards();
  if (new Set(registeredRoleIds).size !== registeredRoleIds.length) throw Error('manifest.json: Duplicate registered role ID');
  for (const id of registeredRoleIds) {
    if (id === 'unknown' || !Object.hasOwn(strategies, id)) throw Error('Missing registered role strategy: role-strategies/' + id + '.md');
  }
  return Object.freeze({ version, digest, rulesSource, pendingAiCopy, cards: Object.freeze(strategies) });
}
