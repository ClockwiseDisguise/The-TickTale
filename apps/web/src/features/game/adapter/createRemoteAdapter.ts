import { isHumanStoryteller } from '../../../shared/roomIdentity';
import { allowsPlayerCount } from '@ticktale/core';
import { publicRoleDescription } from '@ticktale/content/roles';
import type { GameActionDto, DecisionDto, JournalPageDto, LiveDraft, RemovalReason, SnapshotDto } from '@ticktale/protocol';
import { createPreparationDraft } from '../preparation/draft';
import { workshopPlayerLimit } from '../../scripts/roles';
import { clearPreparationCache, readPreparationCache, writePreparationCache } from '../preparation/cache';
import { TIME_FIELDS, aiSpeechConfigSchema, chatViewSchema, type ChatMessagePayloadDto } from '@ticktale/protocol';
import { chatChannel, type RoomChat } from '../chat/transport';
import type { RoomEntry } from '../../../shared/types';
import { Connection, type Request } from '../../../shared/network';
import { notify } from '../../../shared/ui/useToast';
import { validateRoomKey, validateRoomTitle } from '../../lobby/validation';
import type { Command, GameAdapter } from '../model';
import { emptyInformation, informationChoice, reconcileDrafts, type DecisionDrafts } from './decisionDrafts';
import { createJournalSync } from './journalSync';
import { projectSnapshot } from './projectSnapshot';
import { dayCommand, numberSeat } from '../day/dayCommand';

