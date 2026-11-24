import { createLlmPlayer, type LlmPlayerOptions } from '@ticktale/llm';
import type { PlayerContent } from '@ticktale/llm/player';

/** Shared provider assembly for a bound room seat and replays of that seat's authorized events. */
export function createRoomPlayerModel(options: Omit<LlmPlayerOptions, 'content'>, content: PlayerContent) {
  return createLlmPlayer({ ...options, content });
}
