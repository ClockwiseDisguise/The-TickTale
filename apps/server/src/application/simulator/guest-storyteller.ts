import { randomBytes, randomUUID } from 'node:crypto';
import type { AccountProfileDto, SimulationOperation } from '@ticktale/protocol';
import { createSinglePlayerService, SinglePlayerError } from './single-player.js';

const idleMs = 60 * 60_000;
const maxGuests = 64;
type Simulator = ReturnType<typeof createSinglePlayerService>;
type Guest = { owner: AccountProfileDto; simulator: Simulator; lastSeen: number; id?: string };

/** 每个游客独占一个模拟器和内存存档。浏览器令牌独立于可见的主持人、房间和对局 ID。 */
export function createGuestStorytellers(now: () => number, createRuntime: Parameters<typeof createSinglePlayerService>[0]['createRuntime']) {
  const guests = new Map<string, Guest>();
  let closed = false;

  async function remove(token: string) {
    const guest = guests.get(token);
    guests.delete(token);
    await guest?.simulator.dispose();
  }
  async function expire() {
    const cutoff = now() - idleMs;
    await Promise.all([...guests].filter(([, guest]) => guest.lastSeen <= cutoff).map(([token]) => remove(token)));
  }
  function find(token: string, id: string) {
    const guest = guests.get(token);
    if (!guest || guest.id !== id || guest.lastSeen <= now() - idleMs) throw new SinglePlayerError(404, 'room-not-found');
    return guest;
  }

  return {
    expire,
    async open(cookie: string, beforeCreate: () => void) {
      await expire();
      if (closed) throw new SinglePlayerError(503, 'game-busy');
      let token = cookie;
      let guest = guests.get(token);
      const fresh = !guest;
      if (!guest) {
        beforeCreate();
        if (guests.size >= maxGuests) throw new SinglePlayerError(429, 'rate-limited');
        token = randomBytes(32).toString('base64url');
        const id = randomUUID();
        const owner: AccountProfileDto = {
          id, username: 'guest', displayName: '游客', email: `${id}@simulation.invalid`, createdAt: now(),
          avatar: null, avatarFrameId: null, bubbleThemeId: null, cardBackId: null,
          recordsVisibility: 'private', tutorialSeen: true, role: 'user',
        };
        guest = { owner, simulator: createSinglePlayerService({ now, createRuntime }), lastSeen: now() };
        guests.set(token, guest);
      }
      guest.lastSeen = now();
      try {
        const response = await guest.simulator.create(guest.owner, { mode: 'live-storytelling' });
        guest.id = response.state!.id;
        return { token, response };
      } catch (error) {
        if (fresh) await remove(token);
        throw error;
      }
    },
    async operate(token: string, id: string, operation: SimulationOperation) {
      const guest = find(token, id);
      if (operation.type === 'unlock' && operation.password) throw new SinglePlayerError(403, 'forbidden');
      const response = await guest.simulator.operate(guest.owner, id, operation);
      guest.lastSeen = now();
      if (response.state) guest.id = response.state.id;
      return response;
    },
    end(token: string, id: string) {
      find(token, id);
      return remove(token);
    },
    async dispose() {
      closed = true;
      await Promise.all([...guests.keys()].map(remove));
    },
  };
}
