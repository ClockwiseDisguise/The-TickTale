import { createMemoryRecordRepositories } from '../../src/infrastructure/record-repositories.js';
import { expect, it } from 'vitest';
import { renderJournalEntry } from '@ticktale/characters/journal-text';
import { drunk, fortuneTeller, spy } from '@ticktale/characters';
import type { ApplicationActor, AuthorizedSeatEvent } from '@ticktale/communication';
import type { AccountId, GameId, RoomId, StorytellerQuestion } from '@ticktale/core';
import {
  createInMemoryAdmissionPluginStateRepository,
  createInMemoryAccountRepository, createInMemoryAiPresetRepository, createInMemoryAiSettingsRepository,
  createInMemoryAvatarFrameRepository, createInMemoryBubbleThemeRepository, createInMemoryCardBackRepository,
  createInMemoryCustomScriptRepository,
  createInMemoryFriendRepository, createInMemoryInvitationCodeRepository, createInMemorySessionStore,
} from '@ticktale/persistence';
import { PROTOCOL_VERSION, clientRequestSchema, type RoomViewDto } from '@ticktale/protocol';
import { createGameSession } from '@ticktale/room';
import { createAccountServices } from '../../src/application/accounts/services.js';
import { createSeatFactsStore } from '../../src/application/ai-player/runtime/room-ai-context.js';
import { playerScriptRoleIds, playerScriptRoles } from '../../src/application/ai-player/runtime/room-ai-player-reference.js';
import { createApplication } from '../../src/application/create-application.js';
import { mapGameSnapshot } from '../../src/application/rooms/view-mapper.js';
import { snapshotPlayerContext } from '../../../../packages/llm/src/player/context.js';
import { createInitialPlayerState } from '../../../../packages/llm/src/player/state.js';
import { createTestRandom, createTestRegistry } from '../../../../packages/room/test/test-kit.js';

const actor = (id: string): ApplicationActor => ({ id, displayName: id });

it('projects the same accepted choice and delivery statuses for real and simulated Fortune Tellers', async () => {
  const registry = createTestRegistry();
  registry.register(drunk);
  registry.register(fortuneTeller);
  const accountId = 'observer' as AccountId;
  const viewer = { kind: 'player', seat: 1 } as const;
  const gameId = 'same-visible-game' as GameId;
  const reading = { type: 'demonAmongTwo', players: [{ seat: 2 }, { seat: 6 }], yes: true } as const;
  const modelState = createInitialPlayerState([2, 3, 4, 5, 6], { cardId: 'pink-elf' });

  async function played(simulated: boolean) {
    const game = createGameSession({ gameId, roomId: '100001' as RoomId, registry, random: createTestRandom() });
    const roles = [simulated ? 'drunk' : 'fortuneteller', 'washerwoman', 'librarian', simulated ? 'investigator' : 'butler', 'poisoner', 'imp'];
    await game.start({ gameId, script: { roles: ['drunk', 'fortuneteller', 'washerwoman', 'librarian', 'investigator', 'butler', 'poisoner', 'imp'], minPlayers: 6, maxPlayers: 6 },
      seats: roles.map((role, index) => ({ role, seat: index + 1 })), options: { spectatorVisibility: 'public' },
      ...(simulated ? { setupChoices: new Map([[1, { disguise: 'fortuneteller' }]]) } : {}) });
    const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
    try {
      if (!simulated) {
        await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
        game.answer(game.pending[0]!.id, [2], true);
      }
      await expect.poll(() => game.pending[0]?.ownerSeat).toBe(1);
      game.answer(game.pending[0]!.id, [2, 6]);
      await expect.poll(() => game.pending[0]?.kind).toBe('storyteller');
      const decision = game.pending[0]!;
      const question = decision.question as StorytellerQuestion;
      if (question.type !== 'freeform' || question.form?.type !== 'informationPlan') throw Error('expected an information plan');
      const { plan } = question.form;
      const option = plan.options.find(({ message }) => message.type === 'demonAmongTwo' && message.yes === reading.yes
        && message.players.length === reading.players.length
        && message.players.every((player, index) => player.seat === reading.players[index]!.seat));
      expect(option?.message).toEqual(reading);
      const registrationVariantId = plan.defaultVariantByOption[option!.id] ?? option!.registrationVariantIds[0];
      game.answer(decision.id, { planId: plan.id, revision: plan.revision, optionId: option!.id,
        ...(registrationVariantId === undefined ? {} : { registrationVariantId }) }, true);
      await night;

      const events = game.seatHistory(1, accountId);
      const statuses = events.flatMap(event => event.kind === 'role-action' ? [{ id: event.id, roleId: event.roleId, state: event.state }] : []);
      const snapshot = mapGameSnapshot(game.snapshot(viewer, accountId))!;
      const store = createSeatFactsStore({ seat: 1, subscribe: () => () => {},
        read: async () => ({ game: { ...snapshot, self: snapshot.self! }, names: [], head: events.length, events }) });
      try {
        await store.initialize();
        return { statuses, input: snapshotPlayerContext({ ...store.read(), ...modelState }) };
      } finally { store.dispose(); }
    } finally { game.close(); await night.catch(() => {}); }
  }

  const genuine = await played(false);
  const simulated = await played(true);
  expect(genuine.statuses).toEqual([
    { id: 'role-action:1:1:received', roleId: 'fortuneteller', state: 'received' },
    { id: 'role-action:1:1:completed', roleId: 'fortuneteller', state: 'completed' },
  ]);
  expect(simulated.statuses).toEqual(genuine.statuses);
  expect(JSON.stringify(simulated.input)).toBe(JSON.stringify(genuine.input));
});

