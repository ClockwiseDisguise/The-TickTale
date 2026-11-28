import { playerTiming, type PlayerTiming } from '../../src/application/ai-player/runtime/player-timing.js';

// Structural delivery tests pin their clock independently of the room's selected preset.
export const fixtureTiming: PlayerTiming = {
  ...playerTiming,
  bubbleGapMs: [1300, 2200], bubbleCharMs: 45, bubbleMaxDelayMs: 4200,
  publicGapMs: [2600, 4500], openingGapMs: [1800, 3000], ambientGapMs: [6500, 11000],
  breatheGapMs: [6500, 11000], breatheChainLimit: 4, humanPauseMs: 2000,
  ambientTurnsPerDay: 18, directRequestsPerConversation: 2, optionalRequestsPerDay: 50,
  speechDelaysMs: {
    opening: [1500, 3200], proactive: [1800, 3800], reply: [900, 2000],
    prosecute: [1000, 2200], defense: [1000, 2200],
  },
};
