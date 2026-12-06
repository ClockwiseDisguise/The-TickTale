import { expect, it } from 'vitest';
import * as core from '../src/index.js';
import type { DayDeclarationDefinition } from '../src/day/ability-types.js';
import type { PluginContext } from '../src/plugin/plugin-context.js';
import { createStubDecisionGateway } from '../src/testing/index.js';
import { createTestHost } from './production-test-host.js';
import { makeRegistry, testPlayer, testState } from './night-test-kit.js';

const signal = (target = 2, id = 'signal-one') => ({ type: 'custom' as const, tag: 'beacon-pulse', text: `${target}:${id}` });
const presentation = (claim: core.PublicClaim) => claim.type === 'custom'
  ? { ability: 'beacon-pulse', target: Number(claim.text?.split(':')[0]), intentId: claim.text!.split(':')[1]! } : undefined;
const definition: DayDeclarationDefinition = {
  id: 'beacon-pulse', matches: claim => claim.type === 'custom' && claim.tag === 'beacon-pulse',
  allowDead: true, interrupts: ['debate', 'vote'], stages: ['chat', 'debate', 'vote', 'complete'],
  quota: { key: 'beacon-attempts', limit: 7, units: claim => claim.type === 'custom' ? 2 : 1 },
  presentation, logResolution: true,
  confirm: async (ctx, _claim, status) => { await ctx.update(draft => { draft.state.confirmed = status?.eligible ?? false; }); },
};
function fixture(dead = false) {
  const beacon = { id: 'beacon', team: 'townsfolk' as const, actsWhileDead: true,
    dayAbilities: {
      declarations: [definition], visits: [{ id: 'archive', matches: (request: { type: string }) => request.type === 'archive', allowDead: true }],
      actual: (ctx: PluginContext, id: string) => id === 'beacon-pulse' ? { eligible: ctx.state.confirmed !== true, remaining: 3 } : undefined,
    },
    hooks: {
      onPublicClaim: async (ctx: PluginContext, event: core.PublicClaimEvent) => {
        if (event.player.seat === ctx.self.seat && ctx.state.confirmed === true && definition.matches(event.claim)) await ctx.kill({ seat: presentation(event.claim)!.target, alive: true });
      },
      onPrivateVisit: async (ctx: PluginContext) => { await ctx.update(draft => { draft.state.visited = true; }); },
    },
  };
  const registry = makeRegistry([beacon, { id: 'spectator-role', team: 'townsfolk', hooks: {} }, { id: 'sentinel', team: 'demon', hooks: {} }]);
  const state = testState('day', 1, [testPlayer(1, { role: 'beacon', alive: !dead }), ...[2, 3, 4].map(seat => testPlayer(seat, { role: 'spectator-role' })), testPlayer(5, { role: 'sentinel', alignment: 'evil' })]);
  if (dead) core.recordGameEvent(state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 1, alive: false } });
  const host = createTestHost(state, registry, createStubDecisionGateway([], { autoConfirm: true }));
  const loop = core.createGameLoop({ state, registry, gateway: host.gateway, contexts: host.factory, deathResolver: host.deathResolver });
  return { state, registry, host, loop, beacon };
}

it('accepts an arbitrary plugin declaration from a publicly dead actor and dispatches its confirmation and resolution', async () => {
  const h = fixture(true);
  await h.loop.publicClaim({ player: 1, claim: signal() });
  expect(h.state.players[1]!.alive).toBe(false);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'declaration.resolved', ability: 'beacon-pulse', actor: 1, target: 2, died: true }) }));
});

it('gives a publicly dead bluff the declared ceremony without requiring the actual role', async () => {
  const h = fixture();
  h.state.players[2]!.alive = false;
  core.recordGameEvent(h.state, { audience: { kind: 'public' }, event: { type: 'life.announced', seat: 3, alive: false } });
  await h.loop.publicClaim({ player: 3, claim: signal() });
  expect(h.state.players[1]!.alive).toBe(true);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'declaration.resolved', ability: 'beacon-pulse', actor: 3, died: false }) }));
});

it('makes declaration intents idempotent and rejects changed content for the same presentation id', async () => {
  const h = fixture();
  await h.loop.publicClaim({ player: 1, claim: signal() });
  await h.loop.publicClaim({ player: 1, claim: signal() });
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  await expect(h.loop.publicClaim({ player: 1, claim: signal(3) })).rejects.toThrow(/intentId/);
});

