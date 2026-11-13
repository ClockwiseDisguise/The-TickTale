import type { GameActionDto, DecisionDto, GameDto, LogDto, LogViewDto, RemovalReason, SnapshotDto } from '@ticktale/protocol';
import { createPreparationDraft } from './preparation/draft';
import { clearPreparationCache, readPreparationCache, writePreparationCache } from './preparation/cache';
import { TIME_FIELDS } from '@ticktale/protocol';
import type { RoomEntry } from '../../shared/types';
import { Connection, type Request } from '../../shared/network';
import { SCRIPTS, roleById } from './catalog';
import type { Command, GameAdapter, GameLog, GameSnapshot, NightAction, RoomMember, RoomSnapshot, SecretSeat } from './model';
import type { InformationChoice, NightInformation } from './night/types';

interface InformationDraft { players: [string | null, string | null]; roleId: string | null; none: boolean }
interface Drafts {
  information: Record<string, InformationDraft>;
  bluffs: Record<string, string[]>;
}
type DecisionAnswer = Extract<Request, { type: 'decision.answer' }>['payload']['answer'];
const emptyInformation = (): InformationDraft => ({ players: [null, null], roleId: null, none: false });
const unique = <T,>(items: readonly T[]): T[] => [...new Set(items)];
const asRecord = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const refSeats = (value: unknown): string[] => Array.isArray(value) ? value.flatMap(item => typeof asRecord(item).seat === 'number' ? [String(asRecord(item).seat)] : []) : [];
const numberSeat = (id: string | undefined): number => {
  const seat = Number(id);
  if (!id || !Number.isSafeInteger(seat) || seat < 1 || String(seat) !== id) throw new Error('请选择当前房间中的座位');
  return seat;
};

