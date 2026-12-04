import { afterEach, expect, it, vi } from 'vitest';
import type { AccountId, RoleId, RoomId } from '@ticktale/core';
import {
  createInMemoryJoinThrottle, createInMemoryRoomRepository, createRoomManager,
  type FinishedGame, type RoomManagerDeps,
} from '../src/index.js';
import { DEFAULT_TIMES } from '../src/timing.js';
import { createTestGameIds, createTestRandom, createTestRegistry, createTestRoomKeyHasher, TEST_SCRIPT } from './test-kit.js';

const owner = { accountId: 'owner' as AccountId, displayName: '房主' };
const guest = { accountId: 'guest' as AccountId, displayName: '玩家' };
const stranger = 'stranger' as AccountId;
const id = '123456' as RoomId;
const configuration = {
  script: TEST_SCRIPT, seatCount: 5, times: DEFAULT_TIMES,
  rolePresets: ['washerwoman', 'librarian', 'investigator', 'poisoner', 'imp'].map((role, i) => ({ seat: i + 1, role: role as RoleId })),
};
const managers: ReturnType<typeof createRoomManager>[] = [];
afterEach(() => managers.splice(0).forEach(manager => manager.dispose()));

async function lobby(options: { seats?: number; limit?: number; hosting?: 'ai' | 'human'; deps?: Partial<RoomManagerDeps> } = {}) {
  let next = 0;
  const manager = createRoomManager({
    repository: createInMemoryRoomRepository(), roomId: () => id, gameId: createTestGameIds(),
    now: () => 10, keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(), random: createTestRandom(), aiAvailable: async () => true,
    aiMemberId: () => `bot-${++next}` as AccountId, ...options.deps,
  });
  managers.push(manager);
  await manager.create(owner, { title: '共享房', roomKey: 'test-key', seatCount: options.seats ?? 5, memberLimit: options.limit ?? 10 });
  await manager.chooseStoryteller(id, owner.accountId, options.hosting ?? 'human');
  return manager;
}

const personas = [
  { id: 'cold-recorder', nickname: '阿哲' }, { id: 'haughty-miss', nickname: '小夏' },
  { id: 'lazy-slacker', nickname: '土豆' }, { id: 'old-letter', nickname: '老周' },
  { id: 'pink-elf', nickname: '小桃子' }, { id: 'smiling-fox', nickname: '阿杰同学' },
  { id: 'timid-canary', nickname: '小雨点' },
];

const aiAvatarIds = Array.from({ length: 11 }, (_, index) => index + 1);
const aiNicknames = ['可乐', '小麦', '小布丁', '白开水', '今天早睡', '路过看看', '栗子', '阿宁', '小雨点', '周末快乐'];

it('draws distinct nicknames independently even when every AI shares a persona', async () => {
  const random = { ...createTestRandom(), pick: <T>(items: readonly T[]): T => items[0]! };
  const manager = await lobby({ seats: 10, limit: 20, deps: { personas: [personas[0]!], aiNicknames, random } });
  const bots = (await manager.fillAiSeats(id, owner.accountId)).members.filter(member => member.ai);
  expect(bots.map(bot => bot.displayName)).toEqual(aiNicknames);
  expect(bots.every(bot => bot.personaId === 'cold-recorder')).toBe(true);
});

it('avoids human and AI nicknames when filling a room in several batches', async () => {
  const random = { ...createTestRandom(), pick: <T>(items: readonly T[]): T => items[0]! };
  const manager = await lobby({ deps: { aiNicknames, random } });
  await manager.joinByInvitation(id, { ...guest, displayName: '可乐' });
  const first = (await manager.addAiAtSeat(id, owner.accountId, 1)).members.find(member => member.ai)!;
  expect(first.displayName).toBe('小麦');
  const bots = (await manager.fillAiSeats(id, owner.accountId)).members.filter(member => member.ai);
  expect(bots.map(bot => bot.displayName)).toEqual(['小麦', '小布丁', '白开水', '今天早睡', '路过看看']);
  expect(bots.find(bot => bot.accountId === first.accountId)?.displayName).toBe(first.displayName);
});

