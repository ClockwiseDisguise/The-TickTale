import { expect, it } from 'vitest';
import { LlmPlayerError, type LlmModelCredential, type LlmPlayer } from '@ticktale/llm';
import { createRoomAiAuthBreaker } from '../../src/application/ai-player/runtime/room-ai-auth-breaker.js';

const badKey: LlmModelCredential = {
  baseUrl: 'https://api.deepseek.com/v1/chat/completions',
  model: 'deepseek-chat',
  apiKey: 'sk-bad',
};

const fixedKey: LlmModelCredential = {
  ...badKey,
  apiKey: 'sk-good',
};

function makeFakePlayer(
  loadCredentials: () => Promise<readonly LlmModelCredential[]>,
  respond: (creds: readonly LlmModelCredential[]) => Promise<unknown>,
): LlmPlayer {
  const invoke = async () => {
    const creds = await loadCredentials();
    return await respond(creds) as never;
  };
  return { speak: invoke, decide: invoke };
}

it('trips once per credential fingerprint on 401/402, pauses retries during cooldown, and recovers on credential change or probe success', async () => {
  let clock = 1_000;
  let activeCreds: readonly LlmModelCredential[] = [badKey];
  let upstreamCalls = 0;
  const trips: { status: number; message: string }[] = [];

  const breaker = createRoomAiAuthBreaker({
    now: () => clock,
    cooldownMs: 60_000,
    onTrip: event => trips.push({ status: event.status, message: event.message }),
  });
  const load = breaker.wrapLoadCredentials(async () => activeCreds);
  const player = breaker.wrapPlayer(makeFakePlayer(load, async creds => {
    upstreamCalls++;
    if (creds[0]?.apiKey === 'sk-bad') {
      throw new LlmPlayerError('failed', 1, 1, 'HTTP 401', 401);
    }
    return { ok: true };
  }));

  // 1st failure trips the breaker and notifies the host once.
  await expect(player.speak({} as never, {} as never, {} as never)).rejects.toMatchObject({ httpStatus: 401 });
  expect(upstreamCalls).toBe(1);
  expect(trips).toHaveLength(1);
  expect(trips[0]?.status).toBe(401);

  // Subsequent calls during cooldown short-circuit without hitting upstream.
  await expect(player.speak({} as never, {} as never, {} as never)).rejects.toMatchObject({ reason: 'unavailable', requests: 0 });
  expect(upstreamCalls).toBe(1);
  expect(trips).toHaveLength(1);

  // After cooldown, a single probe runs; if still 401 it re-arms cooldown without duplicating the toast.
  clock += 60_000;
  await expect(player.speak({} as never, {} as never, {} as never)).rejects.toMatchObject({ httpStatus: 401 });
  expect(upstreamCalls).toBe(2);
  expect(trips).toHaveLength(1);
  await expect(player.speak({} as never, {} as never, {} as never)).rejects.toMatchObject({ reason: 'unavailable', requests: 0 });
  expect(upstreamCalls).toBe(2);

  // Changing the host credentials resets the breaker immediately without waiting for cooldown.
  activeCreds = [fixedKey];
  await expect(player.speak({} as never, {} as never, {} as never)).resolves.toEqual({ ok: true });
  expect(upstreamCalls).toBe(3);
});
