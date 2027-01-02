import { createCharacterRegistry, officialCharacters } from '@ticktale/characters';
import { createPoolRules } from '@ticktale/protocol/preparation';
export type { Card, PoolMode } from '@ticktale/protocol/preparation';

export const { inspectPool, changesBag, affectsOutsiders } = createPoolRules(createCharacterRegistry(officialCharacters));
