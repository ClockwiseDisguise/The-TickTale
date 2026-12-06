import type { InteractionDescription, InteractionRegistry, InteractionRule } from './types.js';

export function interactionDescription(rule: InteractionDescription): InteractionDescription {
  return Object.freeze({
    id: rule.id,
    participants: Object.freeze([...rule.participants]),
    revision: rule.revision,
    source: Object.freeze({...rule.source}),
    publicText: rule.publicText,
    support: rule.support,
  });
}

/** A closed, immutable policy set; public selection depends on the script only. */
export function createInteractionRegistry(rules: readonly InteractionRule[], version: string): InteractionRegistry {
  if (!version.trim()) throw new Error('Interaction registry version is required');
  const byId = new Map<string, InteractionRule>();
  for (const rule of rules) {
    if (!/^[a-z][a-z0-9-]*$/.test(rule.id) || !rule.revision.trim() || !rule.publicText.trim()
      || !rule.source.url.startsWith('https://') || !rule.source.checkedAt
      || rule.participants.length !== 2 || new Set(rule.participants).size !== 2
      || rule.participants.some(id => !id.trim()) || !['automatic', 'assisted', 'unsupported'].includes(rule.support)) {
      throw new Error('Invalid interaction definition: ' + rule.id);
    }
    if (byId.has(rule.id)) throw new Error('Duplicate interaction ID: ' + rule.id);
    byId.set(rule.id, Object.freeze({...interactionDescription(rule), hooks: Object.freeze({...rule.hooks})}));
  }
  const all = Object.freeze([...byId.values()]);
  return Object.freeze({
    version,
    get: (id: string) => byId.get(id),
    all: () => all,
    forScript: (roles: readonly string[]) => {
      const selected = new Set(roles);
      return Object.freeze(all
        .filter(rule => rule.participants.every(id => selected.has(id)))
        .map(interactionDescription));
    },
  });
}

export const emptyInteractionRegistry = createInteractionRegistry([], 'none');