it('keeps an independently assigned nickname and avatar when changing persona', async () => {
  const manager = await lobby({ deps: { personas, aiAvatarIds, aiNicknames } });
  const filled = await manager.fillAiSeats(id, owner.accountId);
  const bot = filled.members.find(member => member.ai)!;
  const replacement = personas.find(persona => persona.id !== bot.personaId)!;
  const changed = await manager.setAiPersona(id, owner.accountId, bot.accountId, replacement.id);
  expect(changed.members.find(member => member.accountId === bot.accountId)).toMatchObject({
    displayName: bot.displayName, aiAvatarId: bot.aiAvatarId, personaId: replacement.id,
  });
});

it('uses suffixes only after the independent nickname pool is exhausted', async () => {
  const manager = await lobby({ deps: { aiNicknames: ['可乐'] } });
  await manager.joinByInvitation(id, { ...guest, displayName: '可乐' });
  const bots = (await manager.fillAiSeats(id, owner.accountId)).members.filter(member => member.ai);
  expect(bots.map(bot => bot.displayName)).toEqual(['可乐·2', '可乐·3', '可乐·4', '可乐·5', '可乐·6']);
});

it('assigns avatars independently of personas and keeps both catalogues diverse', async () => {
  const manager = await lobby({ deps: { personas, aiAvatarIds } });
  const view = await manager.fillAiSeats(id, owner.accountId);
  const bots = view.members.filter(member => member.ai);
  expect(new Set(bots.map(bot => bot.aiAvatarId)).size).toBe(5);
  expect(new Set(bots.map(bot => bot.personaId)).size).toBe(5);
  for (const bot of bots) expect(aiAvatarIds).toContain(bot.aiAvatarId);
  const first = bots[0]!;
  const replacement = personas.find(persona => persona.id !== first.personaId)!;
  const changed = await manager.setAiPersona(id, owner.accountId, first.accountId, replacement.id);
  expect(changed.members.find(member => member.accountId === first.accountId)?.aiAvatarId).toBe(first.aiAvatarId);
  expect((await manager.peek(id)).members.find(member => member.accountId === first.accountId)?.aiAvatarId).toBe(first.aiAvatarId);
});

it('balances repeats after either catalogue is exhausted, even with a constant random pick', async () => {
  const random = { ...createTestRandom(), pick: <T>(items: readonly T[]): T => items[0]! };
  const manager = await lobby({ seats: 20, limit: 32, deps: { personas, aiAvatarIds, random } });
  const bots = (await manager.fillAiSeats(id, owner.accountId)).members.filter(member => member.ai);
  const counts = (keys: readonly (string | number)[], selected: readonly (string | number | undefined)[]) =>
    keys.map(key => selected.filter(value => value === key).length);
  for (const distribution of [counts(aiAvatarIds, bots.map(bot => bot.aiAvatarId)), counts(personas.map(persona => persona.id), bots.map(bot => bot.personaId))]) {
    expect(Math.max(...distribution) - Math.min(...distribution)).toBeLessThanOrEqual(1);
  }
});

it('uses a separate random draw for avatars instead of deriving them from the chosen persona', async () => {
  const fill = async (lastAvatar: boolean) => {
    const random = { ...createTestRandom(), pick: <T>(items: readonly T[]): T =>
      typeof items[0] === 'number' && lastAvatar ? items.at(-1)! : items[0]! };
    const manager = await lobby({ deps: { personas, aiAvatarIds, random } });
    return (await manager.fillAiSeats(id, owner.accountId)).members.filter(member => member.ai);
  };
  const first = await fill(false), second = await fill(true);
  expect(first.map(bot => bot.personaId)).toEqual(second.map(bot => bot.personaId));
  expect(first.map(bot => bot.aiAvatarId)).not.toEqual(second.map(bot => bot.aiAvatarId));
});