it('uses the command envelope id for declaration logging and replay even when the plugin presentation supplies a different id', async () => {
  const h = fixture();
  const request = { player: 1, intentId: 'network-action', claim: signal(2, 'presentation-action') };
  await h.loop.publicClaim(request);
  await h.loop.publicClaim(request);
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
  expect(h.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({
    type: 'declaration.resolved', intentId: 'network-action', died: true,
  }) }));
  await expect(h.loop.publicClaim({ ...request, claim: signal(3, 'another-presentation') })).rejects.toThrow(/intentId/);
  await h.loop.publicClaim({ ...request, intentId: 'next-network-action' });
  expect(h.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(2);
});

it('validates a declaration envelope id independently of an existing legacy payload id', () => {
  const h = fixture();
  expect(() => core.assertCommand(h.state, { type: 'publicClaim', actor: { kind: 'player', seat: 1 },
    intentId: 'bad envelope', claim: { type: 'slayer', target: 2, intentId: 'legacy-valid' } }, h.registry)).toThrow(/intentId/);
});

it('accepts an arbitrary private visit with plugin-defined death permission', async () => {
  const h = fixture(true);
  const command = { type: 'privateVisit' as const, actor: { kind: 'player' as const, seat: 1 }, request: { type: 'archive' }, intentId: 'visit-one' };
  expect(() => core.assertCommand(h.state, command, h.registry)).not.toThrow();
  await h.loop.privateVisit(1, command.request, command.intentId);
  expect(h.host.pluginStates.get(1)?.visited).toBe(true);
});

it('keeps admission based on public life while actual death remains private', async () => {
  const h = fixture();
  h.state.players[0]!.alive = false;
  await expect(h.loop.publicClaim({ player: 1, claim: { type: 'statement', text: 'still publicly alive' } })).resolves.toBeDefined();
});

it('resolves plugin quotas and interruption permissions without action names in the host', () => {
  const h = fixture();
  const def = core.resolveDayDeclaration(h.registry, signal());
  expect(core.declarationQuota(def, signal())).toEqual({ key: 'beacon-attempts', limit: 7, units: 2 });
  expect(core.declarationCanInterrupt(def, 'vote')).toBe(true);
  expect(core.declarationCanInterrupt(core.resolveDayDeclaration(makeRegistry([]), signal()), 'vote')).toBe(false);
  expect(core.declarationStages(core.resolveDayDeclaration(makeRegistry([]), signal()))).toEqual(['chat', 'nominations', 'debate']);
});

it('passes only authorized visible knowledge to recursively delegated projections and stops cycles', () => {
  const h = fixture();
  const visible = { id: 'visible', audience: { kind: 'seat', seat: 1 }, event: { type: 'information.received', recipientSeat: 1, channel: 'setup', actualMessage: { type: 'identity', role: 'beacon', alignment: 'good' } } } as core.JournalEntry;
  const hidden = { ...visible, id: 'hidden', audience: { kind: 'truth' } } as core.JournalEntry;
  h.registry.register({ id: 'proxy', team: 'townsfolk', hooks: {}, dayAbilities: { project: view => view.project({ role: 'view-only', entries: view.entries, origin: hidden }) } });
  h.registry.register({ id: 'view-only', team: 'townsfolk', hooks: {}, dayAbilities: { project: view => ({ abilities: [{ role: view.role, epoch: view.origin?.id ?? 'none', remaining: view.entries.length }] }) } });
  expect(core.projectKnownDayAbilities(h.registry, { seat: 1, role: 'proxy', day: 1, entries: [visible, hidden] }).abilities).toEqual([{ role: 'view-only', epoch: 'none', remaining: 1 }]);
  h.registry.register({ id: 'loop', team: 'townsfolk', hooks: {}, dayAbilities: { project: view => view.project({ role: 'loop', entries: view.entries }) } });
  expect(core.projectKnownDayAbilities(h.registry, { seat: 1, role: 'loop', day: 1, entries: [] })).toEqual({ abilities: [] });
  expect(core.projectKnownDayAbilities(h.registry, { seat: 1, day: 1, entries: [] })).toEqual({ abilities: [] });
});

it('accepts well-formed day ability declarations and rejects malformed capabilities', () => {
  const h = fixture();
  expect(core.validateCharacterContract(h.beacon).ok).toBe(true);
  for (const dayAbilities of [{ declarations: [{ ...definition, matches: 1 }] }, { declarations: [{ ...definition, interrupts: ['execution'] }] }, { declarations: [{ ...definition, quota: { key: '', limit: -1 } }] }, { visits: [{ id: 'archive', matches: true }] }, { actual: 1 }]) {
    expect(core.validateCharacterContract({ ...h.beacon, dayAbilities }).ok).toBe(false);
  }
});

