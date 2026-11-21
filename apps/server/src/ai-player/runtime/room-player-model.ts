import { createLlmPlayer, type LlmPlayerOptions } from '@ticktale/llm';
import type { createPlayerWikiKnowledge } from '../../application/services/player-wiki-knowledge.js';

/** Shared provider assembly for a bound room seat and replays of that seat's authorized events. */
export function createRoomPlayerModel(options: Omit<LlmPlayerOptions, 'loadRoleAdvice' | 'loadRoleRules'>,
  wiki: Pick<ReturnType<typeof createPlayerWikiKnowledge>, 'load' | 'rules'>) {
  return createLlmPlayer({ ...options, loadRoleAdvice: wiki.load, loadRoleRules: wiki.rules });
}
