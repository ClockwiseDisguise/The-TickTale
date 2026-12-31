import { isHumanStoryteller } from '../../../shared/roomIdentity';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameActionDto, DecisionDto, JournalPageDto, LiveDraft, RemovalReason, SnapshotDto } from '@ticktale/protocol';
import { createPreparationDraft } from '../preparation/draft';
import { clearPreparationCache, readPreparationCache, writePreparationCache } from '../preparation/cache';
import { chatViewSchema, type ChatMessagePayloadDto } from '@ticktale/protocol';
import { chatChannel, type RoomChat } from '../chat/transport';
import type { RoomEntry } from '../../../shared/types';
import { Connection, type Request } from '../../../shared/network';
import { notify } from '../../../shared/ui/useToast';
import type { Command, GameAdapter } from '../model';
import { reconcileDrafts, type DecisionDrafts } from './decisionDrafts';
import { createJournalSync } from './journalSync';
import { projectSnapshot } from './projectSnapshot';
import { tableSeats } from './tableSeats';
import { createCommandHandlers } from './commands';
import type { CommandHandler, CommandContext } from './commands/context';

const unique = <T,>(items: readonly T[]): T[] => [...new Set(items)];

export type RemoteConnection = Pick<Connection, 'request' | 'dispose'>;
export type RemoteConnectionFactory = (...args: ConstructorParameters<typeof Connection>) => RemoteConnection;
export interface RemoteAdapterOptions {
  connectionFactory?: RemoteConnectionFactory;
  now?: () => number;
  liveStorytelling?: boolean;
  readPreparation?(): LiveDraft | undefined;
  savePreparation?(draft: LiveDraft): void;
}