it('avoids existing avatars during later fills and can assign an avatar without a persona catalogue', async () => {
  const manager = await lobby({ deps: { aiAvatarIds } });
  const first = (await manager.addAiAtSeat(id, owner.accountId, 1)).members.find(member => member.ai)!;
  const bots = (await manager.fillAiSeats(id, owner.accountId)).members.filter(member => member.ai);
  expect(new Set(bots.map(bot => bot.aiAvatarId)).size).toBe(5);
  expect(bots.find(bot => bot.accountId === first.accountId)?.aiAvatarId).toBe(first.aiAvatarId);
  expect(first.displayName).toBe('AI 玩家 1号');
  expect(first.personaId).toBeUndefined();
});

it('assigns each filled AI seat a distinct persona and nickname', async () => {
  const manager = await lobby({ deps: { personas } });
  const view = await manager.fillAiSeats(id, owner.accountId);
  const bots = view.members.filter(member => member.ai);
  expect(bots).toHaveLength(5);
  expect(new Set(bots.map(bot => bot.personaId)).size).toBe(5);
  for (const bot of bots) {
    expect(personas.find(persona => persona.id === bot.personaId)?.nickname).toBe(bot.displayName);
  }
});

it('reuses personas with a numeric suffix once the catalogue is exhausted', async () => {
  const manager = await lobby({ seats: 10, limit: 20, deps: { personas } });
  const view = await manager.fillAiSeats(id, owner.accountId);
  const names = view.members.filter(member => member.ai).map(member => member.displayName);
  expect(names).toHaveLength(10);
  expect(new Set(names).size).toBe(10);
  expect(names.filter(name => name.includes('·')).length).toBe(3);
});

it('lets the preparation controller switch an AI persona and keeps names unique', async () => {
  const manager = await lobby({ deps: { personas } });
  await manager.joinByInvitation(id, guest);
  const filled = await manager.fillAiSeats(id, owner.accountId);
  const bots = filled.members.filter(member => member.ai);
  const [first, second] = bots;
  const held = new Set(bots.map(member => member.personaId));
  const replacement = personas.find(persona => !held.has(persona.id))!;

  await expect(manager.setAiPersona(id, stranger, first!.accountId, replacement.id))
    .rejects.toMatchObject({ code: 'not-member' });
  await expect(manager.setAiPersona(id, guest.accountId, first!.accountId, replacement.id))
    .rejects.toMatchObject({ code: 'forbidden' });
  await expect(manager.setAiPersona(id, owner.accountId, guest.accountId, replacement.id))
    .rejects.toMatchObject({ code: 'invalid-configuration' });
  await expect(manager.setAiPersona(id, owner.accountId, first!.accountId, 'missing-persona'))
    .rejects.toMatchObject({ code: 'invalid-configuration' });

  expect(await manager.setAiPersona(id, owner.accountId, first!.accountId, first!.personaId!)).toEqual(filled);

  const clash = await manager.setAiPersona(id, owner.accountId, first!.accountId, second!.personaId!);
  const duplicated = clash.members.find(member => member.accountId === first!.accountId)!;
  expect(duplicated.personaId).toBe(second!.personaId);
  expect(duplicated.displayName).toBe(`${second!.displayName}·2`);

  const changed = await manager.setAiPersona(id, owner.accountId, first!.accountId, replacement.id);
  const updated = changed.members.find(member => member.accountId === first!.accountId)!;
  expect(updated.personaId).toBe(replacement.id);
  expect(updated.displayName).toBe(replacement.nickname);
  expect(changed.version).toBe(filled.version + 2);
});

it('rejects AI persona changes after the game starts', async () => {
  const manager = await lobby({ deps: { personas } });
  await manager.joinByInvitation(id, guest);
  await manager.sit(id, guest.accountId, 2);
  const filled = await manager.fillAiSeats(id, owner.accountId);
  const bot = filled.members.find(member => member.ai)!;
  await manager.startGame(id, owner.accountId, configuration).completed;
  await expect(manager.setAiPersona(id, owner.accountId, bot.accountId, 'pink-elf'))
    .rejects.toMatchObject({ code: 'room-started' });
});