it('retains the four original Spy journal records and only its opened display on the authorized seat', async () => {
  const registry = createTestRegistry();
  registry.register(spy);
  const roles = ['spy', 'washerwoman', 'librarian', 'investigator', 'imp'];
  const gameId = 'spy-history' as GameId;
  const owner = 'p1' as AccountId;
  const game = createGameSession({ gameId, roomId: '100001' as RoomId, registry, random: createTestRandom(),
    members: [{ accountId: owner, seat: 1 }] });
  await game.start({ gameId, script: { roles, minPlayers: 5, maxPlayers: 5 },
    seats: roles.map((role, i) => ({ seat: i + 1, role })), options: { spectatorVisibility: 'public' } });
  const night = game.dispatch({ type: 'enterNight' }, { kind: 'storyteller' });
  try {
    await expect.poll(() => game.pending.length).toBe(1);
    game.answer(game.pending[0]!.id, { confirmed: true }, true);
    const viewer = { kind: 'player', seat: 1 } as const;
    const grant = game.snapshot(viewer, owner).grimoire!.id!;
    game.grimoireOperation('open', grant, viewer, owner);
    const players = game.snapshot(viewer, owner).grimoire!.players;
    game.grimoireOperation('close', grant, viewer, owner);
    game.grimoireOperation('finish', grant, viewer, owner);
    await night;
    for (const seat of [1, 2]) {
      const account = ('p' + seat) as AccountId;
      const events = game.seatHistory(seat, account);
      const snapshot = mapGameSnapshot(game.snapshot({ kind: 'player', seat }, account))!;
      const journal = events.flatMap(event => event.kind === 'journal' && event.entry.event.type === 'grimoire.display'
        ? [{ id: event.entry.id, text: renderJournalEntry(event.entry), state: event.entry.event.state }] : []);
      expect(journal.map(row => row.state)).toEqual(seat === 1 ? ['authorized', 'opened', 'collapsed', 'ended'] : []);
      const store = createSeatFactsStore({ seat, subscribe: () => () => {},
        read: async () => ({ game: { ...snapshot, self: snapshot.self! }, names: [], head: events.length, events }) });
      try {
        await store.initialize();
        const facts = store.read();
        expect(facts.actions.filter(row => journal.some(entry => entry.id === row.id)).map(({ id, text }) => ({ id, text })))
          .toEqual(journal.map(({ id, text }) => ({ id, text })));
        expect(facts.information.filter(row => row.text.startsWith('{"type":"grimoire.displayed"')).map(({ id, text }) => [id, JSON.parse(text)]))
          .toEqual(seat === 1 ? [[journal[1]!.id, { type: 'grimoire.displayed', players }]] : []);
      } finally { store.dispose(); }
    }
  } finally { game.close(); await night.catch(() => {}); }
});