/** Combines viewer-projected network state with storyteller-only local preparation. */
export function createRemoteAdapter(room: RoomEntry, onRemoved: (reason: RemovalReason) => void = () => {}): GameAdapter {
  let latest: SnapshotDto | undefined;
  let preparation: ReturnType<typeof createPreparationDraft> | undefined;
  let connectionState: 'connecting' | 'connected' | 'disconnected' = 'connecting';
  let error: string | undefined;
  let inFlight = 0;
  let disposed = false;
  let connection: Connection | undefined;
  const submitted = new Set<string>();
  const listeners = new Set<() => void>();
  const draftNotices: Record<string, string> = {};
  const drafts: Drafts = { information: {}, bluffs: {} };

  // 日志按送达位置增量拉取：缓存始终按 seq 升序，offset 是已消费的送达下标。
  let logEntries: LogDto[] = [];
  const logSeen = new Set<number>();
  let logOffset = 0;
  let logHead = 0;
  let logDirty = false;
  let logError: string | undefined;
  let logPulling = false;
  let logRepeat = false;
  let logRetry: ReturnType<typeof setTimeout> | undefined;
  let logBackoff = 0;
  let logGeneration = 0;
  let logScope = '';
  let logLifecycle: string | undefined;

  const host = () => latest ? latest.room.storytellerId === room.profile.id : room.viewer === 'storyteller';
  const roomHost = () => latest ? latest.room.hostId === room.profile.id : false;
  const roomMembers = (): RoomMember[] => (latest?.room.members ?? []).map(member => ({
    id: member.accountId, name: member.displayName, avatar: member.avatar, seat: member.seat,
    host: member.accountId === latest!.room.hostId,
    storyteller: member.accountId === latest!.room.storytellerId,
    self: member.accountId === room.profile.id,
  }));
  const selfSeat = () => latest?.game?.self?.seat ?? latest?.room.members.find(member => member.accountId === room.profile.id)?.seat ?? undefined;
  const uiRole = (id: string | undefined): string => {
    if (!id) return '';
    return latest?.roles.find(role => role.id === id)?.icon
      ?? ({ 'fortune-teller': 'Fortuneteller', 'scarlet-woman': 'Scarletwoman' } as Record<string, string>)[id]
      ?? id.charAt(0).toUpperCase() + id.slice(1);
  };
  const backendRole = (id: string): string => {
    const candidates = unique([...(latest?.roles.map(role => role.id) ?? []), ...(latest?.game?.decisions.flatMap(decision => decision.roles) ?? [])]);
    return candidates.find(role => role === id || uiRole(role) === id || role.replaceAll('-', '').toLowerCase() === id.toLowerCase()) ?? id;
  };
  const name = (id: string | number | undefined): string => {
    const seat = Number(id);
    const member = latest?.room.members.find(candidate => candidate.seat === seat);
    return Number.isSafeInteger(seat) && seat > 0 ? `${seat}号${member ? ` ${member.displayName}` : ''}` : '玩家';
  };

  function informationChoice(decision: DecisionDto): InformationChoice {
    const draft = drafts.information[decision.id] ?? emptyInformation();
    const pairs = decision.pairs.map(pair => ({ first: String(pair.first), second: String(pair.second), roles: pair.roles.map(uiRole) }));
    const matchesPlayers = (pair: typeof pairs[number], selected: readonly (string | null)[]) => selected.every(id => id === null || pair.first === id || pair.second === id);
    const eligible = (slot: 0 | 1): string[] => {
      const other = draft.players[slot === 0 ? 1 : 0];
      return unique(pairs.filter(pair => matchesPlayers(pair, [other]) && (!draft.roleId || pair.roles.includes(draft.roleId)))
        .flatMap(pair => [pair.first, pair.second]).filter(id => id !== other));
    };
    const eligibleRoles = unique(pairs.filter(pair => matchesPlayers(pair, draft.players)).flatMap(pair => pair.roles));
    const ready = draft.none ? decision.allowNone : !!draft.players[0] && !!draft.players[1] && draft.players[0] !== draft.players[1] && !!draft.roleId
      && pairs.some(pair => matchesPlayers(pair, draft.players) && pair.roles.includes(draft.roleId!));
    return { players: [...draft.players], roleId: draft.roleId, eligiblePlayers: [eligible(0), eligible(1)], eligibleRoles, ready, allowNone: decision.allowNone, noneSelected: draft.none };
  }

  function actionFor(decision: DecisionDto, game: GameDto): NightAction {
    const actorSeat = decision.actorSeat ?? decision.ownerSeat ?? game.self?.seat;
    const sourceRole = decision.roleId ?? game.players.find(player => player.seat === actorSeat)?.role ?? game.self?.role ?? undefined;
    const disguise = logEntries.findLast(entry => entry.type === 'drunkDisguise' && entry.sourceSeat === actorSeat)?.data.role;
    const role = uiRole(sourceRole === 'drunk' && typeof disguise === 'string' ? disguise : sourceRole);
    const bluffs = decision.type === 'bluffs';
    const selectedBluffs = drafts.bluffs[decision.id];
    const reference = asRecord(decision.reference);
    const recognition = decision.type === 'recognition';
    const minions = refSeats(reference.minions);
    const demon = String(asRecord(reference.demon).seat ?? '');
    return {
      decision, draftNotice: draftNotices[decision.id], trigger: decision.prompt, id: decision.id, actorId: actorSeat === undefined ? '' : String(actorSeat), roleId: recognition ? reference.audience === 'minions' ? '__minions' : '__demon' : bluffs ? '__bluffs' : role,
      ...(recognition ? { recognition: { recipientIds: reference.audience === 'minions' ? minions : [demon], playerIds: [demon, ...minions], text: decision.prompt } } : {}),
      mode: bluffs ? 'M7' : decision.type === 'pairInformation' ? 'M1' : 'M3',
      stage: bluffs ? selectedBluffs?.length === decision.max ? 'decision' : 'choose' : ['pairInformation', 'information', 'confirmation', 'registerPlayer'].includes(decision.type) ? 'decision' : 'choose',
      status: decision.delegated ? 'delegated' : 'active', deadline: decision.deadline, canAnswer: decision.canAnswer && !submitted.has(decision.id),
      targets: [], roleTargets: selectedBluffs?.map(uiRole) ?? [],
      targetCount: decision.type === 'choosePlayer' ? decision.max : 0,
      roleCount: bluffs ? decision.max : decision.type === 'chooseRole' ? 1 : 0,
      eligiblePlayers: decision.candidates.map(String), eligibleRoles: decision.roles.map(uiRole),
      ...(role === 'Fortuneteller' && decision.kind === 'storyteller' && decision.type === 'choosePlayer' && decision.max === 1 ? { setup: 'redHerring' as const } : {}),
      canAdjust: asRecord(decision.reference).reason === 'malady',
      ...(decision.type === 'pairInformation' && decision.canAnswer ? { informationChoice: informationChoice(decision), canAdjust: asRecord(decision.reference).reason === 'malady' } : {}),
    };
  }

  function receipt(entry: LogDto, game: GameDto): NightInformation {
    const info = entry.data;
    const sourceRoleId = uiRole(entry.sourceRoleId);
    const base = { id: `${game.id}:learn:${entry.seq}`, sourceRoleId, round: entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day), playerIds: [] as string[], text: '' };
    if (info.type === 'twoPlayersOneRole') {
      const players = refSeats(info.players);
      const roleId = typeof info.role === 'string' ? uiRole(info.role) : undefined;
      return { ...base, playerIds: players, roleId, text: `${players.map(name).join('与')}中有一人是${roleById(roleId)?.name ?? roleId ?? '该角色'}。` };
    }
    if (info.type === 'executedRole' || info.type === 'playerRole') {
      const playerIds = refSeats([info.player]);
      const roleId = typeof info.role === 'string' ? uiRole(info.role) : undefined;
      const roleName = roleById(roleId)?.name ?? roleId ?? '该角色';
      return { ...base, playerIds, roleId, text: info.type === 'executedRole'
        ? `今天死于处决的${name(playerIds[0])}是${roleName}。`
        : `${name(playerIds[0])}的角色是${roleName}。` };
    }
    if (info.type === 'evilRecognition') {
      const demon = asRecord(info.demon).seat;
      const minions = refSeats(info.minions);
      const bluffs = Array.isArray(info.bluffs) ? info.bluffs.filter((id): id is string => typeof id === 'string').map(uiRole) : [];
      return { ...base, sourceLabel: '邪恶互认', recognition: { demonId: typeof demon === 'number' ? String(demon) : '', minionIds: minions }, roleIds: bluffs,
        text: `恶魔：${typeof demon === 'number' ? name(demon) : '未知'}；爪牙：${minions.map(name).join('、') || '无'}。` };
    }
    if (info.type === 'demonBluffs') {
      const roleIds = Array.isArray(info.bluffs) ? info.bluffs.filter((id): id is string => typeof id === 'string').map(uiRole) : [];
      return { ...base, sourceLabel: '恶魔伪装', roleIds, text: `恶魔伪装：${roleIds.map(id => roleById(id)?.name ?? id).join('、')}。` };
    }
    if (typeof info.count === 'number') return { ...base, value: info.count, text: `你得知的数量：${info.count}。` };
    if (typeof info.yes === 'boolean') return { ...base, value: info.yes, playerIds: refSeats(info.players), text: info.yes ? '是。' : '不是。' };
    const absent: Record<string, string> = { noExecutionToday: '今天没有玩家死于处决。', noOutsiders: '没有外来者在场。', noTownsfolk: '没有可告知的镇民。', noMinions: '没有可告知的爪牙。' };
    return { ...base, ...(absent[String(info.type)] ? { empty: true } : {}), text: absent[String(info.type)] ?? (typeof info.text === 'string' ? info.text : '你获得了一条信息，请查看能力日志。') };
  }

  function logFor(entry: LogDto, game: GameDto): GameLog {
    const data = entry.data;
    const text: Record<string, string> = {
      grimoireDisplay: ({ authorized: '魔典展示已获批准，等待主动查看。', opened: '已打开魔典。', collapsed: '已收起魔典，可在授权期间再次查看。', ended: '本次魔典展示已结束。' } as Record<string, string>)[String(data.event)] ?? '魔典展示状态已更新。',
      dawn: '天亮了，进入白天。', dusk: '夜幕降临。',
      deathAnnounced: `${name(Number(data.seat))}死亡。`, revivalAnnounced: `${name(Number(data.seat))}复活。`,
      death: `${name(Number(data.seat))}死亡（夜晚裁定）。`,
      nomination: `${name(Number(data.nominator))}提名${name(Number(data.nominee))}。`,
      vote: `${name(Number(data.voter))}举手赞成处决${name(Number(data.nominee))}。`,
      voteResult: `${name(Number(data.nominee))}获得${Number(data.votes)}票。${data.invalidated ? '本轮投票无效。' : data.tied ? '平票，待处决候选清空。' : data.result === 'passed' ? '成为待处决候选。' : '未成为待处决候选。'}`,
      execution: `${name(Number(data.seat))}被处决。`,
      publicClaim: asRecord(data.claim).type === 'slayer' ? `${name(Number(data.seat))}声明使用猎手能力，目标为${name(Number(asRecord(data.claim).target))}。` : String(asRecord(data.claim).text ?? '公开声明'),
    };
    const labels: Record<string, string> = { dawn: '黎明', dusk: '阶段', death: '死亡', deathAnnounced: '死亡', revivalAnnounced: '复活', nomination: '提名', vote: '投票', voteResult: '投票', execution: '处决', learn: '信息' };
    const round = entry.phase === 'night' ? entry.day + 1 : Math.max(1, entry.day);
    return { id: `${game.id}:${entry.seq}`, phase: `第 ${round} ${entry.phase === 'night' ? '夜' : '天'}`,
      text: entry.type === 'learn' ? receipt(entry, game).text : text[entry.type] ?? (typeof data.text === 'string' ? data.text : '对局状态已更新。'),
      type: labels[entry.type] ?? '裁定', time: (latest?.room.createdAt ?? 0) + entry.seq,
      public: ['dawn', 'dusk', 'deathAnnounced', 'revivalAnnounced', 'nomination', 'vote', 'voteResult', 'execution', 'publicClaim', 'declarationResult'].includes(entry.type),
    };
  }

  function project(): RoomSnapshot {
    const game = latest?.game;
    const isHost = host();
    const local = !game && isHost ? preparation?.inspect() : undefined;
    const configuration = local ?? latest?.configuration;
    const setup = local ?? latest?.setup;
    const viewer = isHost ? 'storyteller' : selfSeat() !== undefined || !game ? 'player' : 'spectator';
    const gamePlayers = game?.players ?? [];
    const seats = Array.from({ length: latest?.room.seatCount ?? 0 }, (_, index) => {
      const number = index + 1;
      const member = latest?.room.members.find(candidate => candidate.seat === number);
      const player = gamePlayers.find(candidate => candidate.seat === number);
      return { id: String(number), number, playerId: member?.accountId, name: member?.displayName, avatar: member?.avatar, online: !!member && connectionState === 'connected', alive: player?.alive ?? true,
        deadVoteUsed: player?.alive === false && player.deadVoteAvailable === false,
        ...(game?.lifecycle === 'ended' && player?.role ? { revealedRole: uiRole(player.role), revealedFaction: player.alignment } : {}),
      };
    });
    const phase = !game ? 'setup' : game.lifecycle === 'ended' ? 'finished' : game.operation === 'enterNight' ? 'night' : game.lifecycle === 'ready' || game.lifecycle === 'starting' ? 'setup' : game.phase;
    const round = game ? game.phase === 'night' || game.operation === 'enterNight' ? game.dayNumber + 1 : Math.max(1, game.dayNumber) : 1;
    const secretSeats: SecretSeat[] = seats.map(seat => {
      const player = gamePlayers.find(candidate => candidate.seat === seat.number);
      return { id: seat.id, trueRole: player?.role ? uiRole(player.role) : undefined, perceivedRole: player?.role === 'drunk' ? uiRole(logEntries.findLast(entry => entry.type === 'drunkDisguise' && entry.sourceSeat === seat.number)?.data.role as string | undefined) || undefined : player?.role ? uiRole(player.role) : undefined,
        trueFaction: player?.alignment ?? 'good', drunk: player?.drunk ?? false, poisoned: player?.poisoned ?? false,
        ...(!game && configuration?.rolePresets.find(preset => preset.seat === seat.number) ? { presetRole: uiRole(configuration.rolePresets.find(preset => preset.seat === seat.number)!.role), presetPerceivedRole: uiRole(configuration.rolePresets.find(preset => preset.seat === seat.number)!.requirements.find(requirement => requirement.value)?.value) || undefined } : {}),
      };
    });
    const logs = game ? logEntries.map(entry => logFor(entry, game)) : [];
    const information = viewer === 'player' && game ? logEntries.filter(entry => entry.type === 'learn' && (entry.recipientSeat === selfSeat() || (entry.recipientSeat === undefined && game.lifecycle !== 'ended'))).map(entry => receipt(entry, game)) : [];
    const pendingActions = game?.decisions.map(decision => {
      const action = actionFor(decision, game);
      const previous = game.actions?.findLast(summary => summary.actorSeat === Number(action.actorId) && summary.night === round && ['choosing','running','submitted'].includes(summary.state));
      return previous ? { ...action, targets: previous.targets.map(String) } : action;
    }) ?? [];
    const history: NightAction[] = (game?.actions ?? []).map(summary => ({
      id: summary.id, actorId: String(summary.actorSeat), roleId: uiRole(summary.roleId), mode: 'M3',
      stage: 'complete', status: summary.state === 'queued' ? 'waiting' : summary.state === 'skipped' ? 'skipped' : ['choosing','running','submitted'].includes(summary.state) ? 'active' : 'done',
      targets: summary.targets.map(String), roleTargets: summary.roleTargets.map(uiRole), targetCount: 0, roleCount: 0,
      eligiblePlayers: [], eligibleRoles: [], canAnswer: false, round: summary.night,
      result: summary.state === 'submitted' ? '选择已记录，等待处理。' : summary.state === 'queued' ? '等待行动' : '行动已结束。',
    }));
    const placed = new Set<string>();
    const queue = history.filter(action => action.round === round).flatMap(action => {
      const pending = action.status === 'active' ? pendingActions.filter(pending => pending.actorId === action.actorId) : [];
      pending.forEach(item => placed.add(item.id));
      return pending.length ? pending : [action];
    });
    queue.push(...pendingActions.filter(action => !placed.has(action.id)));
    const voting = game?.voting;
    const pendingNomination = game?.pendingNomination;
    const nomination = voting ? {
      actorId: String(voting.nominator), targetId: String(voting.nominee), order: voting.order.map(String), cursor: voting.cursor,
      votes: Object.fromEntries(voting.ballots.filter(ballot => ballot.counted !== undefined).map(ballot => [String(ballot.seat), !!ballot.counted])),
      hands: Object.fromEntries(voting.ballots.map(ballot => [String(ballot.seat), { raised: ballot.raised, useDeadVote: ballot.useDeadVote === true }])),
    } : pendingNomination ? { actorId: String(pendingNomination.nominator), targetId: String(pendingNomination.nominee), order: [], cursor: 0, votes: {} } : undefined;
    const networkError = error ?? game?.error ?? (connectionState === 'connected' ? logError : undefined);
    const snapshot: GameSnapshot = {
      grimoire: connectionState === 'connected' ? game?.grimoire : undefined,
      grimoireCompleted: connectionState === 'connected' ? game?.grimoireCompleted : undefined,
      gameId: game?.id, completedDeclarationIntents: game?.self?.completedDeclarationIntents, pendingDeclaration: game?.pendingDeclaration, declarationResult: game?.declarationResult,
      dayPreview: isHost ? game?.dayPreview : undefined, executedToday: game?.executedToday, voteThreshold: game?.voting?.threshold,
      lifecycle: game?.lifecycle,
      rolesDealt: !!game,
      canRandomize: local?.canRandomize,
      ...(isHost && configuration ? {
        distribution: configuration.distribution,
        setupIssues: configuration.setupIssues?.map(issue => ({ ...issue, ...(issue.role ? { role: uiRole(issue.role) } : {}) })),
        presetCandidates: configuration.presetCandidates?.map(item => ({ ...item, roles: item.roles.map(uiRole) })),
      } : {}),
      viewer, phase, dayStage: game?.dayStage ?? (voting ? 'vote' : game?.executionResolved ? 'complete' : 'chat'), round, scriptId: setup?.script?.id ?? '', script: setup?.script ? { ...setup.script, roles: setup.script.roles.map(uiRole) } : null, roles: latest?.roles ?? [],
      seats, selfSeatId: selfSeat() === undefined ? undefined : String(selfSeat()), times: setup?.times ?? { night: 45, chat: 300, nomination: 30, debate: 60, vote: 5 },
      deadline: voting?.deadline ?? game?.phaseDeadline, paused: !!game?.pendingDeclaration, startedAt: latest?.room.createdAt ?? Date.now(),
      checklist: Object.entries(setup?.readiness ?? {}).map(([key, done]) => ({ text: ({ scriptSelected: '已选择剧本', seatCountInRange: '座位数符合剧本范围', allSeatsOccupied: '玩家已全部入座', allSeatsPreset: '角色已全部预设', assignmentValid: '角色配置与设置选项有效', canStart: '准备完成，可以分发' } as Record<string,string>)[key] ?? key, done })),
      setupChoices: configuration?.rolePresets.flatMap(preset => preset.requirements.map(requirement => ({ ...requirement, seat: preset.seat, candidates: requirement.candidates.map(uiRole), value: requirement.value ? uiRole(requirement.value) : undefined }))) ?? [],
      ...(viewer === 'player' && game?.self?.role ? { myRole: { remaining: game.self.remaining, roleId: uiRole(game.self.role), faction: game.self.alignment ?? 'good' } } : {}),
      myAction: viewer === 'player' ? pendingActions.find(action => action.actorId === String(selfSeat())) ?? history.findLast(action => action.actorId === String(selfSeat()) && action.round === round) : undefined,
      actionHistory: viewer === 'player' ? history : undefined,
      nightInformation: information, ownLogs: viewer === 'player' && game ? logEntries.filter(entry => entry.recipientSeat === selfSeat() || (entry.recipientSeat === undefined && game.lifecycle !== 'ended')).map(entry => logFor(entry, game)).filter(log => !log.public) : [], logs, nomination,
      ...(viewer === 'player' && game?.butlerVote ? { butlerVote: { master: game.butlerVote.master === null ? null : String(game.butlerVote.master), unlocked: game.butlerVote.unlocked } } : {}),
      voteResults: game?.nominations.map(item => ({ actorId: String(item.nominator), targetId: String(item.nominee), votes: item.votes })) ?? [],
      nominated: game?.nominations.map(item => String(item.nominee)) ?? [], nominators: game?.nominations.map(item => String(item.nominator)) ?? [],
      candidateId: game?.pendingExecution === null || game?.pendingExecution === undefined ? null : String(game.pendingExecution),
      winner: game?.verdict?.winner, winnerReason: game?.verdict ? ({ 'saint-executed': '圣徒因处决死亡，其阵营落败', 'mayor-three-alive': '镇长在三人存活且无人被处决的黄昏获胜', 'all-demons-dead': '所有恶魔均已死亡', 'two-players-left': '仅剩两名玩家存活' } as Record<string, string>)[game.verdict.reason] ?? game.verdict.reason : undefined,
      ...(game?.lifecycle === 'ended' ? { resultAt: latest?.serverTime } : {}),
      roomMembers: roomMembers(),
      eventNotice: game?.phase === 'day' ? logs.findLast(log => log.type === '黎明')?.text : undefined,
      storytellerControl: game?.storytellerControl,
      network: { connection: connectionState, busy: inFlight > 0, ...(networkError ? { error: networkError } : {}), enabledRoleIds: latest?.roles.filter(role => role.enabled).map(role => uiRole(role.id)) ?? [] },
    };
    return isHost ? { ...snapshot, viewer: 'storyteller', secretSeats, queue } : snapshot;
  }

  let snapshot = project();
  function publish() {
    if (disposed) return;
    if (preparation && latest) writePreparationCache(latest, room.profile.id, preparation.read());
    snapshot = project();
    listeners.forEach(listener => listener());
  }
  function requireConnected() {
    if (disposed || connectionState !== 'connected' || !latest) throw new Error('尚未连接房间，请等待恢复最新状态');
  }
  function requireHost() { if (!host()) throw new Error('此操作仅说书人可用'); }
  function requireSetup() { requireHost(); if (latest?.game) throw new Error('角色已经分发，配置已锁定'); }
  function current(command: Command): DecisionDto {
    const decisions = latest?.game?.decisions ?? [];
    const found = command.actionId ? decisions.find(decision => decision.id === command.actionId) : decisions[0];
    if (!found) throw new Error('该行动已过期，请查看当前行动');
    if (!found.canAnswer || submitted.has(found.id)) throw new Error('请等待该玩家完成选择，或等待服务器确认');
    return found;
  }
  function send(request: Request, decisionId?: string): Promise<void> {
    requireConnected();
    inFlight++; error = undefined;
    if (decisionId) submitted.add(decisionId);
    publish();
    const beforeRequest = latest;
    return connection!.request(request).then(result => {
      if (request.type === 'session.get' && latest === beforeRequest) receiveSnapshot(result as SnapshotDto);
    }).catch(cause => {
      if (decisionId) submitted.delete(decisionId);
      error = cause instanceof Error ? cause.message : '操作失败，请核对最新状态后重试';
      throw cause;
    }).finally(() => { inFlight--; publish(); });
  }
  const gameCommand = (command: GameActionDto) => send({ type: 'game.command', payload: { roomId: room.id, command } });

  function dispatch(command: Command): void | Promise<void> {
    if (command.type === 'tick') return;
    requireConnected();
    switch (command.type) {
      case 'grimoireOpen': case 'grimoireClose': case 'grimoireFinish': case 'grimoireWait': {
        if (!command.id || command.id !== latest?.game?.grimoire?.id) throw new Error('魔典授权已失效');
        const type = ({ grimoireOpen: 'grimoire.open', grimoireClose: 'grimoire.close', grimoireFinish: 'grimoire.finish', grimoireWait: 'grimoire.wait' } as const)[command.type];
        return send({ type, payload: { roomId: room.id, grantId: command.id } });
      }
      case 'time': {
        requireHost(); const field = TIME_FIELDS.find(field => field.key === command.key);
        if (!field || command.value === undefined || !Number.isInteger(command.value) || command.value < field.min || command.value > field.max) throw new Error('时间超出允许范围');
        if (!latest!.game) { requireSetup(); preparation!.time(field.key, command.value); publish(); return; }
        return send({ type: 'room.setTime', payload: { roomId: room.id, key: field.key, value: command.value } });
      }
      case 'script': {
        requireSetup(); const selected = SCRIPTS.find(script => script.id === command.id);
        if (!selected) throw new Error('请选择可用剧本');
        const roles = latest!.roles.filter(role => role.enabled && selected.roles.includes(uiRole(role.id))).map(role => role.id);
        if (!roles.length) throw new Error('此剧本尚无已启用角色');
        preparation!.script({ id: selected.id, name: selected.name, roles, minPlayers: 5, maxPlayers: 15 }); publish(); return;
      }
      case 'preset': requireSetup(); preparation!.preset(numberSeat(command.id), command.text ? backendRole(command.text) : undefined); publish(); return;
      case 'roleChoice': requireSetup(); if (command.key && command.text) preparation!.choice(numberSeat(command.id), command.key, backendRole(command.text)); publish(); return;
      case 'randomize': requireSetup(); preparation!.randomize(); publish(); return;
      case 'addSeat': requireSetup(); return send({ type: 'room.addSeat', payload: { roomId: room.id } });
      case 'setSeatCount': {
        requireSetup();
        const seatCount = command.value;
        if (seatCount === undefined || !Number.isInteger(seatCount)) throw new Error('请填写有效的座位人数');
        return send({ type: 'room.setSeatCount', payload: { roomId: room.id, seatCount } });
      }
      case 'removeSeat': requireSetup(); return send({ type: 'room.removeSeat', payload: { roomId: room.id, seat: numberSeat(command.id) } });
      case 'distribute': requireSetup(); return send({ type: 'game.start', payload: { roomId: room.id, configuration: preparation!.submission() } });
      case 'refresh': return send({ type: 'session.get', payload: { roomId: room.id } });
      case 'answer': { const decision = current(command); if (command.answer === undefined) throw new Error('请填写答复'); return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: command.answer } }, decision.id); }
      case 'abandon': { const decision = current(command); return send({ type: 'decision.abandon', payload: { roomId: room.id, decisionId: decision.id } }, decision.id); }
      case 'control': requireHost(); return send({ type: 'storyteller.control', payload: { roomId: room.id, mode: command.yes ? 'automated' : 'human' } });
      case 'slayerClaim': return gameCommand({ type: 'publicClaim', claim: { type: 'slayer', target: Number(command.id), intentId: command.intentId! } });
      case 'publicClaim': return gameCommand({ type: 'publicClaim', claim: { type: 'statement', text: command.text ?? '' } });
      case 'storytellerKill': requireHost(); return gameCommand({ type: 'storytellerKill', target: numberSeat(command.id) });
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
        if (!roomHost()) throw new Error('仅房主可以移出成员');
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
        requireHost(); const decision = current(command); if (decision.type !== 'pairInformation') throw new Error('此行动不是组合信息');
        const draft = drafts.information[decision.id] ??= emptyInformation(); const choices = informationChoice(decision);
        if (command.key === 'none') { if (command.yes && !decision.allowNone) throw new Error('后端不允许无人信息'); draft.none = !!command.yes; if (draft.none) { draft.players = [null, null]; draft.roleId = null; } }
        else if (command.key === 'role') { if (command.id && !choices.eligibleRoles.includes(command.id)) throw new Error('角色不在后端提供的组合内'); draft.roleId = command.id || null; draft.none = false; }
        else if (command.key === 'player1' || command.key === 'player2') { const slot = command.key === 'player1' ? 0 : 1; if (command.id && !choices.eligiblePlayers[slot].includes(command.id)) throw new Error('玩家不在后端提供的组合内'); draft.players[slot] = command.id || null; draft.none = false; }
        else throw new Error('无效的信息选择'); publish(); return;
      }
      case 'submitAction': {
        const decision = current(command);
        if (decision.type === 'bluffs') {
          requireHost(); const roles = (command.roleIds ?? []).map(backendRole);
          if (roles.length !== decision.max || unique(roles).length !== roles.length || !roles.every(role => decision.roles.includes(role))) throw new Error('请选择后端提供的三个不同伪装角色');
          drafts.bluffs[decision.id] = roles; publish(); return;
        }
        if (decision.type === 'choosePlayer') {
          const ids = (command.ids ?? []).map(numberSeat);
          if (ids.length < decision.min || ids.length > decision.max || unique(ids).length !== ids.length || !ids.every(id => decision.candidates.includes(id))) throw new Error('请选择后端提供的目标玩家');
          return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: ids } }, decision.id);
        }
        if (decision.type === 'chooseRole') {
          const roles = (command.roleIds ?? []).map(backendRole); if (roles.length !== 1 || !decision.roles.includes(roles[0]!)) throw new Error('请选择后端提供的角色');
          return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: roles[0]! } }, decision.id);
        }
        throw new Error('请使用当前行动的组合选择');
      }
      case 'resolve': {
        requireHost(); const decision = current(command);
        if (decision.type === 'bluffs') { const roles = drafts.bluffs[decision.id]; if (!roles || roles.length !== decision.max || !roles.every(role => decision.roles.includes(role))) throw new Error('请先确认三个有效伪装'); return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer: roles } }, decision.id); }
        if (decision.type !== 'pairInformation') throw new Error('当前行动需要其拥有者直接提交选择');
        const choice = informationChoice(decision); if (!choice.ready) throw new Error('请完成后端允许的两名玩家与角色组合');
        if (choice.noneSelected && !decision.noneType) throw new Error('后端尚未提供无人信息的答案类型');
        const answer: DecisionAnswer = choice.noneSelected ? { type: decision.noneType! } : { type: 'twoPlayersOneRole', players: choice.players.map(id => ({ seat: numberSeat(id!), alive: latest!.game!.players.find(player => player.seat === numberSeat(id!))?.alive ?? true })), role: backendRole(choice.roleId!) };
        return send({ type: 'decision.answer', payload: { roomId: room.id, decisionId: decision.id, answer } }, decision.id);
      }
      case 'nominate': if (command.actorId && command.actorId !== String(selfSeat())) throw new Error('只能以自己的座位提名'); return gameCommand({ type: 'nominate', nominee: numberSeat(command.id) });
      case 'vote': {
        const vote = latest!.game?.voting; const seat = selfSeat();
        if (!vote || seat === undefined || host() || (command.actionId && command.actionId !== vote.id) || (command.voterId && command.voterId !== String(seat)) || (command.voteTargetId && command.voteTargetId !== String(vote.nominee))) throw new Error('本轮投票或投票身份已失效');
        const index = vote.order.indexOf(seat); if (index < vote.cursor || index < 0 || (index === vote.cursor && Date.now() >= vote.deadline)) throw new Error('指针已经过你的座位或计票已截止');
        return send({ type: 'vote.set', payload: { roomId: room.id, voteId: vote.id, raised: command.yes === true, useDeadVote: command.useDeadVote === true } });
      }
      case 'advanceVote': { requireHost(); const vote = latest!.game?.voting; if (!vote || command.actionId && command.actionId !== vote.id) throw new Error('本轮投票已失效'); return send({ type: 'vote.advance', payload: { roomId: room.id, voteId: vote.id } }); }
      case 'dawn': requireHost(); return gameCommand({ type: 'enterDay' });
      case 'night': requireHost(); return gameCommand({ type: 'enterNight' });
      case 'execute': requireHost(); if (command.yes === false && latest!.game?.pendingExecution !== null) throw new Error('在线处决的死亡结果由后端规则结算'); return gameCommand({ type: 'execute' });
      case 'nominations': case 'startVote': case 'endNominations': case 'lastCall': case 'extend': requireHost(); return gameCommand({ type: command.type });
      case 'forceFinish': requireHost(); return gameCommand({ type: 'forceEnd', winner: command.faction ?? 'good', reason: command.text?.trim() || '说书人手动结束对局' });
      default: throw new Error('此操作尚未连接在线后端，请使用当前可用的对局操作');
    }
  }

  function logScopeOf(next: SnapshotDto): string {
    if (!next.game) return '';
    if (next.room.storytellerId === room.profile.id) return `${next.game.id}:storyteller`;
    const member = next.room.members.find(candidate => candidate.accountId === room.profile.id);
    return member?.seat !== null && member?.seat !== undefined
      ? `${next.game.id}:player:${member.seat}`
      : `${next.game.id}:spectator:${next.room.spectatorVisibility}`;
  }
  function resetLogs() {
    logEntries = []; logSeen.clear();
    logOffset = 0; logHead = 0; logDirty = false; logError = undefined;
    clearLogRetry(); logBackoff = 0;
    logGeneration++;
  }
  /** 保留已缓存条目，从送达流起点重拉，靠 seq 去重补齐此前不可见的内容。 */
  function rewindLogs() {
    logOffset = 0; logDirty = true; logGeneration++;
  }
  function mergeLogEntries(page: readonly LogDto[]) {
    const batch = new Set<number>();
    const fresh = page.filter(entry => {
      if (logSeen.has(entry.seq) || batch.has(entry.seq)) return false;
      batch.add(entry.seq); return true;
    }).sort((left, right) => left.seq - right.seq);
    if (!fresh.length) return;
    const merged: LogDto[] = [];
    let cached = 0; let incoming = 0;
    while (cached < logEntries.length && incoming < fresh.length) {
      const left = logEntries[cached]!; const right = fresh[incoming]!;
      if (left.seq <= right.seq) { merged.push(left); cached++; }
      if (right.seq < left.seq) { merged.push(right); incoming++; }
    }
    merged.push(...logEntries.slice(cached), ...fresh.slice(incoming));
    logEntries = merged;
    for (const seq of batch) logSeen.add(seq);
  }
  /** 单飞拉取；失败只停在本页之前，不抛错（可能由连接回调同步调用）。 */
  function pullLogs(): void {
    clearLogRetry();
    if (disposed || connectionState !== 'connected' || !connection || !latest?.game) return;
    if (logPulling) { logRepeat = true; return; }
    logPulling = true;
    void (async () => {
      try {
        do {
          logRepeat = false;
          while (!disposed && connectionState === 'connected' && latest?.game && (logDirty || logHead > logOffset)) {
            const generation = logGeneration;
            const afterOffset = logOffset;
            const view = await connection!.request({ type: 'session.log', payload: { roomId: room.id, afterOffset } }) as LogViewDto;
            if (disposed) return;
            if (generation !== logGeneration) { logRepeat = true; break; }
            mergeLogEntries(view.entries);
            // 快照可能比在途响应新，不能让旧响应的 head 把已推进的目标拉回去。
            logHead = Math.max(logHead, view.head);
            // 服务端按 head 切片，本页终点不会越过 view.head；head 回退只可能来自快照，由 receiveSnapshot 回卷。
            logOffset = afterOffset + view.entries.length;
            logDirty = false;
            logError = undefined;
            logBackoff = 0;
            publish();
            // head 可能来自更新的快照，不能只看本页的 hasMore；空页才保证无法再前进。
            if (view.entries.length === 0) break;
          }
        } while (logRepeat && !disposed);
      } catch (cause) {
        if (disposed) return;
        logDirty = true;
        if (connectionState === 'connected') {
          logError = cause instanceof Error ? cause.message : '日志同步失败';
          scheduleLogRetry();
        } else logError = undefined;
        publish();
      } finally {
        logPulling = false;
      }
    })();
  }
  function clearLogRetry() {
    if (logRetry !== undefined) { clearTimeout(logRetry); logRetry = undefined; }
  }
  /** 失败后指数退避（500ms 起，10s 封顶），成功一页即清零；断线与销毁时取消。 */
  function scheduleLogRetry() {
    if (disposed || logRetry !== undefined) return;
    logBackoff = logBackoff === 0 ? 500 : Math.min(logBackoff * 2, 10_000);
    logRetry = setTimeout(() => { logRetry = undefined; pullLogs(); }, logBackoff);
  }

  /** Keep still-authorized picks, including incomplete bluff drafts, for the same decision. */
  function reconcileDrafts(decisions: readonly DecisionDto[]) {
    const ids = new Set(decisions.map(decision => decision.id));
    for (const id of Object.keys(draftNotices)) if (!ids.has(id)) delete draftNotices[id];
    for (const decision of decisions) {
      const draft = drafts.information[decision.id];
      if (draft) {
        const before = JSON.stringify(draft);
        if (!decision.canAnswer || decision.type !== 'pairInformation') {
          drafts.information[decision.id] = emptyInformation();
        } else {
          const pairs = decision.pairs.map(pair => ({ players: [String(pair.first), String(pair.second)], roles: pair.roles.map(uiRole) }));
          draft.players = draft.players.map(id => id && pairs.some(pair => pair.players.includes(id)) ? id : null) as InformationDraft['players'];
          if (!pairs.some(pair => draft.players.every(id => id === null || pair.players.includes(id)))) draft.players[1] = null;
          if (draft.roleId && !pairs.some(pair => pair.roles.includes(draft.roleId!) && draft.players.every(id => id === null || pair.players.includes(id)))) draft.roleId = null;
          if (!decision.allowNone) draft.none = false;
        }
        if (before !== JSON.stringify(drafts.information[decision.id])) draftNotices[decision.id] = '可选范围已更新，已清除失效的选择。';
      }
      const bluffs = drafts.bluffs[decision.id];
      if (bluffs) {
        const valid = decision.canAnswer && decision.type === 'bluffs' ? bluffs.filter(role => decision.roles.includes(role)).slice(0, decision.max) : [];
        if (valid.length !== bluffs.length) {
          drafts.bluffs[decision.id] = valid;
          draftNotices[decision.id] = '可选范围已更新，已清除失效的选择。';
        }
      }
    }
  }

  function receiveSnapshot(next: SnapshotDto) {
    if (disposed) return;
    if (!next.game && next.room.storytellerId === room.profile.id) {
      if (!preparation) preparation = createPreparationDraft(next, readPreparationCache(next, room.profile.id));
      else preparation.sync(next);
    } else { preparation = undefined; clearPreparationCache(next, room.profile.id); }
    latest = next;
    const scope = logScopeOf(next);
    if (scope !== logScope) {
      logScope = scope;
      resetLogs();
    } else if (next.game?.lifecycle === 'ended' && logLifecycle !== 'ended') {
      rewindLogs();
    }
    logLifecycle = next.game?.lifecycle;
    logHead = next.game?.logHead ?? 0;
    if (logHead < logOffset) rewindLogs();
    for (const id of submitted) if (!next.game?.decisions.some(decision => decision.id === id)) submitted.delete(id);
    const ids = new Set(next.game?.decisions.map(decision => decision.id) ?? []);
    for (const id of Object.keys(drafts.information)) if (!ids.has(id)) delete drafts.information[id];
    for (const id of Object.keys(drafts.bluffs)) if (!ids.has(id)) delete drafts.bluffs[id];
    reconcileDrafts(next.game?.decisions ?? []);
    publish();
    pullLogs();
  }
  function connect() {
    connection = new Connection(room.id, receiveSnapshot,
      status => { if (!disposed) { if (status !== 'connected') { clearLogRetry(); if (latest?.game) latest = { ...latest, game: { ...latest.game, grimoire: undefined } }; } connectionState = status; publish(); if (status === 'connected') pullLogs(); } }, message => { error = message; publish(); }, reason => { if (latest) clearPreparationCache(latest, room.profile.id); dispose(); onRemoved(reason); });
  }
  const dispose = () => {
    if (disposed) return;
    if (latest?.game) latest = { ...latest, game: { ...latest.game, grimoire: undefined } };
    snapshot = { ...snapshot, grimoire: undefined };
    disposed = true; clearLogRetry(); connection?.dispose(); listeners.clear();
  };
  return { getSnapshot: () => snapshot, dispatch, subscribe(listener) { listeners.add(listener); if (!connection && !disposed) connect(); return () => listeners.delete(listener); }, clear: dispose, dispose };
}
