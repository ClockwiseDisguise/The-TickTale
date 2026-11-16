import type { AccountId, GameView } from '@ticktale/core';
import { createLlmStoryteller } from '@ticktale/llm';
import type { AccountServices } from '../../composition/services.js';

export function createRoomLlmStoryteller(services: AccountServices, ownerId: AccountId, getView?: () => GameView | null) {
  return createLlmStoryteller({
    loadCredentials: () => services.aiSettings.credentials(ownerId),
    context: () => {
      const view = getView?.();
      if (view?.kind !== 'storyteller') return;
      return {
        phase: view.phase, day: view.dayNumber, night: view.dayNumber + 1,
        players: view.players.map(player => ({
          seat: player.seat, role: player.role, alignment: player.alignment, alive: player.alive,
          drunk: player.status.drunk, poisoned: player.status.poisoned, perceivedRole: null,
          deadVoteAvailable: player.votes === 'unlimited' || player.votes > 0,
        })),
      };
    },
  });
}