it('recovers pre-startup chat and pushes only current-seat deliveries through the application binding', async () => {
  const services = createAccountServices(createInMemoryAccountRepository(), createInMemoryFriendRepository(),
    createMemoryRecordRepositories(), createInMemoryInvitationCodeRepository(), createInMemorySessionStore(), {
      sessionTtlMs: 60_000, admissionPluginStateRepository: createInMemoryAdmissionPluginStateRepository(), aiSettingsRepository: createInMemoryAiSettingsRepository(), aiPresetRepository: createInMemoryAiPresetRepository(),
      avatarFrameRepository: createInMemoryAvatarFrameRepository(), bubbleThemeRepository: createInMemoryBubbleThemeRepository(), cardBackRepository: createInMemoryCardBackRepository(),
      customScriptRepository: createInMemoryCustomScriptRepository(),
    });
  let now = 1000;
  const runtime = createApplication(services, 'session', { manualClock: true, recordGame: false, now: () => now });
  const app = runtime.application;
  const host = actor('host'), spectator = actor('spectator');
  const players = [1, 2, 3, 4, 5].map(seat => actor(`p${seat}`));
  const observer = players[0]!;
  const send = (sender: ApplicationActor, type: string, payload: unknown) => app.request(sender,
    clientRequestSchema.parse({ version: PROTOCOL_VERSION, kind: 'request', requestId: crypto.randomUUID(), type, payload }));
  try {
    const { id: roomId } = await send(host, 'room.create', { title: '原始记录', roomKey: 'Night-26' }) as RoomViewDto;
    await send(host, 'room.chooseStoryteller', { roomId, kind: 'human' });
    await send(spectator, 'room.join', { roomId, roomKey: 'Night-26' });
    for (const [index, player] of players.entries()) {
      await send(player, 'room.join', { roomId, roomKey: 'Night-26' });
      await send(player, 'room.sit', { roomId, seat: index + 1 });
    }
    const roles = ['soldier', 'mayor', 'slayer', 'poisoner', 'imp'];
    await send(host, 'game.start', { roomId, configuration: { seatCount: 5,
      script: { id: 'test', name: 'Test', roles, minPlayers: 5, maxPlayers: 5 },
      times: { night: 15, chat: 60, nomination: 10, debate: 15, vote: 5 },
      rolePresets: roles.map((role, index) => ({ role, seat: index + 1 })),
    } });
    await expect.poll(async () => (await app.snapshot(observer, roomId)).game?.lifecycle).toBe('ready');
    const snapshot = await app.snapshot(observer, roomId);
    const gameId = snapshot.game!.id;
    const direct = (sender: ApplicationActor, target: ApplicationActor, body: string) =>
      send(sender, 'chat.send', { roomId, channel: 'direct', peerAccountId: target.id, body });
    const group = (sender: ApplicationActor, body: string) => send(sender, 'chat.send', { roomId, channel: 'public', body });
    const quote = '转述：“我是圣徒。”！？';
    await direct(spectator, observer, quote);
    await group(host, quote);

    const binding = app.bindSeatHistory(observer, roomId, gameId, 1);
    const live: AuthorizedSeatEvent[] = [];
    const unsubscribe = binding.subscribe(event => { if (event) live.push(event); });
    const store = createSeatFactsStore(binding);
    await store.initialize();
    const state = createInitialPlayerState([2, 3, 4, 5], { cardId: 'pink-elf' });
    const input = () => JSON.stringify(snapshotPlayerContext({ ...store.read(), ...state }));
    const before = input();
    const revision = store.read().revision;
    const originalPrivate = store.read().privateChat;
    const originalPublic = store.read().publicChat;
    expect(originalPrivate).toMatchObject([
      { channel: 'direct', from: { kind: 'spectator', id: spectator.id, name: spectator.displayName }, to: 1, text: quote },
    ]);
    expect(originalPublic).toMatchObject([
      { from: { kind: 'storyteller', id: host.id, name: host.displayName }, text: quote },
    ]);
    expect(originalPrivate[0]?.id).not.toBe(originalPublic[0]?.id);
    expect(originalPublic[0]).not.toHaveProperty('to');
    expect(playerScriptRoleIds(snapshot)).toEqual(roles);
    const expectedCategories = ['townsfolk', 'townsfolk', 'townsfolk', 'minion', 'demon'];
    const expectedReferences = roles.map((id, index) => [id, expectedCategories[index]]);
    expect(playerScriptRoles(snapshot).map(({ id, category }) => [id, category])).toEqual(expectedReferences);
    const scriptWithCustomId = { setup: { ...snapshot.setup, script: { ...snapshot.setup.script!, roles: [...roles, 'ExactCustomId'] } } };
    expect(playerScriptRoleIds(scriptWithCustomId)).toEqual([...roles, 'ExactCustomId']);
    expect(playerScriptRoles(scriptWithCustomId).map(({ id, category }) => [id, category])).toEqual(expectedReferences);

    // A disconnected subscriber still polls the actual room under the original account binding.
    const disconnected = createSeatFactsStore({ ...binding, subscribe: () => () => {} });
    await disconnected.initialize();
    const disconnectedRevision = disconnected.revision();
    now += 500;
    await direct(players[1]!, players[2]!, '其他席位的私聊。');
    await disconnected.poll();
    expect(disconnected.revision()).toBe(disconnectedRevision);
    expect(JSON.stringify(snapshotPlayerContext({ ...disconnected.read(), ...state }))).toBe(before);
    await store.refresh();
    expect(live).toEqual([]);
    expect(input()).toBe(before);
    expect(store.read().revision).toBe(revision);

    await direct(observer, host, '发送给说书人的回话。');
    expect(disconnected.revision()).toBe(disconnectedRevision);
    await disconnected.poll();
    expect(disconnected.read()).toEqual(store.read());
    expect(live).toHaveLength(1);
    const replay = await binding.read();
    expect(replay.events).toContainEqual(live[0]);
    expect(store.read().privateChat.at(-1)).toMatchObject({ from: 1, to: { kind: 'storyteller', id: host.id }, text: '发送给说书人的回话。' });
    await expect(app.bindSeatHistory(observer, roomId, gameId, 2).read()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(app.bindSeatHistory(spectator, roomId, gameId, 1).read()).rejects.toMatchObject({ code: 'forbidden' });
    await expect(app.bindSeatHistory(observer, roomId, 'other-game', 1).read()).rejects.toMatchObject({ code: 'game-not-started' });

    store.dispose();
    unsubscribe();
    const rebuilt = createSeatFactsStore(binding);
    await rebuilt.initialize();
    expect(rebuilt.read().privateChat).toEqual([
      ...originalPrivate, expect.objectContaining({ id: expect.any(String), text: '发送给说书人的回话。' }),
    ]);
    expect(rebuilt.read().publicChat).toEqual(originalPublic);
    await direct(spectator, observer, '离开前送达。');
    await disconnected.poll();
    expect(disconnected.read().privateChat.at(-1)).toMatchObject({ from: { kind: 'spectator', id: spectator.id }, text: '离开前送达。' });
    await group(host, '随后公开送达。');
    await disconnected.poll();
    expect(disconnected.read().publicChat.at(-1)).toMatchObject({ text: '随后公开送达。' });
    disconnected.dispose();
    rebuilt.dispose();
  } finally { runtime.dispose(); }
});