it('fills and clears atomically and leaves seated humans and their version stable on a duplicate request', async () => {
  const changed = vi.fn();
  const manager = await lobby({ hosting: 'ai', deps: { onChange: changed } });
  const before = await manager.sit(id, owner.accountId, 2);
  changed.mockClear();
  const [first, again] = await Promise.all([manager.fillAiSeats(id, owner.accountId), manager.fillAiSeats(id, owner.accountId)]);
  expect(first.version).toBe(before.version + 1);
  expect(again).toEqual(first);
  expect(changed).toHaveBeenCalledTimes(1);
  expect(first.members.filter(m => m.ai).map(m => m.seat)).toEqual([1, 3, 4, 5]);
  expect(new Set(first.members.map(m => m.accountId)).size).toBe(5);
  expect(first.members[0]).not.toHaveProperty('ai');
  const cleared = await manager.clearAiSeats(id, owner.accountId);
  expect(cleared.members).toEqual(before.members);
  expect(await manager.clearAiSeats(id, owner.accountId)).toEqual(cleared);
  expect(changed).toHaveBeenCalledTimes(2);
});

it('serializes a human and a bot competing for one seat and supports nonconsecutive AI seats', async () => {
  const manager = await lobby();
  await manager.joinByInvitation(id, guest);
  await manager.addAiAtSeat(id, owner.accountId, 1);
  await manager.addAiAtSeat(id, owner.accountId, 4);
  const race = await Promise.allSettled([manager.sit(id, guest.accountId, 3), manager.addAiAtSeat(id, owner.accountId, 3)]);
  expect(race.filter(r => r.status === 'fulfilled')).toHaveLength(1);
  expect(race.find(r => r.status === 'rejected')).toMatchObject({ reason: { code: 'seat-occupied' } });
  const view = await manager.peek(id);
  expect(view.members.filter(m => m.seat === 3)).toHaveLength(1);
  expect(view.members.filter(m => m.ai).map(m => m.seat)).toEqual(expect.arrayContaining([1, 4]));
  await expect(manager.addAiAtSeat(id, owner.accountId, 1)).rejects.toMatchObject({ code: 'seat-occupied' });
  await expect(manager.sit(id, guest.accountId, 4)).rejects.toMatchObject({ code: 'seat-occupied' });
  await expect(manager.addAiAtSeat(id, owner.accountId, 0)).rejects.toMatchObject({ code: 'invalid-seat' });
});

it('accounts for the spectator owner and independent storyteller before allocating a whole batch', async () => {
  const changed = vi.fn();
  const manager = await lobby({ limit: 6, deps: { onChange: changed } });
  await manager.joinByInvitation(id, guest);
  const before = await manager.transferStoryteller(id, owner.accountId, guest.accountId);
  changed.mockClear();
  await expect(manager.fillAiSeats(id, guest.accountId)).rejects.toMatchObject({ code: 'room-full' });
  expect(await manager.peek(id)).toEqual(before);
  expect(changed).not.toHaveBeenCalled();
  await manager.addAiAtSeat(id, guest.accountId, 3);
  await expect(manager.fillAiSeats(id, guest.accountId)).rejects.toMatchObject({ code: 'room-full' });
  expect((await manager.peek(id)).members).toHaveLength(3);
});

