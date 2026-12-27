import { abilityPresent, statusOf, type AccountId, type CharacterRegistry, type DecisionId, type GameState, type GameViewer, type JournalEntry, type GrimoireCapability, type GrimoireForm, type GrimoireSeat } from '@ticktale/core';
import { RoomError } from './errors.js';
import { projectGrimoireLog } from './grimoire-log.js';
import { grimoireRecords, type GrimoireRecord } from './grimoire-records.js';

export interface GrimoireView {
  readonly state: 'awaiting' | 'ready' | 'viewing';
  readonly actorSeat: number;
  readonly id?: string;
  readonly deadline?: number;
  readonly players?: readonly GrimoireSeat[];
  readonly timeline?: readonly JournalEntry[];
  readonly records?: readonly GrimoireRecord[];
}
export type GrimoireOperation = 'open' | 'close' | 'finish' | 'wait';
type Member = { readonly accountId: AccountId; readonly seat: number | null };
type DisplayForm = GrimoireForm & { readonly canShowBluffs?: true };

/** A display is scoped to one pending action, never a durable role permission. */
export function createGrimoireAccess(deps: {
  registry: CharacterRegistry;
  state(): GameState; now(): number; duration(): number; changed(): void;
  pending(id: DecisionId): boolean;
  waitForPublication?(id: DecisionId): Promise<void> | undefined;
  perceivedRole(seat: number): string | undefined;
  log(seat: number, event: 'authorized' | 'opened' | 'collapsed' | 'ended',
    display?: { readonly owner: AccountId; readonly players: readonly GrimoireSeat[] }): void;
}) {
  let members: readonly Member[] = [];
  let active: { decisionId: DecisionId; gameId: string; night: number; role: string; incarnation: number | undefined;
    capability: GrimoireCapability; owner: AccountId; seat: number; form: DisplayForm; parse(answer: unknown): unknown; settle(answer: unknown): void;
    spyRecords: boolean; showBluffs?: boolean; logEnd: number;
    id?: string; mode?: 'live' | 'prepared'; answer?: unknown; prepared?: readonly GrimoireSeat[]; viewing: boolean; deadline?: number } | undefined;
  // Retain only the completion identity, never rows, prepared answers or capabilities.
  let completion: { gameId: string; night: number; role: string; incarnation: number | undefined; owner: AccountId; seat: number } | undefined;
  function validateCompletion() {
    if (!completion) return;
    const state = deps.state(), player = state.players.find(row => row.seat === completion!.seat);
    if (state.gameId !== completion.gameId || state.dayNumber !== completion.night || state.phase !== 'night' || state.status === 'ended'
      || !player || !abilityPresent(state, deps.registry, player) || player.role !== completion.role || player.status.ability?.incarnation !== completion.incarnation
      || !members.some(member => member.accountId === completion!.owner && member.seat === completion!.seat)) completion = undefined;
  }
  function truthfulPlayers() {
    return deps.state().players.map(player => ({ seat: player.seat, role: player.role, alignment: player.alignment,
      ...statusOf(player), perceivedRole: deps.registry.get(player.role)?.grimoire?.perception !== undefined ? deps.perceivedRole(player.seat) ?? null : null,
      deadVoteAvailable: player.votes > 0 }));
  }
  function end() {
    const previous = active; active = undefined;
    if (!previous) return;
    completion = { gameId: previous.gameId, night: previous.night, role: previous.role, incarnation: previous.incarnation, owner: previous.owner, seat: previous.seat };
    validateCompletion();
    deps.log(previous.seat, 'ended');
    // A validated approval settles normally. Revocation before approval settles a
    // harmless confirmation using the original prepared rows (never delivered).
    if (deps.pending(previous.decisionId)) previous.settle(previous.answer ?? { confirmed: true, ...(previous.form.editable ? { players: previous.form.players } : {}) });
    deps.changed();
  }
  function validate() {
    validateCompletion();
    if (!active) return;
    const state = deps.state(); const player = state.players.find(row => row.seat === active!.seat);
    if (!active.capability.valid() || !active.capability.project(active.mode === 'prepared' ? active.prepared! : truthfulPlayers()) || !deps.pending(active.decisionId) || state.gameId !== active.gameId || state.dayNumber !== active.night || state.phase !== 'night' || state.status === 'ended'
      || !player || !abilityPresent(state, deps.registry, player) || player.role !== active.role || player.status.ability?.incarnation !== active.incarnation
      || !members.some(member => member.accountId === active!.owner && member.seat === active!.seat)) end();
  }
  function visiblePlayers(): readonly GrimoireSeat[] {
    if (!active) return [];
    return active.capability.project(active.mode === 'prepared' ? active.prepared! : truthfulPlayers()) ?? [];
  }
  return {
    truthfulPlayers,
    syncMembers(next: readonly Member[]) { members = next.map(member => ({ ...member })); validate(); },
    begin(decisionId: DecisionId, seat: number, form: DisplayForm, parse: (answer: unknown) => unknown, settle: (answer: unknown) => void,
      capability?: GrimoireCapability, spyRecords = false) {
      end(); completion = undefined;
      const state = deps.state(), player = state.players.find(row => row.seat === seat);
      const owner = members.find(member => member.seat === seat)?.accountId;
      if (!owner || !player || !abilityPresent(state, deps.registry, player) || !capability?.valid() || !capability.project(truthfulPlayers())) { settle({ confirmed: true, ...(form.editable ? { players: form.players } : {}) }); return; }
      active = { decisionId, gameId: state.gameId, night: state.dayNumber, role: player.role, incarnation: player.status.ability?.incarnation,
        capability, owner, seat, form, parse, settle, spyRecords, logEnd: state.journal.entries.length, viewing: false }; deps.changed();
    },
    approve(id: DecisionId, answer: unknown): boolean {
      validate(); if (!active || active.decisionId !== id) return false;
      if (active.answer !== undefined) throw new RoomError('forbidden', '本次展示已经确认');
      let parsed: { players?: readonly GrimoireSeat[] };
      try { parsed = active.parse(answer) as typeof parsed; }
      catch { throw new RoomError('invalid-decision-answer', '请检查本次展示内容'); }
      active.answer = parsed; active.mode = active.form.editable ? 'prepared' : 'live';
      active.showBluffs = active.spyRecords && active.form.canShowBluffs && (answer as { showBluffs?: unknown }).showBluffs === true;
      if (active.mode === 'prepared') active.prepared = structuredClone(parsed.players!);
      const accepted = active;
      const release = () => {
        validate();
        if (active !== accepted || !deps.pending(id)) return;
        active.id = globalThis.crypto.randomUUID();
        active.deadline = deps.now() + deps.duration();
        deps.log(active.seat, 'authorized');
        deps.changed();
      };
      const publication = deps.waitForPublication?.(id);
      if (publication) void publication.then(release, () => { if (active === accepted) end(); });
      else release();
      return true;
    },
    approved(id: DecisionId) { validate(); return active?.decisionId === id && active.answer !== undefined; },
    operation(operation: GrimoireOperation, id: string, viewer: GameViewer, account?: AccountId) {
      validate();
      if (!active?.id || active.id !== id) throw new RoomError('forbidden', '魔典授权已失效');
      const storyteller = viewer.kind === 'storyteller';
      const owner = viewer.kind === 'player' && viewer.seat === active.seat && account === active.owner;
      if (!owner && !(storyteller && ['finish','wait'].includes(operation))) throw new RoomError('forbidden', '无权访问魔典');
      if (operation === 'wait') {
        if (!storyteller) throw new RoomError('forbidden', '请等待说书人处理');
        active.deadline = deps.now() + deps.duration();
      } else if (operation === 'finish') { end(); return; }
      else {
        active.viewing = operation === 'open';
        const display = active.viewing ? { owner: active.owner, players: visiblePlayers() } : undefined;
        deps.log(active.seat, active.viewing ? 'opened' : 'collapsed', display);
      }
      deps.changed();
    },
    view(viewer: GameViewer, account?: AccountId): GrimoireView | undefined {
      validate(); if (!active) return;
      const storyteller = viewer.kind === 'storyteller';
      if (!storyteller && !(viewer.kind === 'player' && viewer.seat === active.seat && account === active.owner)) return;
      const players = active.id && active.viewing && !storyteller ? visiblePlayers() : undefined;
      const records = players && active.spyRecords && active.mode === 'live'
        ? grimoireRecords(deps.state(), players, deps.registry, active.showBluffs === true) : undefined;
      const timeline = players && records ? projectGrimoireLog(deps.state().journal.entries.slice(0, active.logEnd), players) : undefined;
      return { state: !active.id ? 'awaiting' : active.viewing ? 'viewing' : 'ready', actorSeat: active.seat,
        ...(active.id ? { id: active.id, deadline: active.deadline } : {}), ...(players ? { players } : {}), ...(records ? { records, timeline } : {}) };
    },
    completed(viewer: GameViewer, account?: AccountId) {
      validate();
      return !!completion && viewer.kind === 'player' && viewer.seat === completion.seat && account === completion.owner;
    },
    validate, end,
    discard() { active = undefined; completion = undefined; },
  };
}