it('lets an arbitrary declared action interrupt the original engine ballot and exposes plugin nomination references and previews', async () => {
  const h = fixture();
  h.registry.register({ ...h.beacon, dayAbilities: { ...h.beacon.dayAbilities,
    preview: ctx => [`beacon at ${ctx.self.seat}`],
    nominationReference: (_ctx, event) => ({ action: 'inspect-beacon', subject: event.nominee.seat, remaining: 13 }),
  } });
  for (const [id, team] of [['lens', 'townsfolk'], ['witness', 'townsfolk'], ['schemer', 'minion']] as const) h.registry.register({ id, team, hooks: {} });
  let nominationReference: unknown;
  const gateway = core.createDecisionGateway({ onOpened: decision => {
    if (decision.kind === 'storyteller') {
      nominationReference = (decision.question as { reference?: unknown }).reference;
      queueMicrotask(() => gateway.answer(decision.id, { confirmed: true }));
    }
  } });
  const engine = core.createGameEngine({ registry: h.registry, gateway,
    random: { next: () => 0, int: min => min, pick: items => items[0]!, shuffle: items => items } });
  let ballot: Promise<unknown> | undefined;
  try {
    const roles = ['beacon', 'lens', 'witness', 'schemer', 'sentinel'];
    await engine.start({ gameId: 'beacon-game' as core.GameId, script: { roles, minPlayers: 5, maxPlayers: 5 }, seats: roles.map((role, index) => ({ seat: index + 1, role })), options: { spectatorVisibility: 'public' } });
    expect(engine.getDayPreview()).toEqual([]);
    await engine.dispatch({ type: 'enterDay', actor: { kind: 'storyteller' } });
    expect(engine.getDayPreview()).toEqual([]);
    engine.state.dayState.pendingExecution = 1;
    expect(engine.getDayPreview()).toEqual(['beacon at 1']);
    engine.state.dayState.pendingExecution = 2;
    expect(engine.getDayPreview()).toEqual([]);
    engine.state.dayState.pendingExecution = null;
    await engine.dispatch({ type: 'nominate', acceptOnly: true, actor: { kind: 'player', seat: 2 }, nominee: 1 });
    expect(nominationReference).toEqual({ action: 'inspect-beacon', subject: 1, remaining: 13 });
    const token = engine.state.dayState.acceptedNomination!.token;
    ballot = engine.dispatch({ type: 'startVote', actor: { kind: 'storyteller' }, token });
    void ballot.catch(() => {});
    await expect.poll(() => engine.canInterruptDay).toBe(true);
    expect(engine.canInterruptDeclaration(signal(3), 'vote')).toBe(true);
    expect(engine.canInterruptDeclaration({ type: 'custom', tag: 'unregistered' }, 'vote')).toBe(false);
    await engine.interruptPublicClaim({ type: 'publicClaim', actor: { kind: 'player', seat: 1 }, intentId: 'ballot-envelope', claim: signal(3) });
    for (let index = 0; index < 5; index++) {
      await expect.poll(() => gateway.pending().some(decision => decision.kind === 'vote')).toBe(true);
      const decision = gateway.pending().find(decision => decision.kind === 'vote')!;
      gateway.abandon(decision.id);
    }
    await ballot;
    expect(engine.state.players[2]!.alive).toBe(false);
    expect(engine.state.journal.entries.filter(entry => entry.event.type === 'vote.cast')).toHaveLength(1);
    expect(engine.state.journal.entries.filter(entry => entry.event.type === 'public.claim')).toHaveLength(1);
    expect(engine.state.journal.entries).toContainEqual(expect.objectContaining({ event: expect.objectContaining({ type: 'declaration.resolved', intentId: 'ballot-envelope' }) }));
  } finally { gateway.close(); }
});

it('a publicly dead actor gains no exceptional permission without registering a declaration or private visit', async () => {
  const h = fixture(true);
  const empty = makeRegistry([]);
  expect(core.resolveDayDeclaration(empty, signal()).allowDead).toBeUndefined();
  expect(core.resolveDayPrivateVisit(empty, { type: 'archive' })).toBeUndefined();
  expect(() => core.assertCommand(h.state, { type: 'privateVisit', actor: { kind: 'player', seat: 1 }, request: { type: 'archive' }, intentId: 'unknown' }, empty)).toThrow();
});
