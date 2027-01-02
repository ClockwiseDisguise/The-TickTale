import {
  copyJournalEntry, disclosedJournal, MAX_JOURNAL_ENTRY_BYTES, projectJournalEntry, recordGameEvent, resolveJournalViewer,
  type AccountId, type DayAbilityKnowledgeInput, type GameState, type GameViewer, type GrimoireSeat,
  type JournalEntry, type NightProgress, type PendingDecision, type PlayerKnownIdentity,
  type StartGameRequest, type StorytellerContextSnapshot,
} from '@ticktale/core';
import { createActionCardState } from '../action-card-state.js';
import { chatEntryId, type ChatEntry, type ChatParticipant } from '../chat-log.js';
import { RoomError } from '../errors.js';
import { createRoleInteractionState, type AcceptedRoleActionStatus } from '../role-interaction-state.js';
import type {
  ChatSpeaker, GameJournalPageOptions, GameSessionDeps, PublishedChat, RoomJournalObservation, SeatHistoryEvent, SessionRuntime,
} from './types.js';

type PublishedVote = Extract<SeatHistoryEvent, { kind: 'vote' }>;
type PublishedRoleAction = Extract<SeatHistoryEvent, { kind: 'role-action' }>;
export type SessionJournal = ReturnType<typeof createSessionJournal>;