/** Combines viewer-projected network state with storyteller-only local preparation. */
export function createRemoteAdapter(room: RoomEntry, onRemoved: (reason: RemovalReason) => void = () => {}, options: RemoteAdapterOptions = {}): GameAdapter {
  const now = options.now ?? Date.now;
  const serverPreparation = !!(options.readPreparation || options.savePreparation);
  // The offline preview has no server save hooks. Keep its draft out of online rooms.
  const cacheOwner = options.liveStorytelling ? `live-storytelling:${room.profile.id}` : room.profile.id;
  let latest: SnapshotDto | undefined;
  let preparation: ReturnType<typeof createPreparationDraft> | undefined;
  let connectionState: 'connecting' | 'connected' | 'disconnected' = 'connecting';
  let error: string | undefined;
  let commandFailure = 0;
  let inFlight = 0;
  let disposed = false;
  let connection: RemoteConnection | undefined;
  const submitted = new Set<string>();
  const accepted = new Set<string>();
  const listeners = new Set<() => void>();
  const chatListeners = new Set<(event: ChatMessagePayloadDto) => void>();
  const channelFor = chatChannel;
  const nextTypingAt = new Map<string | null, number>();
  const chat: RoomChat = {
    noteTyping(peer) {
      if (disposed || connectionState !== 'connected' || !connection || !latest?.game
        || latest.room.status !== 'playing' || !latest.room.members.some(member => member.ai)) return;
      const at = now();
      if (at < (nextTypingAt.get(peer ?? null) ?? 0)) return;
      if (peer && !latest.room.members.some(member => member.accountId === peer && member.ai)) return;
      nextTypingAt.set(peer ?? null, at + 3000);
      void connection.request({ type: 'chat.typing', payload: peer
        ? { roomId: room.id, channel: 'direct', peerAccountId: peer } : { roomId: room.id } }).catch(() => {});
    },
    async history(peer, afterOffset) {
      requireConnected();
      return chatViewSchema.parse(await connection!.request({
        type: 'chat.history', payload: { roomId: room.id, ...channelFor(peer), afterOffset },
      }));
    },
    async send(peer, body) {
      requireConnected();
      await connection!.request({ type: 'chat.send', payload: { roomId: room.id, ...channelFor(peer), body } });
    },
    subscribe(listener) {
      chatListeners.add(listener);
      return () => { chatListeners.delete(listener); };
    },
  };
  const drafts: DecisionDrafts = { information: {}, bluffs: {}, notices: {}, noticeVersions: {} };
  const journal = createJournalSync(
    room.profile.id,
    (afterOffset, epoch) => connection!.request({
      type: 'session.journal',
      payload: { roomId: room.id, afterOffset, epoch },
    }) as Promise<JournalPageDto>,
    () => connectionState === 'connected' && !!connection,
    publish,
  );

  const host = () => !!latest && isHumanStoryteller(latest.room, room.profile.id);
  const roomHost = () => latest ? latest.room.hostId === room.profile.id : false;
  const selfSeat = () => latest?.game?.self?.seat ?? latest?.room.members.find(member => member.accountId === room.profile.id)?.seat ?? undefined;
  const uiRole = (id: string | undefined): string => {
    if (!id) return '';
    return publicRoleDescription(id)?.id ?? latest?.roles.find(role => role.id === id)?.icon ?? id;
  };
  const backendRole = (id: string): string => {
    const candidates = unique([...(latest?.roles.map(role => role.id) ?? []), ...(latest?.game?.decisions.flatMap(decision => decision.roles) ?? [])]);
    return candidates.find(role => role === id || uiRole(role) === id || role.replaceAll('-', '').toLowerCase() === id.toLowerCase()) ?? id;
  };

  function project() {
    return projectSnapshot({
      latest, room, local: preparation?.inspect(), isStoryteller: host(), selfSeat: selfSeat(), uiRole,
      drafts, submitted, accepted, journal: journal.view(), connectionState, busy: inFlight > 0, error, commandFailure, now,
      liveStorytelling: options.liveStorytelling,
    });
  }

  let snapshot = project();
  function publish() {
    if (disposed) return;
    if (!serverPreparation && preparation && latest) writePreparationCache(latest, cacheOwner, preparation.read());
    snapshot = project();
    listeners.forEach(listener => listener());
  }
  function publishPreparation() {
    if (serverPreparation && preparation) options.savePreparation?.(preparation.read());
    publish();
  }
  function requireConnected() {
    if (disposed || connectionState !== 'connected' || !latest) throw new Error('尚未连接房间，请等待恢复最新状态');
  }
  function requireStoryteller() { if (!host()) throw new Error('此操作仅说书人可用'); }
  const aiHost = () => roomHost() && latest?.room.storyteller.kind === 'ai';
  function requirePublicSetup() { if (!host() && !aiHost()) throw new Error('此操作仅房主或说书人可用'); if (latest?.game) throw new Error('对局已开始'); }
  function requireSetup() { requireStoryteller(); if (latest?.game) throw new Error('角色已经分发，配置已锁定'); }
  function current(command: { actionId?: string }): DecisionDto {
    const decisions = latest?.game?.decisions ?? [];
    const card = latest?.game?.actionCards?.find(card => card.cardId === command.actionId);
    const decisionId = card?.decisionId ?? (card && host() ? decisions.find(decision => decision.presentation?.actionId === card.actionId && decision.presentation.stepIndex === card.stepIndex)?.id : undefined) ?? command.actionId;
    const found = decisionId ? decisions.find(decision => decision.id === decisionId) : decisions[0];
    if (!found) throw new Error('该行动已过期，请查看当前行动');
    const mutableGroup = !!(found.group?.mutableUntilDeadline || found.group?.shareDrafts);
    if (!found.canAnswer || (!mutableGroup && submitted.has(found.id))) throw new Error('请等待该玩家完成选择，或稍候片刻');
    return found;
  }
  function send(request: Request, decisionId?: string): Promise<void> {
    requireConnected();
    inFlight++;
    if (decisionId) submitted.add(decisionId);
    publish();
    const beforeRequest = latest;
    return connection!.request(request).then(result => {
      if (decisionId && result && typeof result === 'object' && 'accepted' in result && result.accepted === true) accepted.add(decisionId);
      if (request.type === 'session.get' && latest === beforeRequest) receiveSnapshot(result as SnapshotDto);
    }).catch(cause => {
      if (decisionId) { submitted.delete(decisionId); accepted.delete(decisionId); }
      commandFailure++;
      throw cause;
    }).finally(() => { inFlight--; publish(); });
  }
  const gameCommand = (command: GameActionDto) => send({ type: 'game.command', payload: { roomId: room.id, command } });

  const commandContext: CommandContext = {
    latest: () => latest,
    snapshot: () => snapshot,
    preparation: () => preparation,
    host,
    roomHost,
    aiHost,
    requireConnected,
    requireStoryteller,
    requirePublicSetup,
    requireSetup,
    current,
    send,
    gameCommand,
    publish,
    publishPreparation,
    uiRole,
    backendRole,
    drafts,
    journal,
    roomId: room.id,
    profileId: room.profile.id,
    selfSeat,
    now,
  };
  const handlers = createCommandHandlers(commandContext);

  function runCommand<K extends Command['type']>(type: K, command: Extract<Command, { type: K }>): void | Promise<void> {
    const handler = handlers[type] as CommandHandler<K> | undefined;
    if (!handler) throw new Error('当前房间暂不支持此操作');
    return handler(command);
  }

  function dispatch(command: Command): void | Promise<void> {
    if (command.type === 'tick') return;
    // Pair selections only edit a local draft, including rollback after a disconnect.
    // Final writes still pass through send(), which requires a live connection.
    if (command.type === 'selectInformation') {
      if (disposed || !latest) throw new Error('房间尚未加载完成，暂不可编辑');
    } else requireConnected();
    return runCommand(command.type, command);
  }

  function receiveSnapshot(next: SnapshotDto) {
    if (disposed) return;
    if (!next.game && isHumanStoryteller(next.room, room.profile.id)) {
      if (!preparation) preparation = createPreparationDraft(next, serverPreparation ? options.readPreparation?.() : readPreparationCache(next, cacheOwner), serverPreparation || options.liveStorytelling);
      else preparation.sync(next);
    } else { preparation = undefined; if (!serverPreparation) clearPreparationCache(next, cacheOwner); }
    if (next.game?.id !== latest?.game?.id) nextTypingAt.clear();
    latest = next;
    journal.receiveSnapshot(next);
    for (const id of submitted) if (!next.game?.decisions.some(decision => decision.id === id)) submitted.delete(id);
    for (const id of accepted) if (!next.game?.decisions.some(decision => decision.id === id)) accepted.delete(id);
    reconcileDrafts(next.game?.decisions ?? [], drafts, uiRole, tableSeats(next.room).id);
    publish();
    journal.pull();
  }

  function clearGrimoire() {
    if (latest?.game) latest = { ...latest, game: { ...latest.game, grimoire: undefined, grimoireCompleted: undefined } };
  }

  function connect() {
    const factory = options.connectionFactory ?? ((...args: ConstructorParameters<typeof Connection>) => new Connection(...args));
    connection = factory(room.id, receiveSnapshot, status => {
      if (disposed) return;
      connectionState = status;
      if (status === 'connected') error = undefined;
      if (status !== 'connected') {
        journal.disconnect();
        clearGrimoire();
      }
      publish();
      if (status === 'connected') journal.pull();
    }, (message, kind) => {
      if (kind === 'operation') {
        commandFailure++;
        notify(message, 'error');
      } else error = message;
      publish();
    }, reason => {
      if (!serverPreparation && latest) clearPreparationCache(latest, cacheOwner);
      dispose();
      onRemoved(reason);
    }, event => {
      if (!disposed) chatListeners.forEach(listener => listener(event));
    });
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    journal.dispose();
    clearGrimoire();
    snapshot = { ...snapshot, grimoire: undefined, grimoireCompleted: undefined, journal: [], journalStatus: { loading: false }, nightInformation: [] };
    connection?.dispose();
    chatListeners.clear();
    listeners.clear();
  }

  return {
    chat,
    getSnapshot: () => snapshot,
    refresh: () => publish(),
    dispatch,
    subscribe(listener) {
      listeners.add(listener);
      if (!connection && !disposed) connect();
      return () => listeners.delete(listener);
    },
    clear: dispose,
    dispose,
  };
}
