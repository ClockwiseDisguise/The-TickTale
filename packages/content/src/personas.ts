import { loadContentCards, type CardSnapshot, type PersonaCard } from './card-assets.js';

export type { CardSnapshot, PersonaCard, PersonaRewrite } from './card-assets.js';

export async function loadPersonas(): Promise<CardSnapshot<PersonaCard>> {
  const { version, digest, rulesSource, personas } = await loadContentCards();
  return Object.freeze({ version, digest, rulesSource, cards: Object.freeze(personas) });
}