/** 工作日志、已提交基线与按座位实际送达的历史各有自己的游标。所有渠道共用一条发布顺序。 */
export function createSessionJournal(runtime: SessionRuntime, deps: GameSessionDeps) {
  const { changed } = runtime;
  let baseline: GameState | null = null;
  let members = [...(deps.members ?? [])];
  let evilChatMembers: ChatParticipant[] | undefined;
  // Frozen from public setup: availability cannot reveal who is in play or healthy.
  let fixedEvilChatAllowed = false;
  const publicStatements: NonNullable<StorytellerContextSnapshot['publicStatements']>[number][] = [];
  let scriptRoles: StorytellerContextSnapshot['scriptRoles'] = [];
  const seatNames = members.flatMap(({ seat, displayName }) => seat !== null && displayName !== undefined ? [{ seat, name: displayName }] : []);
  let publishOrder = 0;
  const journalPublications = new Map<number, number>();
  const publicChats: PublishedChat[] = [];
  const directChats = new Map<AccountId, PublishedChat[]>();
  const votePublications = new Map<number, PublishedVote[]>();
  const roleActionPublications = new Map<number, PublishedRoleAction[]>();
  const grimoireDisplays = new Map<number, { readonly owner: AccountId; readonly players: readonly GrimoireSeat[] }>();
  const knowledge = new Map<number, PlayerKnownIdentity>(deps.knowledge ?? []);
  const knownIdentityOrigins = new Map<number, NonNullable<DayAbilityKnowledgeInput['identityOrigin']>>();
  const knownIdentityChanges = new Map<number, number>();
  const actionState = createRoleInteractionState(seat => knowledge.get(seat)?.role);
  let inDeclarationDialog = false;
  const cardState = createActionCardState(seat => knowledge.get(seat)?.role,
    seat => runtime.engine.state.players.find(player => player.seat === seat)?.role, () => inDeclarationDialog);
  // Deferred dealing continues inside enterNight, before the scheduler publishes any slots.
  let firstNightScheduled = false;
  let cardJournalHead = 0;
  function captureCards() {
    const entries = runtime.engine.state.journal.entries;
    for (; cardJournalHead < entries.length; cardJournalHead++) cardState.observe(entries[cardJournalHead]!);
  }
  function rememberIdentity(seat: number, identity: PlayerKnownIdentity, entry?: JournalEntry) {
    const previous = knowledge.get(seat);
    if (previous?.role !== identity.role) {
      actionState.identityChanged(seat);
      if (previous && runtime.engine.initialized) {
        const change = (knownIdentityChanges.get(seat) ?? 0) + 1;
        knownIdentityChanges.set(seat, change);
        knownIdentityOrigins.set(seat, {id: `known-identity:${seat}:${change}`,
          seq: entry ? Math.max(0, seatStream(seat).indexOf(entry.seq)) : seatStream(seat).length,
          day: entry?.day ?? runtime.engine.state.dayNumber, phase: entry?.phase ?? runtime.engine.state.phase});
      }
    }
    knowledge.set(seat, { ...identity });
  }
  const provisionalDeliveries = new Map<number, JournalEntry>();
  /**
   * 送达顺序索引：数组里只存 seq，只追加，位置即客户端 offset。
   * fullStream 给说书人/全真相旁观者并包含已接受选择与实际送达信息；publicStream 只含
   * 已提交的公开条目；seatStreams 是公开 + 本座位私密 + 本座位已接受选择与实际送达信息。
   */
  const fullStream: number[] = [];
  const publicStream: number[] = [];
  let revealedStream: readonly number[] = [];
  const seatGenerations = new Map<number, number>();
  const seatStreams = new Map<number, number[]>();
  /** 已提前送达、尚未进入提交基线的条目；提交时跳过，避免重复进流。 */
  const provisionalSeqs = new Set<number>();
  const announcedSeqs = new Set<number>();
  /** 桌面可见生死：初始一律存活，只在提交边界由公开公告改写，不读取工作状态。 */
  const publicAlive = new Map<number, boolean>();
  let committedCount = 0;
  let scannedCount = 0;

  /** 基线克隆只复制日志数组、共享不可变条目，避免每次行动深拷贝整本日志。 */
  function cloneBaseline(state: GameState): GameState {
    const { journal, ...rest } = state;
    return { ...structuredClone(rest), journal: { revealed: journal.revealed, entries: [...journal.entries] } };
  }

  function seatStream(seat: number): number[] {
    const existing = seatStreams.get(seat);
    if (existing) return existing;
    const created = [...publicStream];
    seatStreams.set(seat, created);
    return created;
  }

  let archiveRawHead = 0;
  const observations: RoomJournalObservation[] = [];
  function observeWorking(state: GameState) {
    if (!deps.archive || state.journal.entries.length === archiveRawHead) return;
    deps.archive.players(deps.gameId, state.players);
    for (const entry of state.journal.entries.slice(archiveRawHead)) observations.push({ entry });
    archiveRawHead = state.journal.entries.length;
  }

  function observeDelivery(entry: JournalEntry) {
    if (!deps.archive) return;
    const deliveries: { accountId: AccountId; entry: JournalEntry }[] = [];
    for (const member of members) {
      if (member.ai) continue;
      if (member.accountId === deps.storytellerAccountId) {
        deliveries.push({ accountId: member.accountId, entry });
      } else if (member.seat !== null) {
        const stream = seatStreams.get(member.seat);
        if (stream?.at(-1) === entry.seq) {
          deliveries.push({ accountId: member.accountId, entry: ordinaryEntries(stream).at(-1)! });
        }
      }
    }
    const publicEntry = publicStream.at(-1) === entry.seq ? ordinaryEntries(publicStream).at(-1)! : undefined;
    observations.push({ entry, publicEntry, deliveries });
  }

  function publishObservations() {
    if (observations.length) deps.archive!.journal(deps.gameId, observations.splice(0));
  }

  function appendCommitted(entry: JournalEntry) {
    journalPublications.set(entry.seq, ++publishOrder);
    fullStream.push(entry.seq);
    if (entry.audience.kind === 'public') {
      publicStream.push(entry.seq);
      for (const stream of seatStreams.values()) stream.push(entry.seq);
    } else if (entry.audience.kind === 'seat') {
      seatStream(entry.audience.seat).push(entry.seq);
    }
    observeDelivery(entry);
  }

  /** 提交边界：新的基线快照 + 增量维护送达索引与公开生死。 */
  function commitBaseline(state: GameState): GameState {
    baseline = cloneBaseline(state);
    if (fixedEvilChatAllowed && evilChatMembers === undefined && state.phase === 'day' && state.dayNumber >= 1) {
      const evilSeats = new Set(state.players.filter(player => player.alignment === 'evil' && deps.registry.get(player.role)?.team !== 'traveler').map(player => player.seat));
      evilChatMembers = members.flatMap(member => member.seat !== null && evilSeats.has(member.seat)
        ? [{ accountId: member.accountId, displayName: member.displayName ?? String(member.seat) }] : []);
    }
    observeWorking(state);
    for (const player of baseline.players) {
      if (!seatStreams.has(player.seat)) seatStreams.set(player.seat, [...publicStream]);
      if (!publicAlive.has(player.seat)) publicAlive.set(player.seat, true);
    }
    const entries = baseline.journal.entries;
    for (let index = committedCount; index < entries.length; index += 1) {
      const entry = entries[index]!;
      if (!provisionalSeqs.delete(entry.seq)) {
        appendCommitted(entry);
        rememberReceipt(entry);
      }
      if (entry.audience.kind === 'public' && entry.event.type === 'life.announced') {
        publicAlive.set(entry.event.seat, entry.event.alive);
      }
    }
    if (baseline.journal.revealed) revealedStream = disclosedJournal(entries).map(entry => entry.seq);
    provisionalSeqs.clear(); announcedSeqs.clear();
    committedCount = entries.length;
    scannedCount = committedCount;
    publishObservations();
    deps.archive?.players(deps.gameId, state.players);
    provisionalDeliveries.clear();
    return baseline;
  }

  function captureDeliveries() {
    if (runtime.disposed) return;
    if (runtime.engine?.initialized) captureCards();
    if (!baseline) {
      if (!deps.archive || !runtime.started) return;
      // The engine can already be waiting on a setup decision before the first dealt baseline exists.
      let working: GameState;
      try { working = runtime.engine.state; } catch { return; }
      observeWorking(working);
      publishObservations();
      return;
    }
    // Accepted choices and actual information are known immediately, even while
    // later work is suspended or eventually fails. Truth and public work wait
    // for commit; provisional deliveries are skipped when that commit arrives.
    const entries = runtime.engine.state.journal.entries;
    observeWorking(runtime.engine.state);
    for (let index = Math.max(committedCount, scannedCount); index < entries.length; index += 1) {
      const entry = entries[index]!;
      const announced = announcedSeqs.delete(entry.seq);
      const received = entry.audience.kind === 'seat' && ['information.received', 'choice.made', 'choice.passed', 'group-choice.resolved', 'grimoire.display'].includes(entry.event.type);
      if (!announced && !received) continue;
      if (provisionalDeliveries.has(entry.seq)) continue;
      provisionalDeliveries.set(entry.seq, copyJournalEntry(entry));
      provisionalSeqs.add(entry.seq);
      if (entry.event.type === 'life.announced') publicAlive.set(entry.event.seat, entry.event.alive);
      appendCommitted(entry);
      rememberReceipt(entry);
    }
    publishObservations();
    if (entries.length > scannedCount) scannedCount = entries.length;
  }

  function streamOf(viewer: GameViewer): readonly number[] {
    if (!baseline) return [];
    const journalViewer = resolveJournalViewer(viewer, baseline.setup);
    if (journalViewer.kind === 'storyteller') return fullStream;
    if (baseline.journal.revealed && !(journalViewer.kind === 'spectator' && journalViewer.fullTruth)) return revealedStream;
    if (journalViewer.kind === 'spectator') return journalViewer.fullTruth ? fullStream : publicStream;
    return seatStreams.get(journalViewer.seat) ?? [];
  }

  /** 送达流里的 seq → 条目；未提交的选择与信息从已送达副本里取。 */
  function entryAt(seq: number): JournalEntry | undefined {
    if (!baseline) return undefined;
    const committed = baseline.journal.entries[seq - 1];
    if (committed && committed.seq === seq) return committed;
    return provisionalDeliveries.get(seq);
  }

  function rememberReceipt(entry: JournalEntry) {
    cardState.delivered(entry, entry.audience.kind === 'seat'
      ? `j${seatStream(entry.audience.seat).indexOf(entry.seq) + 1}` : undefined);
    const status = actionState.delivered(entry);
    if (status) publishRoleAction(status);
    if (entry.event.type === 'information.received' && entry.event.channel === 'setup' && entry.event.actualMessage.type === 'identity') {
      const { role, alignment } = entry.event.actualMessage;
      rememberIdentity(entry.event.recipientSeat, { role, alignment }, entry);
    }
    if (entry.event.type === 'information.received' && entry.event.actualMessage.type === 'alignment') {
      const previous = knowledge.get(entry.event.recipientSeat);
      if (previous) rememberIdentity(entry.event.recipientSeat, { ...previous, alignment: entry.event.actualMessage.alignment }, entry);
    }
  }

  function publishRoleAction({ actorSeat, ...status }: AcceptedRoleActionStatus): void {
    let records = roleActionPublications.get(actorSeat);
    if (!records) { records = []; roleActionPublications.set(actorSeat, records); }
    records.push({ kind: 'role-action', publishOrder: ++publishOrder, ...status });
  }

  function scopeOf(viewer: GameViewer): string {
    if (baseline?.journal.revealed) return 'revealed';
    const resolved = resolveJournalViewer(viewer, baseline?.setup ?? { spectatorVisibility: 'public' });
    if (resolved.kind === 'storyteller' || resolved.kind === 'spectator' && resolved.fullTruth) return 'truth';
    if (resolved.kind !== 'player') return 'public';
    const version = seatGenerations.get(resolved.seat);
    return 'seat' + resolved.seat + (version ? '-' + version : '');
  }
  function epochOf(viewer: GameViewer): string { return `${deps.gameId}:${scopeOf(viewer)}`; }
  const projections = new WeakMap<readonly number[], { entries: JournalEntry[]; actions: Map<string, string> }>();
  function ordinaryEntries(stream: readonly number[]): readonly JournalEntry[] {
    let cache = projections.get(stream);
    if (!cache) { cache = { entries: [], actions: new Map() }; projections.set(stream, cache); }
    for (let index = cache.entries.length; index < stream.length; index++) {
      const raw = entryAt(stream[index]!);
      if (!raw) throw new Error(`journal stream references missing seq ${stream[index]}`);
      if (raw.actionId && !cache.actions.has(raw.actionId)) cache.actions.set(raw.actionId, `a${cache.actions.size + 1}`);
      cache.entries.push(projectJournalEntry(raw, { seq: index + 1, ...(raw.actionId ? { actionId: cache.actions.get(raw.actionId)! } : {}) }));
    }
    return cache.entries;
  }

  function projectedState(): GameState | null {
    captureDeliveries();
    if (!baseline) return null;
    const concealed = baseline.dayNumber === runtime.engine.state.dayNumber && runtime.engine.state.dayState.tallyConcealed;
    if (!provisionalDeliveries.size && (!concealed || baseline.dayState.tallyConcealed)) return baseline;
    return { ...baseline, dayState: concealed ? {...baseline.dayState, tallyConcealed: true} : baseline.dayState,
      journal: {...baseline.journal, entries: [...baseline.journal.entries, ...provisionalDeliveries.values()]} };
  }

  return {
    get baseline() { return baseline; },
    get scriptRoles() { return scriptRoles; },
    get publicStatements() { return publicStatements.map(statement => ({ ...statement })); },
    get releasedJournalSeqs() { return [...fullStream]; },
    get publicAlive(): ReadonlyMap<number, boolean> { return publicAlive; },
    get knowledge(): ReadonlyMap<number, PlayerKnownIdentity> { return knowledge; },
    get knownIdentityOrigins(): ReadonlyMap<number, NonNullable<DayAbilityKnowledgeInput['identityOrigin']>> { return knownIdentityOrigins; },
    cardState,
    openDeclarationDialog() {
      // Flush both boundaries even if no snapshot is read between rulings.
      captureCards();
      inDeclarationDialog = true;
      return () => {
        captureCards();
        inDeclarationDialog = false;
      };
    },
    actions: actionState.project,
    capture: captureDeliveries,
    commit: commitBaseline,
    // 只公布入座和新玩家的私密信息，不能把其他角色尚未公开的夜间变化一并提交。
    publishArrival(seat: number) {
      const state = runtime.engine.state;
      const index = state.players.findIndex(player => player.seat === seat);
      const entrant = state.players[index];
      const since = state.seatEntrySeq?.[seat];
      if (!baseline || !entrant || !since) throw new Error('missing night arrival');
      const players = [...baseline.players];
      players.splice(index, 0, structuredClone(entrant));
      baseline = { ...baseline, players, tableOrder: true, seatEntrySeq: { ...baseline.seatEntrySeq, [seat]: since } };
      publicAlive.set(seat, true);
      seatStream(seat);
      for (const entry of state.journal.entries.slice(since - 1)) {
        if (entry.audience.kind === 'public') announcedSeqs.add(entry.seq);
      }
      captureDeliveries();
    },
    projectedState,
    snapshot(viewer: GameViewer, actorId?: AccountId) {
      // 状态和送达游标在同一读取边界采集，后续投影中产生的魔典回执留到下一次。
      const visibleState = projectedState();
      return {
        visibleState, journalHead: streamOf(viewer).length, journalEpoch: epochOf(viewer),
        ...(evilChatMembers && (viewer.kind === 'storyteller' || evilChatMembers.some(member => member.accountId === actorId))
          ? { evilChat: { members: evilChatMembers.map(member => ({ ...member })) } } : {}),
      };
    },
    deliveredEntries(seat: number) { return ordinaryEntries(seatStream(seat)); },
    prepare(request: StartGameRequest) {
      scriptRoles = request.script.roles.map(id => {
        const metadata = deps.roleMetadata?.(id);
        return { id, ...metadata, team: metadata?.team ?? deps.registry.get(id)?.team };
      });
      fixedEvilChatAllowed = request.seats.filter(seat => deps.registry.get(seat.role)?.team !== 'traveler').length >= 7
        && !request.script.roles.some(id => deps.registry.get(id)?.recognition?.concealsTeam === true);
    },
    releaseSeat(seat: number) {
      knowledge.delete(seat);
      knownIdentityOrigins.delete(seat);
      knownIdentityChanges.delete(seat);
      captureCards();
      actionState.releaseSeat(seat);
      cardState.releaseSeat(seat);
      seatStreams.delete(seat);
      seatGenerations.set(seat, (seatGenerations.get(seat) ?? 0) + 1);
      publicAlive.delete(seat);
      votePublications.delete(seat);
      roleActionPublications.delete(seat);
    },
    syncMembers(next: NonNullable<GameSessionDeps['members']>) {
      members = next.map(member => ({ ...member }));
      for (const member of members) {
        if (member.seat === null || !member.displayName) continue;
        const previous = seatNames.find(row => row.seat === member.seat);
        if (previous) previous.name = member.displayName;
        else seatNames.push({ seat: member.seat, name: member.displayName });
      }
    },
    onPublicAnnouncement(entry: JournalEntry) {
      announcedSeqs.add(entry.seq);
      changed();
    },
    onDealt(identities: ReadonlyMap<number, PlayerKnownIdentity>) {
      for (const [seat, identity] of identities) rememberIdentity(seat, identity);
      commitBaseline(runtime.engine.state);
      changed();
    },
    onNightProgress(progress: NightProgress) {
      // Deferred assignments publish new identities just before the first slot.
      // Record their revisions before the ledger binds slots to the old identities.
      if (!firstNightScheduled) {
        captureDeliveries();
        firstNightScheduled = true;
      }
      actionState.progress(progress);
      changed();
    },
    opened(decision: PendingDecision) {
      const { engine, operation } = runtime;
      if (operation !== 'start' && engine.state.phase === 'night') actionState.opened(decision, engine.state.dayNumber + 1);
      cardState.opened(decision, {
        phase: engine.state.phase, day: engine.state.dayNumber,
        dealing: operation === 'start',
        preparation: operation === 'enterNight' && !firstNightScheduled && engine.state.dayNumber === 0,
      });
    },
    answered(decision: PendingDecision, answer: unknown) {
      if (runtime.engine.state.phase === 'night') actionState.answered(decision, answer);
      cardState.answered(decision, answer);
    },
    completeNight(night: number) {
      for (const status of actionState.complete(night)) publishRoleAction(status);
      cardState.complete(`N${night}`, runtime.now());
    },
    logGrimoire(seat: number, state: 'authorized' | 'opened' | 'collapsed' | 'ended',
      display?: { readonly owner: AccountId; readonly players: readonly GrimoireSeat[] }) {
      const entry = recordGameEvent(runtime.engine.state, { audience: { kind: 'seat', seat }, event: { type: 'grimoire.display', recipientSeat: seat, state } });
      if (display) grimoireDisplays.set(entry.seq, structuredClone(display));
    },
    recordVote(seat: number, hand: Omit<PublishedVote, 'id' | 'kind' | 'publishOrder' | 'day'>) {
      const records = votePublications.get(seat) ?? [];
      records.push({ kind: 'vote', id: `vote:${records.length + 1}`, publishOrder: ++publishOrder, day: runtime.engine.state.dayNumber, ...hand });
      votePublications.set(seat, records);
    },
    journalHead(viewer: GameViewer) {
      captureDeliveries();
      return streamOf(viewer).length;
    },
    get chatPosition() {
      return { publicJournalHead: publicStream.length, day: baseline?.dayNumber ?? 0, phase: baseline?.phase ?? 'night' };
    },
    journalPage(viewer: GameViewer, options: GameJournalPageOptions) {
      if (!Number.isSafeInteger(options.afterOffset) || options.afterOffset < 0 ||
        !Number.isSafeInteger(options.limit) || options.limit <= 0 || typeof options.epoch !== 'string' ||
        options.epoch.length === 0 || options.epoch.length > 200) {
        throw new RoomError('invalid-request', 'invalid journal page request');
      }
      captureDeliveries();
      const epoch = epochOf(viewer);
      // Stale epochs restart at zero; foreign offsets never index a new stream.
      const offset = options.epoch === epoch ? options.afterOffset : 0;
      const stream = streamOf(viewer);
      const entries: JournalEntry[] = [];
      const head = stream.length;
      // Reserve the longer boolean spelling so a final page also fits.
      let bytes = new TextEncoder().encode(JSON.stringify({ entries: [], head, epoch, hasMore: false })).byteLength;
      const scope = scopeOf(viewer);
      const projected = scope === 'truth' || scope === 'revealed' ? undefined : ordinaryEntries(stream);
      for (let index = offset; index < Math.min(head, offset + options.limit, offset + 500); index++) {
        const raw = entryAt(stream[index]!);
        if (!raw) throw new Error(`journal stream references missing seq ${stream[index]}`);
        const entry = projected ? projected[index]! : copyJournalEntry(raw);
        const size = new TextEncoder().encode(JSON.stringify(entry)).byteLength + (entries.length ? 1 : 0);
        if (bytes + size > MAX_JOURNAL_ENTRY_BYTES * 4) break;
        bytes += size;
        entries.push(entry);
      }
      return { entries, head, epoch, hasMore: offset + entries.length < head };
    },
    seatNames,
    seatHistoryHead(seat: number, actorId: AccountId) {
      captureDeliveries();
      return (seatStreams.get(seat)?.length ?? 0) + publicChats.length + (directChats.get(actorId)?.length ?? 0)
        + (votePublications.get(seat)?.length ?? 0) + (roleActionPublications.get(seat)?.length ?? 0);
    },
    seatHistory(seat: number, actorId: AccountId) {
      captureDeliveries();
      const stream = seatStreams.get(seat) ?? [];
      const events: SeatHistoryEvent[] = ordinaryEntries(stream).map((entry, index) => {
        const seq = stream[index]!;
        const display = grimoireDisplays.get(seq);
        return { kind: 'journal', entry: copyJournalEntry(entry), publishOrder: journalPublications.get(seq)!,
          ...(display?.owner === actorId ? { grimoire: structuredClone(display.players) } : {}) };
      });
      for (const publication of [...publicChats, ...(directChats.get(actorId) ?? [])]) events.push(structuredClone(publication));
      for (const record of votePublications.get(seat) ?? []) events.push({ ...record });
      for (const record of roleActionPublications.get(seat) ?? []) events.push({ ...record });
      // The room clock sorts publications internally. Only the seat's contiguous delivery order leaves this boundary.
      return events.sort((a, b) => a.publishOrder - b.publishOrder).map((event, index) => ({...event, publishOrder: index + 1}));
    },
    rememberIdentity(seat: number, identity: PlayerKnownIdentity) { rememberIdentity(seat, identity); },
    knownIdentity: (seat: number) => knowledge.get(seat),
    get evilChatMembers() { return evilChatMembers?.map(member => ({ ...member })); },
    recordChat(entry: ChatEntry, recipients?: readonly AccountId[]) {
      captureDeliveries();
      const speaker = (participant: ChatParticipant): ChatSpeaker => {
        const nonplayer = { id: participant.accountId, name: participant.displayName };
        if (participant.accountId === deps.storytellerAccountId) return { kind: 'storyteller', ...nonplayer };
        const seat = members.find(member => member.accountId === participant.accountId)?.seat;
        if (seat !== undefined && seat !== null) return seat;
        return { kind: 'spectator', ...nonplayer };
      };
      const day = baseline?.dayNumber ?? 0, phase = baseline?.phase ?? 'night';
      const publication: PublishedChat = { kind: 'chat', id: chatEntryId(deps.gameId, entry), publishOrder: ++publishOrder,
        ...(entry.group ? { channel: entry.group } : {}),
        day, phase, from: speaker(entry.sender), ...(entry.recipient ? { to: speaker(entry.recipient) } : {}), entry: structuredClone(entry) };
      if (entry.recipient || entry.group) {
        for (const accountId of entry.group ? recipients ?? [] : [entry.sender.accountId, entry.recipient!.accountId]) {
          const publications = directChats.get(accountId) ?? [];
          publications.push(publication);
          directChats.set(accountId, publications);
        }
      } else {
        publicChats.push(publication);
        const seat = members.find(member => member.accountId === entry.sender.accountId)?.seat ?? null;
        if (seat !== null && typeof publication.from === 'number' && runtime.speech.recordPublic(seat, entry)) changed();
        publicStatements.push({ seq: entry.seq, journalSeq: runtime.engine.state.journal.entries.at(-1)?.seq ?? 0,
          day: runtime.engine.state.dayNumber, phase: runtime.engine.state.phase, seat,
          speaker: seat !== null ? 'player' : entry.sender.accountId === deps.storytellerAccountId ? 'storyteller' : 'spectator',
          body: entry.body });
      }
      return structuredClone(publication);
    },
    close() {
      publicStatements.length = 0;
      publicChats.length = 0;
      directChats.clear();
      grimoireDisplays.clear();
      votePublications.clear();
      roleActionPublications.clear();
    },
  };
}