type DecisionAnswer = Extract<Request, { type: 'decision.answer' }>['payload']['answer'];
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
  const serverPreparation = options.liveStorytelling && (options.readPreparation || options.savePreparation);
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

  function dispatch(command: Command): void | Promise<void> {
    if (command.type === 'tick') return;
    // Pair selections only edit a local draft, including rollback after a disconnect.
    // Final writes still pass through send(), which requires a live connection.
    if (command.type === 'selectInformation') {
      if (disposed || !latest) throw new Error('房间尚未加载完成，暂不可编辑');
    } else requireConnected();
    switch (command.type) {
      case 'loadHistory': {
        const key = command.key;
        if (key && key !== 'all' && !/^[ND][1-9]\d*$/.test(key)) throw new Error('历史阶段无效');
        journal.loadEarlier(key as `N${number}` | `D${number}` | 'all' | undefined);
        return;
      }
      case 'transferHost': {
        if (!roomHost() || !command.id) throw new Error('仅房主可以转让房主身份');
        return send({ type: 'room.transferHost', payload: { roomId: room.id, targetId: command.id } });
      }
      case 'renameRoom': {
        if (!roomHost()) throw new Error('仅房主可以修改房间名称');
        const title = command.text?.trim() ?? '';
        const invalid = validateRoomTitle(title);
        if (invalid) throw new Error(invalid);
        return send({ type: 'room.rename', payload: { roomId: room.id, title } });
      }
      case 'setRoomKey': {
        if (!roomHost()) throw new Error('仅房主可以修改房间密钥');
        if (latest?.room.status !== 'lobby' || latest.game) throw new Error('仅可在准备阶段修改房间密钥');
        if (command.removeKey) return send({ type: 'room.setKey', payload: { roomId: room.id, roomKey: null } });
        const roomKey = command.text ?? '';
        const invalid = validateRoomKey(roomKey);
        if (invalid) throw new Error(invalid);
        // 密钥原文不修剪，与房间域的 normalizeRoomKey 口径一致。
        return send({ type: 'room.setKey', payload: { roomId: room.id, roomKey } });
      }
      case 'chooseStoryteller': {
        if (!roomHost() || (command.key !== 'human' && command.key !== 'ai')) throw new Error('仅房主可以选择说书人');
        return send({ type: 'room.chooseStoryteller', payload: { roomId: room.id, kind: command.key } });
      }
      case 'transferStoryteller': {
        if (!roomHost() && !host()) throw new Error('仅房主或说书人可以转让说书人');
        if (latest?.game) throw new Error('对局开始后不能更换说书人');
        if (!command.id) throw new Error('请选择要接任说书人的成员');
        return send({ type: 'room.transferStoryteller', payload: { roomId: room.id, targetId: command.id } });
      }
      case 'retryStoryteller': return send({ type: 'storyteller.retry', payload: { roomId: room.id } });
      case 'deliveryDelay': {
        requirePublicSetup();
        const { minSeconds, maxSeconds } = command;
        if (minSeconds === undefined || maxSeconds === undefined || minSeconds < 0 || minSeconds > maxSeconds
          || ![minSeconds, maxSeconds].every(value => Number.isSafeInteger(value) && Number.isSafeInteger(value * 1000))) throw new Error('请输入合法的随机延迟范围');
        return send({ type: 'room.setDeliveryDelay', payload: { roomId: room.id, minSeconds, maxSeconds } });
      }
      case 'aiSpeech': {
        if (!roomHost()) throw new Error('仅房主可以设置 AI 发言节奏');
        if (latest?.room.status !== 'lobby' || latest.game) throw new Error('仅可在开局准备时设置 AI 发言节奏');
        const config = aiSpeechConfigSchema.safeParse(command.aiSpeech);
        if (!config.success) throw new Error('请输入合法的 AI 发言节奏设置');
        return send({ type: 'room.setAiSpeech', payload: { roomId: room.id, ...config.data } });
      }
      case 'grimoireOpen': case 'grimoireClose': case 'grimoireFinish': case 'grimoireWait': {
        if (!command.id || command.id !== latest?.game?.grimoire?.id) throw new Error('魔典授权已失效');
        const type = ({ grimoireOpen: 'grimoire.open', grimoireClose: 'grimoire.close', grimoireFinish: 'grimoire.finish', grimoireWait: 'grimoire.wait' } as const)[command.type];
        return send({ type, payload: { roomId: room.id, grantId: command.id } });
      }
      case 'time': {
        if (!host() && !aiHost()) throw new Error('此操作仅房主或说书人可用'); const field = TIME_FIELDS.find(field => field.key === command.key);
        if (!field || command.value === undefined || !Number.isInteger(command.value) || command.value < field.min || command.value > field.max) throw new Error('时间超出允许范围');
        if (!latest!.game && aiHost()) return send({ type: 'room.setTime', payload: { roomId: room.id, key: field.key, value: command.value } });
        if (!latest!.game) { requireSetup(); preparation!.time(field.key, command.value); publishPreparation(); return; }
        return send({ type: 'room.setTime', payload: { roomId: room.id, key: field.key, value: command.value } });
      }
      case 'script': {
        requirePublicSetup(); const selected = command.script;
        if (!selected) throw new Error('请选择可用剧本');
        // 剧本库存的是后端 RoleId；未启用或未注册的角色一律拒绝，避免把开不了局的剧本写进房间。
        const enabled = new Set(latest!.roles.filter(role => role.enabled).map(role => role.id));
        const roles = unique(selected.roles);
        if (!roles.length) throw new Error('剧本未包含任何角色');
        if (!roles.every(role => enabled.has(role))) throw new Error('该剧本含当前不可用角色');
        const maxPlayers = workshopPlayerLimit(selected);
        if (maxPlayers === null) throw new Error('当前剧本无法组成可开局的角色配置');
        const script = { id: selected.id, name: selected.name, roles, minPlayers: selected.minPlayers, maxPlayers };
        if (latest!.room.members.some(member => !member.ai && member.seat !== null && member.seat > maxPlayers)) {
          throw new Error(`本剧本最多支持 ${maxPlayers} 人，请先调整超出范围的真人座位。`);
        }
        if (aiHost()) return send({ type: 'room.setScript', payload: { roomId: room.id, script } });
        const local = preparation!;
        const apply = () => {
          if (preparation !== local) return;
          local.script(script);
          publishPreparation();
        };
        if (latest!.room.seatCount > maxPlayers) {
          return send({ type: 'room.setSeatCount', payload: { roomId: room.id, seatCount: maxPlayers } }).then(apply);
        }
        apply(); return;
      }
      case 'preset': requireSetup(); preparation!.preset(numberSeat(command.id), command.text ? backendRole(command.text) : undefined); publishPreparation(); return;
      case 'roleChoice': requireSetup(); if (command.key && command.text) preparation!.choice(numberSeat(command.id), command.key, backendRole(command.text)); publishPreparation(); return;
      case 'outsiderAdjustment': requireSetup(); if (command.value !== undefined) preparation!.outsiderAdjustment(numberSeat(command.id), command.value); publishPreparation(); return;
      case 'randomize': requireSetup(); preparation!.randomize(); publishPreparation(); return;
      case 'addAiAtSeat':
        requirePublicSetup();
        return send({ type: 'room.addAiAtSeat', payload: { roomId: room.id, seat: numberSeat(command.id) } });
      case 'fillAiSeats': case 'clearAiSeats':
        requirePublicSetup();
        return send({ type: command.type === 'fillAiSeats' ? 'room.fillAiSeats' : 'room.clearAiSeats', payload: { roomId: room.id } });
      case 'setAiPersona': {
        requirePublicSetup();
        if (!command.id || !command.text) throw new Error('请选择人设');
        return send({ type: 'room.setAiPersona', payload: { roomId: room.id, memberId: command.id, personaId: command.text } });
      }
      case 'addSeat': requireSetup(); return send({ type: 'room.addSeat', payload: { roomId: room.id } });
      case 'setSeatCount': {
        requirePublicSetup();
        const seatCount = command.value;
        if (seatCount === undefined || !Number.isInteger(seatCount)) throw new Error('请填写有效的座位人数');
        return send({ type: 'room.setSeatCount', payload: { roomId: room.id, seatCount } });
      }
      case 'removeSeat': requireSetup(); return send({ type: 'room.removeSeat', payload: { roomId: room.id, seat: numberSeat(command.id) } });
      case 'distribute': if (aiHost()) return send({ type: 'game.start', payload: { roomId: room.id } }); requireSetup(); return send({ type: 'game.start', payload: { roomId: room.id, configuration: preparation!.submission() } });
      case 'refresh': return send({ type: 'session.get', payload: { roomId: room.id } });
      case 'answer': {
        const decision = current(command);
        if (command.answer === undefined) throw new Error('请填写答复');
        const mutableGroup = !!(decision.group?.mutableUntilDeadline || decision.group?.shareDrafts);
        return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: command.answer } }, mutableGroup ? undefined : decision.id);
      }
      case 'groupChoiceClock': {
        requireStoryteller();
        const groupId = command.id?.trim();
        if (!groupId) throw new Error('缺少群体选择标识');
        return gameCommand({
          type: 'groupChoiceClock',
          groupId,
          ...(command.value !== undefined ? { deadlineAt: command.value } : {}),
          ...(command.yes !== undefined ? { freeze: command.yes } : {}),
        });
      }
      case 'abandon': { const decision = current(command); return send({ type: 'decision.abandon', payload: { roomId: room.id, decisionId: decision.id } }, decision.id); }
      case 'control': requireStoryteller(); return send({ type: 'storyteller.control', payload: { roomId: room.id, mode: command.yes ? 'automated' : 'human' } });
      case 'setRoutineConfirmation': {
        requireStoryteller();
        return send({ type: 'room.setRoutineConfirmation', payload: { roomId: room.id, confirmRoutineActions: command.yes === true } }).then(() => {
          notify('设置已更新，将从下一项行动确认起应用。', 'info');
        });
      }
      case 'slayerClaim': case 'moonchildClaim': case 'publicClaim': case 'privateVisit':
      case 'customClaim': case 'alsaahirClaim': case 'damselGuess': case 'klutzClaim': case 'jugglerClaim':
        return gameCommand(dayCommand(command, backendRole));
      case 'judgeMadness': requireStoryteller(); return gameCommand({ type: 'judgeMadness', target: numberSeat(command.id), evidence: command.text?.trim() ?? '', intentId: command.intentId!,
        ...(command.speech ? { speech: command.speech } : {}) });
      case 'recordPhraseTrigger': {
        requireStoryteller();
        const phraseKey = command.phraseKey?.trim();
        if (!phraseKey || (command.channel !== 'public' && command.channel !== 'private')) throw new Error('请选择有效的短语触发信息');
        const count = command.value;
        if (count !== undefined && (!Number.isSafeInteger(count) || count < 1 || count > 1000)) throw new Error('触发次数须为正整数');
        return gameCommand({
          type: 'recordPhraseTrigger',
          seat: numberSeat(command.id),
          phraseKey,
          channel: command.channel,
          ...(count !== undefined ? { count } : {}),
          intentId: command.intentId ?? crypto.randomUUID(),
        });
      }
      case 'useStorytellerAbility': {
        requireStoryteller();
        const abilityId = command.abilityId?.trim();
        const targets = (command.ids ?? []).map(numberSeat);
        if (!abilityId || !targets.length && abilityId !== 'yaggababble.kill') throw new Error('请选择至少一名目标玩家');
        return gameCommand({
          type: 'useStorytellerAbility',
          seat: numberSeat(command.id),
          abilityId,
          targets,
          ...(command.instanceId ? { instanceId: command.instanceId } : {}),
          intentId: command.intentId ?? crypto.randomUUID(),
        });
      }
      case 'reviewDeclaration': requireStoryteller(); return gameCommand({ type: 'reviewDeclaration', id: command.id ?? '', actor: numberSeat(command.actorId), day: command.value!, allow: command.yes === true,
        ...(command.yes && command.statementTruth !== undefined ? { statementTruth: command.statementTruth } : {}),
        ...(command.yes && command.registration ? {registration:command.registration} : {}) });
      case 'storytellerKill': requireStoryteller(); return gameCommand({ type: 'storytellerKill', target: numberSeat(command.id) });
      case 'sit': return send({ type: 'room.sit', payload: { roomId: room.id, seat: numberSeat(command.id) } });
      case 'stand': return send({ type: 'room.stand', payload: { roomId: room.id } });
      case 'assignSeat': {
        requireSetup();
        if (!command.id) throw new Error('请选择要入座的成员');
        return send({ type: 'room.assignSeat', payload: { roomId: room.id, targetId: command.id, seat: numberSeat(String(command.value)) } });
      }
      case 'removePlayer': {
        requireSetup(); const target = snapshot.seats.find(seat => seat.id === command.id)?.playerId;
        if (!target) throw new Error('该座位尚无玩家'); return send({ type: 'room.removeFromSeat', payload: { roomId: room.id, targetId: target } });
      }
      case 'kick': {
        const target = latest!.room.members.find(member => member.accountId === command.id);
        if (target?.ai) requirePublicSetup();
        else if (!roomHost()) throw new Error('仅房主可以移出成员');
        if (latest!.game) throw new Error('对局开始后不能移出成员');
        if (!command.id) throw new Error('请选择要移出的成员');
        if (command.id === room.profile.id) throw new Error('不能移出自己');
        return send({ type: 'room.kick', payload: { roomId: room.id, targetId: command.id } });
      }
      case 'leave': {
        if (latest!.room.status !== 'lobby')
          throw new Error(latest!.room.status === 'playing'
                          ? '对局进行中不能离开房间；可以先返回大厅，对局结束后由房主解散房间'
                          : '对局已结束，房间将在超时后自动解散，或由房主解散');
        const roles = [roomHost() ? '房主' : '', host() ? '说书人' : ''].filter(Boolean);
        if (roles.length) throw new Error(`请先转让${roles.join('与')}身份再离开房间`);
        return send({ type: 'room.leave', payload: { roomId: room.id } });
      }
      case 'close': {
        if (!roomHost()) throw new Error('仅房主可以解散房间');
        const game = latest!.game;
        if (latest!.room.status === 'playing' && game && game.lifecycle !== 'ended' && game.lifecycle !== 'failed') {
          throw new Error('请在对局结束后再解散房间');
        }
        return send({ type: 'room.close', payload: { roomId: room.id } });
      }
      case 'selectInformation': {
        requireStoryteller(); const decision = current(command); if (decision.type !== 'pairInformation') throw new Error('此行动不是组合信息');
        const draft = drafts.information[decision.id] ??= emptyInformation(); const choices = informationChoice(decision, drafts, uiRole);
        if (command.key === 'none') { if (command.yes && !decision.allowNone) throw new Error('当前行动不允许选择“无信息”'); draft.none = !!command.yes; if (draft.none) { draft.players = [null, null]; draft.roleId = null; } }
        else if (command.key === 'role') { if (command.id && !choices.eligibleRoles.includes(command.id)) throw new Error('所选角色不在当前可选范围内'); draft.roleId = command.id || null; draft.none = false; }
        else if (command.key === 'players') {
          const ids = command.ids;
          const allowedPair = ids && ids.length <= 2 && unique(ids).length === ids.length && choices.eligiblePairs.some(pair => ids.every(id => pair.includes(id)));
          if (!ids || (ids.length > 0 && !allowedPair)) throw new Error('所选玩家不在当前可选范围内');
          draft.players = [ids[0] ?? null, ids[1] ?? null];
          draft.none = false;
        }
        else if (command.key === 'player1' || command.key === 'player2') { const slot = command.key === 'player1' ? 0 : 1; if (command.id && !choices.eligiblePlayers[slot].includes(command.id)) throw new Error('所选玩家不在当前可选范围内'); draft.players[slot] = command.id || null; draft.none = false; }
        else throw new Error('无效的信息选择'); publish(); return;
      }
      case 'submitAction': {
        const decision = current(command);
        if (decision.type === 'bluffs') {
          requireStoryteller(); const roles = (command.roleIds ?? []).map(backendRole);
          if (decision.bluffRecipients) {
            const groups = decision.bluffRecipients.map((_, index) => roles.slice(index * decision.max, (index + 1) * decision.max));
            if (roles.length !== groups.length * decision.max || groups.some(group => unique(group).length !== decision.max)
              || !roles.every(role => decision.roles.includes(role))) throw new Error('请为每名玩家选择不同的伪装角色。');
            return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: groups } }, decision.id);
          }
          if (roles.length !== decision.max || unique(roles).length !== roles.length || !roles.every(role => decision.roles.includes(role))) throw new Error(`请选择 ${decision.max} 个不同的可用伪装角色`);
          drafts.bluffs[decision.id] = roles;
          return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: roles } }, decision.id);
        }
        if (decision.type === 'choosePlayer') {
          const ids = (command.ids ?? []).map(numberSeat);
          const missing = decision.requiredSeats?.filter(seat => !ids.includes(seat));
          if (decision.atLeastOneOf && !decision.atLeastOneOf.some(seat => ids.includes(seat))) throw new Error('至少保留一名恶魔。');
          if (missing?.length) throw new Error(`必须选中${missing.map(seat => seat + '号').join('、')}。`);
          if (!allowsPlayerCount(decision, ids.length) || unique(ids).length !== ids.length || !ids.every(id => decision.candidates.includes(id))) throw new Error('请从可选范围内选择目标玩家');
          if (decision.roleAssignments) {
            const roles = (command.roleIds ?? []).map(backendRole);
            const pool = decision.roleAssignments;
            if (roles.length !== ids.length || unique(roles).length !== roles.length
              || !roles.every((role, i) => pool.find(row => row.seat === ids[i])?.roles.includes(role)))
              throw new Error('请为每名玩家指定不同的可选角色。');
            return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: { seats: ids, roles } } }, decision.id);
          }
          if (decision.roles.length) {
            const [role] = (command.roleIds ?? []).map(backendRole);
            if (!role || command.roleIds?.length !== 1 || !decision.roles.includes(role)) throw new Error('请选择一个可用角色');
            return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: { seats: ids, role } } }, decision.id);
          }
          const mutableGroup = !!(decision.group?.mutableUntilDeadline || decision.group?.shareDrafts);
          return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: ids } }, mutableGroup ? undefined : decision.id);
        }
        if (decision.type === 'chooseRole') {
          const roles = (command.roleIds ?? []).map(backendRole);
          if (!roles.length && decision.allowNone) return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: null } }, decision.id);
          if (decision.roleSets) {
            if (unique(roles).length !== roles.length || !decision.roleSets.some(set => roles.length === set.count && roles.every(id => set.roles.includes(id))))
              throw new Error('请选择一组完整且不重复的角色。');
            return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: roles } }, decision.id);
          }
          if (roles.length !== 1 || !decision.roles.includes(roles[0]!)) throw new Error('请从可选范围内选择角色');
          return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: roles[0]! } }, decision.id);
        }
        throw new Error('请使用当前行动的组合选择');
      }
      case 'resolve': {
        requireStoryteller(); const decision = current(command);
        if (decision.type === 'bluffs') { const roles = drafts.bluffs[decision.id]; if (!roles || roles.length !== decision.max || !roles.every(role => decision.roles.includes(role))) throw new Error(`请先确认 ${decision.max} 个有效伪装`); return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: roles } }, decision.id); }
        if (decision.type !== 'pairInformation') throw new Error('当前行动需由对应玩家本人提交');
        const choice = informationChoice(decision, drafts, uiRole); if (!choice.ready) throw new Error('请选择有效的两名玩家与角色组合');
        if (choice.noneSelected && !decision.noneType) throw new Error('当前暂不支持提交“无信息”');
        const answer: DecisionAnswer = choice.noneSelected ? { type: decision.noneType! } : { type: 'twoPlayersOneRole', players: choice.players.map(id => ({ seat: numberSeat(id!) })), role: backendRole(choice.roleId!) };
        return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer } }, decision.id);
      }
      case 'nominate': if (command.actorId && command.actorId !== String(selfSeat())) throw new Error('只能以自己的座位提名'); return gameCommand({ type: 'nominate', nominee: numberSeat(command.id) });
      case 'vote': {
        const vote = latest!.game?.voting; const seat = selfSeat();
        if (!vote || seat === undefined || host() || (command.actionId && command.actionId !== vote.id) || (command.voterId && command.voterId !== String(seat)) || (command.voteTargetId && command.voteTargetId !== String(vote.nominee))) throw new Error('本轮投票或投票身份已失效');
        const index = vote.order.indexOf(seat); if (index < vote.cursor || index < 0 || (!latest!.game?.manualProgression && index === vote.cursor && now() >= vote.deadline)) throw new Error('指针已经过你的座位或计票已截止');
        if (command.value !== undefined) {
          return send({ type: 'vote.set', payload: { roomId: room.id, voteId: vote.id, votes: command.value, raised: command.value > 0, useDeadVote: command.useDeadVote === true } });
        }
        return send({ type: 'vote.set', payload: { roomId: room.id, voteId: vote.id, raised: command.yes === true, useDeadVote: command.useDeadVote === true } });
      }
      case 'advanceVote': { requireStoryteller(); const vote = latest!.game?.voting; if (!vote || command.actionId && command.actionId !== vote.id) throw new Error('本轮投票已失效'); return send({ type: 'vote.advance', payload: { roomId: room.id, voteId: vote.id } }); }
      case 'dawn': requireStoryteller(); return gameCommand({ type: 'enterDay' });
      case 'night': requireStoryteller(); return gameCommand({ type: 'enterNight' });
      case 'execute': requireStoryteller(); if (command.yes === false && latest!.game?.pendingExecution !== null) throw new Error('处决后的死亡结果将按规则自动结算'); return gameCommand({ type: 'execute' });
      case 'nominations': case 'startVote': case 'endNominations': case 'lastCall': case 'extend': requireStoryteller(); return gameCommand({ type: command.type });
      case 'forceFinish': requireStoryteller(); return gameCommand({ type: 'forceEnd', winner: command.faction ?? 'good', reason: command.text?.trim() || '说书人手动结束对局' });
      default: throw new Error('当前房间暂不支持此操作');
    }
  }

  function receiveSnapshot(next: SnapshotDto) {
    if (disposed) return;
    if (!next.game && isHumanStoryteller(next.room, room.profile.id)) {
      if (!preparation) preparation = createPreparationDraft(next, serverPreparation ? options.readPreparation?.() : readPreparationCache(next, cacheOwner), options.liveStorytelling);
      else preparation.sync(next);
    } else { preparation = undefined; if (!serverPreparation) clearPreparationCache(next, cacheOwner); }
    if (next.game?.id !== latest?.game?.id) nextTypingAt.clear();
    latest = next;
    journal.receiveSnapshot(next);
    for (const id of submitted) if (!next.game?.decisions.some(decision => decision.id === id)) submitted.delete(id);
    for (const id of accepted) if (!next.game?.decisions.some(decision => decision.id === id)) accepted.delete(id);
    reconcileDrafts(next.game?.decisions ?? [], drafts, uiRole);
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