it('authenticates the preparation controller before checking billing and checks the owner account', async () => {
  const available = vi.fn(async () => false);
  const manager = await lobby({ deps: { aiAvailable: available } });
  await manager.joinByInvitation(id, guest);
  const before = await manager.transferStoryteller(id, owner.accountId, guest.accountId);
  await expect(manager.fillAiSeats(id, owner.accountId)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(manager.addAiAtSeat(id, stranger, 2)).rejects.toMatchObject({ code: 'not-member' });
  expect(available).not.toHaveBeenCalled();
  await expect(manager.addAiAtSeat(id, guest.accountId, 2)).rejects.toMatchObject({ code: 'ai-model-unavailable' });
  expect(available).toHaveBeenCalledWith(owner.accountId);
  expect(await manager.peek(id)).toEqual(before);
});

it('restricts virtual identities to their seat and lets the preparation controller remove one AI', async () => {
  const manager = await lobby();
  await manager.joinByInvitation(id, guest);
  await manager.transferStoryteller(id, owner.accountId, guest.accountId);
  const before = await manager.addAiAtSeat(id, guest.accountId, 3);
  const bot = before.members.find(m => m.ai)!.accountId;
  for (const action of [
    () => manager.transferHost(id, owner.accountId, bot),
    () => manager.transferStoryteller(id, owner.accountId, bot),
    () => manager.assignSeat(id, guest.accountId, bot, 1),
    () => manager.removeFromSeat(id, guest.accountId, bot),
    () => manager.stand(id, bot),
    () => manager.sit(id, bot, 1),
    () => manager.ban(id, owner.accountId, bot),
    () => manager.kick(id, owner.accountId, bot),
    () => manager.joinByInvitation(id, { accountId: bot, displayName: '冒名' }),
    () => manager.join(id, { accountId: bot, displayName: '冒名' }),
  ]) await expect(action()).rejects.toMatchObject({ code: 'forbidden' });
  expect(await manager.peek(id)).toEqual(before);
  await expect(manager.kick(id, guest.accountId, owner.accountId)).rejects.toMatchObject({ code: 'forbidden' });
  expect((await manager.kick(id, guest.accountId, bot)).members).toHaveLength(2);
});

it('removes clipped AI members, retains stable identities and refuses to clip a human', async () => {
  const manager = await lobby({ seats: 7 });
  await manager.joinByInvitation(id, guest);
  await manager.sit(id, guest.accountId, 7);
  const full = await manager.fillAiSeats(id, owner.accountId);
  await expect(manager.setSeatCount(id, owner.accountId, 5)).rejects.toMatchObject({ code: 'invalid-player-count' });
  expect(await manager.peek(id)).toEqual(full);
  const removed = await manager.removeSeat(id, owner.accountId, 3);
  expect(removed.members.find(m => m.accountId === full.members.find(m => m.seat === 3)!.accountId)).toBeUndefined();
  expect(removed.members.find(m => m.seat === 3)!.accountId).toBe(full.members.find(m => m.seat === 4)!.accountId);
  await manager.stand(id, guest.accountId);
  await manager.addAiAtSeat(id, owner.accountId, 6);
  const smaller = await manager.setSeatCount(id, owner.accountId, 5);
  expect(smaller.members.filter(m => m.ai).map(m => m.seat)).toEqual([1, 2, 3, 4, 5]);
});

it('closes the lobby when the final human leaves a table of AI players', async () => {
  const manager = await lobby({ limit: 6 });
  expect((await manager.fillAiSeats(id, owner.accountId)).members).toHaveLength(6);
  const closed = await manager.leave(id, owner.accountId);
  expect(closed).toMatchObject({ status: 'closed', members: [] });
  await expect(manager.peek(id)).rejects.toMatchObject({ code: 'room-not-found' });
});

it('rechecks the start owner and locks the game generation through finish and disposal', async () => {
  let available: AccountId = owner.accountId;
  const started = vi.fn<NonNullable<RoomManagerDeps['onGameStarted']>>();
  const ended = vi.fn(), disposed = vi.fn();
  const outcomes: FinishedGame[] = [];
  const manager = await lobby({ deps: {
    aiAvailable: async account => available === account,
    onGameStarted: started, onRoomEnded: ended, onRoomDisposed: disposed, onGameFinished: outcome => { outcomes.push(outcome); },
  } });
  await manager.joinByInvitation(id, guest);
  await manager.sit(id, guest.accountId, 2);
  await manager.fillAiSeats(id, owner.accountId);
  await manager.transferHost(id, owner.accountId, guest.accountId);
  await expect(manager.startGame(id, owner.accountId, configuration).completed).rejects.toMatchObject({ code: 'ai-model-unavailable' });
  expect(started).not.toHaveBeenCalled();
  available = guest.accountId;
  await manager.setAiSpeech(id, guest.accountId, { preset: 'relaxed' });
  const { gameId } = await manager.startGame(id, owner.accountId, configuration).completed;
  await manager.transferHost(id, guest.accountId, owner.accountId);
  expect(started).toHaveBeenCalledExactlyOnceWith(
    expect.objectContaining({ status: 'playing', hostId: guest.accountId }), gameId, TEST_SCRIPT.roles, { preset: 'relaxed' },
  );
  expect(Object.isFrozen(started.mock.calls[0]![2])).toBe(true);
  for (const action of [
    () => manager.fillAiSeats(id, owner.accountId), () => manager.clearAiSeats(id, owner.accountId),
    () => manager.addAiAtSeat(id, owner.accountId, 1),
  ]) await expect(action()).rejects.toMatchObject({ code: 'room-started' });
  await manager.dispatch(id, owner.accountId, { type: 'forceEnd', winner: 'good', reason: '测试' }).completed;
  expect(ended).toHaveBeenCalledExactlyOnceWith(id, gameId);
  expect(outcomes[0]?.players.filter(p => p.ai).map(p => p.seat)).toEqual([1, 3, 4, 5]);
  expect(outcomes[0]?.players.find(p => p.seat === 2)).not.toHaveProperty('ai');
  await manager.close(id, owner.accountId);
  expect(disposed).toHaveBeenCalledExactlyOnceWith(id, gameId);
});

it('rejects a revoked storyteller model independently of the new owner’s valid player model', async () => {
  const revoked = new Set<AccountId>();
  const manager = await lobby({ hosting: 'ai', deps: { aiAvailable: async who => !revoked.has(who) } });
  await manager.joinByInvitation(id, guest);
  await manager.setScript(id, owner.accountId, TEST_SCRIPT);
  await manager.fillAiSeats(id, owner.accountId);
  await manager.transferHost(id, owner.accountId, guest.accountId);
  revoked.add(owner.accountId);
  await expect(manager.startGame(id, guest.accountId).completed).rejects.toMatchObject({ code: 'ai-model-unavailable' });
  expect((await manager.peek(id)).status).toBe('lobby');
});


it('rejects a snapshot that began in the lobby and completed after a new game attached', async () => {
  const repository = createInMemoryRoomRepository();
  const manager = await lobby({ deps: { repository } });
  await manager.fillAiSeats(id, owner.accountId);
  const previous = (await repository.find(id))!;
  let resume!: () => void;
  const gate = new Promise<void>(resolve => { resume = resolve; });
  vi.spyOn(repository, 'find').mockImplementationOnce(async () => { await gate; return previous; });
  const pending = manager.getGameSnapshot(id, owner.accountId);
  const current = await manager.startGame(id, owner.accountId, configuration).completed;
  resume();
  await expect(pending).rejects.toMatchObject({ code: 'game-not-started' });
  expect((await manager.getGameSnapshot(id, owner.accountId)).gameId).toBe(current.gameId);
});

it.each([true, false])('rejects chat without storing or delivering it until registration settles (admitted=%s)', async admitted => {
  let arrived!: () => void, release!: () => void;
  const entering = new Promise<void>(resolve => { arrived = resolve; });
  const gate = new Promise<void>(resolve => { release = resolve; });
  const onChat = vi.fn<NonNullable<RoomManagerDeps['onChat']>>();
  const manager = await lobby({ deps: {
    beforeGameStarted: async () => { arrived(); await gate; if (!admitted) throw Error('registration failed'); },
    onChat,
  } });
  await manager.fillAiSeats(id, owner.accountId);
  const attempt = manager.startGame(id, owner.accountId, configuration);
  const channel = { kind: 'public' } as const;
  const send = () => manager.chatSend(id, owner.accountId, channel, 'test');
  const history = () => manager.getChatHistory(id, owner.accountId, channel, 0, 10);
  await entering;
  try {
    await expect(send()).rejects.toMatchObject({ code: 'game-busy' });
    expect(await history()).toMatchObject({ head: 0, entries: [] });
    expect(onChat).not.toHaveBeenCalled();
  } finally { release(); }
  if (admitted) await attempt.completed;
  else await expect(attempt.completed).rejects.toThrow('registration failed');
  await send();
  expect(await history()).toMatchObject({ head: 1, entries: [{ body: 'test', seq: 1 }] });
  expect(onChat).toHaveBeenCalledTimes(1);
  const event = onChat.mock.calls[0]![0];
  if (admitted) {
    expect(event.gameId).toBe((await attempt.completed).gameId);
    expect(event.publication?.entry).toEqual(event.entry);
  } else {
    expect(event.gameId).toBeUndefined();
    expect(event.publication).toBeUndefined();
  }
});

it('waits for durable registration before binding any model and rolls back an asynchronous failure', async () => {
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const started = vi.fn();
  const manager = await lobby({ deps: { beforeGameStarted: async () => { await gate; throw new Error('archive unavailable'); }, onGameStarted: started } });
  await manager.fillAiSeats(id, owner.accountId);
  const attempt = manager.startGame(id, owner.accountId, configuration);
  await new Promise<void>(resolve => setTimeout(resolve, 0));
  expect(started).not.toHaveBeenCalled();
  release();
  await expect(attempt.accepted).rejects.toThrow('archive unavailable');
  expect(await manager.peek(id)).toMatchObject({ status: 'lobby' });
});

it('disposes a failed start binding before retrying with a new game id and the current owner', async () => {
  const started = vi.fn<NonNullable<RoomManagerDeps['onGameStarted']>>()
    .mockImplementationOnce(() => { throw new Error('startup binding failed'); });
  const disposed = vi.fn(), ended = vi.fn();
  const manager = await lobby({ deps: { onGameStarted: started, onRoomDisposed: disposed, onRoomEnded: ended } });
  await manager.joinByInvitation(id, guest);
  await manager.fillAiSeats(id, owner.accountId);
  const attempt = manager.startGame(id, owner.accountId, configuration);
  await expect(attempt.accepted).rejects.toThrow('startup binding failed');
  await expect(attempt.completed).rejects.toThrow('startup binding failed');
  const failedGame = started.mock.calls[0]![1];
  expect(disposed).toHaveBeenCalledExactlyOnceWith(id, failedGame);
  expect(ended).not.toHaveBeenCalled();
  await expect(manager.peek(id)).resolves.toMatchObject({ status: 'lobby' });
  await manager.transferHost(id, owner.accountId, guest.accountId);
  const current = await manager.startGame(id, owner.accountId, configuration).completed;
  expect(current.gameId).not.toBe(failedGame);
  expect(started).toHaveBeenLastCalledWith(
    expect.objectContaining({ hostId: guest.accountId }), current.gameId, TEST_SCRIPT.roles, { preset: 'balanced' },
  );
  expect(Object.isFrozen(started.mock.lastCall![2])).toBe(true);
  expect(disposed).toHaveBeenCalledTimes(1);
});

it('disables AI seat creation in isolated managers and rejects generated identity collisions atomically', async () => {
  const isolated = await lobby({ deps: { aiMemberId: undefined } });
  await expect(isolated.fillAiSeats(id, owner.accountId)).rejects.toMatchObject({ code: 'forbidden' });
  const collisions = await lobby({ deps: { aiMemberId: () => 'bot' as AccountId } });
  await expect(collisions.fillAiSeats(id, owner.accountId)).rejects.toMatchObject({ code: 'invalid-configuration' });
  expect((await collisions.peek(id)).members).toHaveLength(1);
});

it('clears loaded AI seats in a runtime without an identity generator', async () => {
  const repository = createInMemoryRoomRepository();
  const source = await lobby({ deps: { repository } });
  await source.fillAiSeats(id, owner.accountId);
  const isolated = createRoomManager({
    repository, roomId: () => id, gameId: createTestGameIds(), now: () => 10,
    keys: createTestRoomKeyHasher(), joinThrottle: createInMemoryJoinThrottle(),
    registry: createTestRegistry(), random: createTestRandom(), aiAvailable: async () => true,
  });
  managers.push(isolated);
  const cleared = await isolated.clearAiSeats(id, owner.accountId);
  expect(cleared.members.some(member => member.ai)).toBe(false);
  expect(cleared.members.map(member => member.accountId)).toEqual([owner.accountId]);
});
