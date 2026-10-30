import type { RoomEntry } from '../../shared/types';
import { PAIR_INFORMATION_ROLES, pairInformationDemoChoice } from './night/pairInformationDemo';
import { ANSWER_INFORMATION_ROLES, demoAnswerChoice } from './night/informationDemo';
import type { NightInformation } from './night/types';
import { DIRECT_TARGET_ROLES, nightActionName } from './night/actionNames';
import { demoRecognition } from './night/evilInformationDemo';
import type { ChatMessage, Command, DayStage, Faction, GameAdapter, GameLog, GameSnapshot, Grimoire, NightAction, Nomination, Phase, RoomSnapshot, Seat, SecretSeat, SpecialDecision, VoteResult } from './model';
import { ROLES, roleById, scriptById, TIME_FIELDS } from './catalog';
import { acceptVote, baseDistribution, clockwiseOrder, detectWinner, executionCandidate, validateSelection } from './rules';
import type { Category, Distribution } from './rules';

// Deliberately local simulation. Private state never leaves this adapter through a player DTO.
interface PrivateSeat extends Seat, SecretSeat { abilityRole?: string; uses: number; protected: boolean; deathAt?: string; publicAlive?: boolean; evilInfo?: string[] }
interface PrivateLog extends GameLog { visibility: 'public' | 'storyteller' | string }
interface State {
  spyGrimoire?: { recipientId: string; view: Grimoire };
  spyReports?: Record<string, { round: number; logs: GameLog[] }>;
  nightInformation?: (NightInformation & { recipientId: string })[];
  redHerrings?: Record<string, string>;
  execution?: { round: number; roleId: string };
  version: 3; phase: Phase; dayStage: DayStage; round: number; scriptId: string; seats: PrivateSeat[];
  times: GameSnapshot['times']; deadline?: number; paused: boolean; pauseAt?: number; startedAt: number;
  queue: NightAction[]; logs: PrivateLog[]; messages: ChatMessage[]; decisions: SpecialDecision[];
  nomination?: Nomination; results: VoteResult[]; nominated: string[]; nominators: string[];
  winner?: Faction; winnerReason?: string; resultAt?: number; godfather: number; publishLogs: boolean;
  declarationUses: Record<string, string[]>; visits: Record<string, number>; eventNotice?: string;
}
const names = ['雾灯', '晚钟', '鸦羽', '拾光', '南风', '月白', '小满', '山海', '薄荷', '琥珀', '秋水', '知更', '星野', '未央', '长夜'];
const uid = () => globalThis.crypto?.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
const factionFor = (id?: string): Faction => ['minion', 'demon'].includes(roleById(id)?.category ?? '') ? 'evil' : 'good';
const blankSeat = (index: number): PrivateSeat => ({ id: `s${index + 1}`, number: index + 1, online: true, alive: true, deadVoteUsed: false, trueFaction: 'good', drunk: false, poisoned: false, protected: false, uses: 0 });
const emptyCounts = (): Distribution => ({ townsfolk: 0, outsider: 0, minion: 0, demon: 0 });
const initial = (): State => ({ version: 3, phase: 'setup', dayStage: 'chat', round: 1, scriptId: '', seats: Array.from({ length: 5 }, (_, i) => blankSeat(i)), times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 3 }, paused: false, startedAt: Date.now(), queue: [], logs: [], messages: [], decisions: [], results: [], nominated: [], nominators: [], godfather: 1, publishLogs: false, declarationUses: {}, visits: {} });

export function createDemoAdapter(room: RoomEntry): GameAdapter {
  if (!room.demo) throw new Error('正式房间服务尚未连接，请先连接服务或选择本地演示。');
  const storageKey = `ticktale.game.v3:${room.id}:${room.viewer}:${room.profile.id}`;
  const storage = typeof sessionStorage === 'undefined' ? undefined : sessionStorage;
  let state = initial();
  let restored = false;
  try { const raw = storage?.getItem(storageKey); if (raw) { const loaded = JSON.parse(raw) as State; if (loaded.version === 3 && Array.isArray(loaded.seats)) { state = loaded; restored = true; } } } catch { /* A corrupt local draft starts afresh. */ }
  const listeners = new Set<() => void>();
  const self = () => state.seats.find(seat => seat.playerId === room.profile.id);
  const seat = (id?: string) => state.seats.find(item => item.id === id);
  const alive = () => state.seats.filter(item => item.playerId && item.alive).length;
  const current = () => state.queue.find(action => action.status === 'active' || action.status === 'delegated');
  const phaseText = () => state.phase === 'setup' ? '准备阶段' : state.phase === 'finished' ? '对局结束' : `第 ${state.round} ${state.phase === 'night' ? '夜' : '天'}`;
  function log(text: string, type = '阶段', visibility = 'public') { state.logs.push({ id: uid(), phase: phaseText(), text, type, time: Date.now(), visibility, public: visibility === 'public' }); }
  function requireThat(ok: unknown, message = '当前无法执行此操作'): asserts ok { if (!ok) throw new Error(message); }
  function host() { requireThat(room.viewer === 'storyteller', '此操作仅说书人可用'); }
  function setup() { requireThat(state.phase === 'setup', '游戏已开始，座位与角色预设已锁定'); }
  function scriptRoles() { return ROLES.filter(role => scriptById(state.scriptId)?.roles.includes(role.id)); }
  function drunkRoleChoices() { return scriptRoles().filter(role => role.category === 'townsfolk' && !state.seats.some(item => item.presetRole === role.id)).map(role => role.id); }
  function clearInvalidPerceptions() {
    const choices = drunkRoleChoices();
    state.seats.forEach(item => { if (item.presetRole !== 'Drunk' || !choices.includes(item.presetPerceivedRole ?? '')) delete item.presetPerceivedRole; });
  }
  function counts() {
    const currentCounts = emptyCounts();
    state.seats.forEach(item => { const role = roleById(item.presetRole); if (role) currentCounts[role.category]++; });
    const target = baseDistribution(state.seats.length);
    const ids = state.seats.map(item => item.presetRole);
    let delta = (ids.includes('Baron') ? 2 : 0) + (ids.includes('Godfather') ? state.godfather : 0) + (ids.includes('Fanggu') ? 1 : 0) - (ids.includes('Vigormortis') ? 1 : 0);
    delta = Math.max(-target.outsider, delta);
    target.outsider += delta; target.townsfolk -= delta;
    return { current: currentCounts, target };
  }
  function checklist() {
    const { current: allocated, target } = counts();
    return [
      { text: '已选择剧本', done: !!state.scriptId },
      { text: '座位数量在 5–15 人范围内', done: state.seats.length >= 5 && state.seats.length <= 15 },
      { text: '所有座位已有玩家落座', done: state.seats.every(item => !!item.playerId) },
      { text: '所有座位已预设角色', done: state.seats.every(item => !!item.presetRole) },
      ...state.seats.filter(item => item.presetRole === 'Drunk').map(item => ({ text: `${item.number}号酒鬼已设置认知角色`, done: drunkRoleChoices().includes(item.presetPerceivedRole ?? '') })),
      { text: '角色分配符合剧本比例', done: (Object.keys(target) as Category[]).every(key => allocated[key] === target[key]) },
    ];
  }
  function fill() {
    state.seats.forEach((item, i) => { if (!item.playerId) { item.playerId = `demo-${i + 1}`; item.name = names[i % names.length]; item.online = true; } });
    log('演示玩家已落座，等待说书人分配角色。', '入座');
  }
  function randomize() {
    requireThat(state.scriptId, '请先选择剧本');
    state.seats.forEach(item => { delete item.presetRole; delete item.presetPerceivedRole; });
    // Pick minions/demons first, so setup modifiers are included in target counts.
    const shuffled = [...scriptRoles()].sort(() => Math.random() - .5);
    const base = baseDistribution(state.seats.length);
    const picked = shuffled.filter(item => item.category === 'minion').slice(0, base.minion).concat(shuffled.filter(item => item.category === 'demon').slice(0, base.demon));
    picked.forEach((item, index) => { state.seats[index]!.presetRole = item.id; });
    const target = counts().target;
    picked.push(...shuffled.filter(item => item.category === 'outsider').slice(0, target.outsider), ...shuffled.filter(item => item.category === 'townsfolk').slice(0, target.townsfolk));
    requireThat(picked.length === state.seats.length, '当前剧本角色池不足，请调整配置');
    picked.sort(() => Math.random() - .5).forEach((item, i) => { state.seats[i]!.presetRole = item.id; });
    state.seats.filter(item => item.presetRole === 'Drunk').forEach(item => { item.presetPerceivedRole = drunkRoleChoices()[0]; });
    log('说书人完成了角色预设。', '配置', 'storyteller');
  }
  function assign() {
    const error = checklist().find(item => !item.done); requireThat(!error, error?.text ?? '配置未完成');
    state.seats.forEach(item => {
      item.trueRole = item.presetRole; item.trueFaction = factionFor(item.trueRole); item.perceivedRole = item.trueRole;
      item.drunk = item.trueRole === 'Drunk'; item.poisoned = false; item.alive = true; item.deadVoteUsed = false; item.uses = 0;
      if (item.trueRole === 'Drunk') item.perceivedRole = item.presetPerceivedRole;
      if (item.trueRole === 'Lunatic') item.perceivedRole = 'Pukka';
      log(`你的角色是${roleById(item.perceivedRole)?.name}，阵营：${factionFor(item.perceivedRole) === 'good' ? '善良' : '邪恶'}。`, '角色', item.id);
    });
    state.startedAt = Date.now(); state.phase = 'night'; state.round = 1; buildNight();
    log('角色已分发，夜幕降临。');
  }
  function makeAction(item: PrivateSeat, trigger?: string): NightAction | undefined {
    const role = roleById(item.abilityRole ?? item.perceivedRole); if (!role?.mode) return;
    if (!trigger && !(state.round === 1 ? role.first : role.other)) return;
    if (role.limit && item.uses >= role.limit) return;
    const candidates = state.seats.filter(target => target.playerId && (!role.excludeSelf || target.id !== item.id) && (!role.livingOnly || target.alive) && (role.id !== 'Professor' || !target.alive));
    return { id: uid(), actorId: item.id, roleId: role.id, mode: role.mode, stage: role.mode === 'M4' || role.mode === 'M7' ? 'offer' : role.mode === 'M1' || role.mode === 'M6' || (role.mode === 'M5' && !role.targets) ? 'decision' : 'choose', status: 'waiting', targets: [], roleTargets: [], targetCount: role.targets ?? 0, roleCount: role.chooseRole ? 1 : 0, eligiblePlayers: candidates.map(target => target.id), eligibleRoles: scriptRoles().filter(r => role.mode !== 'M7' || r.category === 'townsfolk' || r.category === 'outsider').map(r => r.id), trigger };
  }
  function redHerringSetup(action: NightAction): NightAction {
    return { ...action, id: uid(), mode: 'M1', stage: 'decision', status: 'waiting', setup: 'redHerring', trigger: state.round === 1 ? '首夜设置干扰项' : '设置干扰项', targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [], answerId: undefined, result: undefined, deadline: undefined };
  }
  function evilAction(actorId: string, roleId: string): NightAction {
    const bluffs = roleId === '__bluffs';
    return { id: uid(), actorId, roleId, mode: bluffs ? 'M3' : 'M1', stage: bluffs ? 'choose' : 'decision', status: 'waiting', targets: [], roleTargets: [], targetCount: 0, roleCount: bluffs ? 3 : 0, eligiblePlayers: [], eligibleRoles: bluffs ? scriptRoles().filter(role => ['townsfolk', 'outsider'].includes(role.category) && !state.seats.some(item => item.trueRole === role.id || item.perceivedRole === role.id)).map(role => role.id) : [] };
  }
  function buildNight() {
    state.spyGrimoire = undefined;
    state.deadline = undefined; state.queue = []; state.seats.forEach(item => { item.protected = false; });
    if (state.round === 1) {
      const minion = state.seats.find(item => roleById(item.trueRole)?.category === 'minion');
      const demon = state.seats.find(item => roleById(item.trueRole)?.category === 'demon');
      if (minion) state.queue.push(evilAction(minion.id, '__minions'));
      if (demon) state.queue.push(evilAction(demon.id, '__demon'), evilAction(demon.id, '__bluffs'));
    }
    const actions = state.seats.filter(item => item.alive).map(item => makeAction(item)).filter((item): item is NightAction => !!item);
    actions.sort((a, b) => (state.round === 1 ? roleById(a.roleId)?.first ?? 0 : roleById(a.roleId)?.other ?? 0) - (state.round === 1 ? roleById(b.roleId)?.first ?? 0 : roleById(b.roleId)?.other ?? 0));
    for (const action of actions) {
      if (action.roleId === 'Fortuneteller' && !state.redHerrings?.[action.actorId]) state.queue.push(redHerringSetup(action));
      state.queue.push(action);
    }
    activateNext();
  }
  function activateNext() {
    const next = state.queue.find(item => item.status === 'waiting'); if (!next) return;
    if (!seat(next.actorId)?.alive && (!next.trigger || next.setup)) { next.status = 'skipped'; activateNext(); return; }
    next.status = 'active'; next.deadline = ['offer', 'choose'].includes(next.stage) ? Date.now() + state.times.night * 1000 : undefined;
    next.result = information(next); next.canAdjust = !!(seat(next.actorId)?.drunk || seat(next.actorId)?.poisoned);
  }
  function complete(action: NightAction, skipped = false) { if (state.spyGrimoire?.view.actionId === action.id) state.spyGrimoire = undefined; action.stage = 'complete'; action.status = skipped ? 'skipped' : 'done'; action.deadline = undefined; activateNext(); }
  function information(action: NightAction): string {
    const actor = seat(action.actorId);
    const recognition = demoRecognition(action.roleId, state.seats); if (recognition) return recognition.text;
    if (action.roleId === 'Fortuneteller') return action.targets.some(id => roleById(seat(id)?.trueRole)?.category === 'demon') ? '是，你选择的玩家中有恶魔。' : '否，你选择的玩家中没有恶魔。';
    if (action.roleId === 'Ravenkeeper') return `${seat(action.targets[0])?.name ?? '目标'}的角色是${roleById(seat(action.targets[0])?.trueRole)?.name ?? '未知'}。`;
    if (action.roleId === 'Empath' && actor) { const living = state.seats.filter(item => item.alive); const at = living.findIndex(item => item.id === actor.id); const adjacent = [living[(at - 1 + living.length) % living.length], living[(at + 1) % living.length]]; return `邪恶邻居数量：${adjacent.filter(item => item?.trueFaction === 'evil').length}`; }
    if (action.roleId === 'Chef') return `相邻邪恶玩家对数：${state.seats.filter((item, i) => item.trueFaction === 'evil' && state.seats[(i + 1) % state.seats.length]?.trueFaction === 'evil').length}`;
    if (action.roleId === 'Gambler') return '你的猜测已经记录。';
    if (action.roleId === 'Spy') return '魔典快照已准备。';
    const target = state.seats.find(item => item.id !== action.actorId && item.trueFaction === 'good');
    if (['Washerwoman', 'Librarian', 'Investigator', 'Grandmother'].includes(action.roleId)) return `演示线索：${target?.name ?? '一位玩家'}的角色可能是${roleById(target?.trueRole)?.name ?? '镇民'}。`;
    return '本地演示信息：你得知了 1。实际对局结果须由服务端规则与说书人裁定。';
  }
  function kill(target: PrivateSeat, reason: string, execution = false) {
    if (!target.alive) return;
    target.alive = false; target.deathAt = phaseText();
    log(`${target.name}死亡了。`, '死亡', state.phase === 'night' ? 'storyteller' : 'public');
    log(`${target.name}死亡原因：${reason}`, '裁定', 'storyteller');
    if (state.phase === 'night') {
      const trigger = makeAction(target, '死亡触发');
      if (trigger?.mode === 'M5') { const at = state.queue.findIndex(a => a.id === current()?.id); state.queue.splice(at + 1, 0, trigger); }
      if (roleById(target.trueRole)?.category === 'demon' && !execution) {
        const successor = state.seats.find(item => item.alive && item.trueRole === 'Scarletwoman');
        if (successor && alive() + 1 >= 5) { successor.trueRole = 'Imp'; successor.perceivedRole = 'Imp'; log('你的角色已变为小恶魔。', '角色', successor.id); }
      }
    }
  }
  function finish(winner: Faction, reason: string) { state.phase = 'finished'; state.deadline = undefined; state.winner = winner; state.winnerReason = reason; state.resultAt = Date.now(); log(`${winner === 'good' ? '善良' : '邪恶'}阵营获胜：${reason}`, '结算'); }
  function checkWinner(saint = false) {
    const demons = state.seats.filter(item => item.alive && roleById(item.trueRole)?.category === 'demon').length;
    const winner = detectWinner(alive(), demons, saint); if (winner) finish(winner, demons === 0 ? '所有恶魔已被消灭' : saint ? '圣徒死于处决' : '镇上仅剩两名存活玩家');
  }
  function pairChoice(action: NightAction) { return pairInformationDemoChoice(action, state.seats, scriptById(state.scriptId)?.roles ?? []); }
  function answerChoice(action: NightAction) { return demoAnswerChoice(action, { seats: state.seats, scriptRoles: scriptById(state.scriptId)?.roles ?? [], round: state.round, redHerrings: state.redHerrings ?? {}, execution: state.execution }); }
  function deliverInformation(action: NightAction, payload: Pick<NightInformation, 'playerIds' | 'text' | 'roleId' | 'value' | 'empty'>) {
    action.result = payload.text; action.stage = 'information'; action.deadline = Date.now() + state.times.night * 1000;
    (state.nightInformation ??= []).push({ id: action.id, recipientId: action.actorId, sourceRoleId: action.roleId, round: state.round, ...payload });
    log(`你获得的信息：${payload.text}`, '信息', action.actorId);
  }
  function prepareDemoInformation(action: NightAction) {
    if (PAIR_INFORMATION_ROLES.includes(action.roleId)) {
      action.targets = []; action.roleTargets = []; action.informationNone = false;
      if (pairChoice(action).allowNone && !pairChoice(action).eligibleRoles.length) { action.informationNone = true; return; }
      action.targets = [pairChoice(action).eligiblePlayers[0][0] ?? '', ''];
      action.targets[1] = pairChoice(action).eligiblePlayers[1][0] ?? '';
      action.roleTargets = pairChoice(action).eligibleRoles.slice(0, 1);
    } else if (ANSWER_INFORMATION_ROLES.includes(action.roleId)) action.answerId = answerChoice(action).options.find(option => option.enabled)?.id;
  }
  function resolve(action: NightAction, command: Command) {
    const actor = seat(action.actorId); requireThat(actor);
    if (action.setup === 'redHerring') {
      requireThat(answerChoice(action).ready, '请选择范围内的干扰项玩家');
      (state.redHerrings ??= {})[action.actorId] = action.answerId!;
      log(`已为${actor.name}设置占卜师干扰项：${seat(action.answerId)?.name}。`, '设置', 'storyteller');
      complete(action); return;
    }
    if (PAIR_INFORMATION_ROLES.includes(action.roleId)) {
      requireThat(pairChoice(action).ready, '请选择两名不同玩家和一个可选角色');
      if (action.informationNone) { deliverInformation(action, { playerIds: [], empty: true, text: '没有外来者在场。' }); return; }
      const first = seat(action.targets[0])!; const second = seat(action.targets[1])!;
      deliverInformation(action, { playerIds: [first.id, second.id], roleId: action.roleTargets[0]!, text: `${first.number}号 ${first.name} 和 ${second.number}号 ${second.name} 中有一人是${roleById(action.roleTargets[0])!.name}。` }); return;
    }
    if (ANSWER_INFORMATION_ROLES.includes(action.roleId)) {
      const choice = answerChoice(action); requireThat(choice.ready, '请先选择范围内的答案');
      if (choice.kind === 'number') deliverInformation(action, { playerIds: [], value: Number(action.answerId), text: `邪恶邻居数量：${action.answerId}。` });
      else if (choice.kind === 'boolean') deliverInformation(action, { playerIds: [...action.targets], value: action.answerId === 'yes', text: `${action.answerId === 'yes' ? '是' : '否'}，你选择的两名玩家中${action.answerId === 'yes' ? '有' : '没有'}被视为恶魔的玩家。` });
      else if (action.answerId === 'none') deliverInformation(action, { playerIds: [], empty: true, text: '今天没有玩家死于处决。' });
      else deliverInformation(action, { playerIds: [], roleId: action.answerId, text: `今天死于处决的玩家角色是${roleById(action.answerId)!.name}。` });
      return;
    }
    action.canAdjust = actor.drunk || actor.poisoned;
    const recognition = demoRecognition(action.roleId, state.seats);
    if (recognition || action.roleId === '__bluffs') {
      if (action.roleId === '__bluffs') requireThat(validateSelection(action.roleTargets, action.eligibleRoles, 3, 3), '请选择三个伪装角色');
      const recipientIds = recognition?.recipientIds ?? state.seats.filter(item => roleById(item.trueRole)?.category === 'demon').map(item => item.id);
      const text = recognition?.text ?? `伪装角色：${action.roleTargets.map(id => roleById(id)?.name).join('、')}。`;
      for (const recipientId of recipientIds) {
        (state.nightInformation ??= []).push({ id: `${action.id}:${recipientId}`, recipientId, sourceRoleId: action.roleId, sourceLabel: nightActionName(action), round: state.round, playerIds: recognition?.playerIds ?? [], ...(action.roleId === '__bluffs' ? { roleIds: [...action.roleTargets] } : {}), text });
        log(`你获得的信息：${text}`, '信息', recipientId);
      }
      log(`已发送${nightActionName(action)}，收件人：${recipientIds.map(id => seat(id)?.name).join('、')}；${text}`, '信息', 'storyteller');
      complete(action); return;
    }
    const role = roleById(action.roleId); requireThat(role);
    if (role.limit) actor.uses++;
    if (action.roleId === 'Spy') {
      action.stage = 'information'; action.deadline = Date.now() + state.times.night * 1000;
      state.spyGrimoire = { recipientId: actor.id, view: {
        actionId: action.id, expiresAt: action.deadline,
        seats: state.seats.map(item => ({ id: item.id, number: item.number, playerId: item.playerId, name: item.name, avatar: item.avatar, online: item.online, alive: item.alive, deadVoteUsed: item.deadVoteUsed })),
        secretSeats: state.seats.map(secretSeat),
      } };
      log('说书人已批准你限时查看魔典，全局日志已同步本轮记录。', '信息', actor.id);
      const prior = state.spyReports?.[actor.id]?.logs ?? [];
      const granted = state.logs.filter(item => [`第 ${state.round} 夜`, `第 ${state.round} 天`].includes(item.phase)).map(cleanLog);
      (state.spyReports ??= {})[actor.id] = { round: state.round, logs: [...new Map([...prior, ...granted].map(item => [item.id, item])).values()] };
      return;
    }
    if (action.mode === 'M1' || action.mode === 'M2' || action.mode === 'M5' || action.roleId === 'Seamstress') {
      action.result = action.canAdjust && command.text?.trim() ? command.text.trim() : information(action);
      action.stage = 'information'; action.deadline = Date.now() + state.times.night * 1000;
      log(`你获得的信息：${action.result}`, '信息', actor.id);
      if (action.roleId === 'Gambler' && !actor.drunk && !actor.poisoned && seat(action.targets[0])?.trueRole !== action.roleTargets[0]) { kill(actor, '赌徒猜测错误'); checkWinner(); }
      return;
    }
    const effective = command.yes !== false && !actor.drunk && !actor.poisoned;
    if (effective) {
      for (const id of action.targets) {
        const target = seat(id); if (!target) continue;
        if (role.category === 'demon' || role.id === 'Assassin' || role.id === 'Godfather') {
          if (role.id === 'Imp' && target.id === actor.id) {
            const successor = seat(command.id) ?? state.seats.find(item => item.alive && roleById(item.trueRole)?.category === 'minion');
            if (successor) { successor.trueRole = 'Imp'; successor.perceivedRole = 'Imp'; log('你的角色已变为小恶魔。', '角色', successor.id); }
          }
          if ((!target.protected && (target.trueRole !== 'Soldier' || target.drunk || target.poisoned)) || role.id === 'Assassin') kill(target, `${role.name}的能力`);
        } else if (role.id === 'Poisoner') target.poisoned = true;
        else if (role.id === 'Monk' || role.id === 'Innkeeper' || role.id === 'Devilsadvocate') target.protected = true;
        else if (role.id === 'Professor' && roleById(target.trueRole)?.category === 'townsfolk') { target.alive = true; log(`${target.name}复活了。`, '复活', 'storyteller'); }
        else if (role.id === 'Cerenovus') target.madness = `证明自己是${roleById(action.roleTargets[0])?.name}`;
        else if (role.id === 'Pithag' && action.roleTargets[0]) { target.trueRole = action.roleTargets[0]; target.perceivedRole = action.roleTargets[0]; log(`你的角色变为${roleById(target.trueRole)?.name}。`, '角色', target.id); }
        else if (role.id === 'Sailor') target.drunk = true;
      }
      if (action.mode === 'M7' && action.roleTargets[0]) {
        actor.abilityRole = action.roleTargets[0]; state.seats.filter(item => item.id !== actor.id && item.trueRole === actor.abilityRole).forEach(item => { item.drunk = true; });
      }
      if (role.id === 'Courtier') state.seats.filter(item => item.trueRole === action.roleTargets[0]).forEach(item => { item.drunk = true; });
    }
    log(`你使用了${role.name}能力${action.status === 'delegated' ? '（由说书人托管操作）' : ''}。`, '能力', actor.id);
    log(`${actor.name}使用${role.name}，目标：${action.targets.map(id => seat(id)?.name).join('、')}。${effective ? '已记录。' : '效果未生效。'}`, '技能', 'storyteller');
    complete(action); checkWinner();
  }
  function startVote(now: number) { requireThat(state.nomination && state.dayStage === 'debate'); state.dayStage = 'vote'; state.nomination.order = clockwiseOrder(state.seats.filter(item => item.playerId).map(item => item.id), state.nomination.targetId); state.nomination.cursor = 0; state.nomination.hands = {}; state.deadline = now + state.times.vote * 1000; }
  function finishSubmittedTargets() {
    if (state.phase !== 'night' || state.paused) return;
    for (let index = 0; index < state.queue.length; index++) {
      const action = current();
      if (!action || action.stage !== 'decision' || !DIRECT_TARGET_ROLES.includes(action.roleId)) break;
      if (!validateSelection(action.targets, action.eligiblePlayers, 1, 1)) { action.stage = 'choose'; action.targets = []; action.deadline = Date.now() + state.times.night * 1000; break; }
      resolve(action, { type: 'resolve', yes: true });
      if (state.phase !== 'night') break;
    }
  }
  function vote(command: Command, now: number, demo = false) {
    const nomination = state.nomination; requireThat(nomination && state.dayStage === 'vote');
    const voter = demo ? seat(command.voterId ?? nomination.order[nomination.cursor]) : self();
    requireThat(voter?.playerId && nomination.order.includes(voter.id), '请先入座后投票');
    requireThat(demo || room.viewer === 'player' && (!command.voterId || command.voterId === voter.id), '只能调整自己的举手状态');
    requireThat(!command.voteTargetId || command.voteTargetId === nomination.targetId, '提名已变化，请重新投票');
    requireThat(!Object.hasOwn(nomination.votes, voter.id), '你的投票已确认，不能再修改');
    requireThat(voter.id !== nomination.order[nomination.cursor] || !state.deadline || state.deadline > now, '本次投票窗口已结束');
    requireThat(!command.yes || acceptVote(voter.alive, voter.deadVoteUsed, true, !!command.useDeadVote).counted, '请确认使用尚未消耗的死亡票后再举手');
    (nomination.hands ??= {})[voter.id] = { raised: !!command.yes, useDeadVote: !!command.yes && !!command.useDeadVote };
  }
  function settleVote(now: number) {
    const nomination = state.nomination; requireThat(nomination && state.dayStage === 'vote');
    const voter = seat(nomination.order[nomination.cursor]); requireThat(voter);
    const hand = nomination.hands?.[voter.id];
    const result = acceptVote(voter.alive, voter.deadVoteUsed, !!hand?.raised, !!hand?.useDeadVote);
    nomination.votes[voter.id] = result.counted; if (result.consumed) voter.deadVoteUsed = true;
    nomination.cursor++;
    if (nomination.cursor >= nomination.order.length) {
      const total = Object.values(nomination.votes).filter(Boolean).length; state.results.push({ actorId: nomination.actorId, targetId: nomination.targetId, votes: total, ballots: { ...nomination.votes } });
      const candidate = executionCandidate(state.results, alive());
      log(`${seat(nomination.targetId)?.name}获得${total}票。${candidate === nomination.targetId ? '暂列处决候选，等待提名结束。' : total < Math.ceil(alive() / 2) ? '票数不足。' : '未成为唯一最高票候选。'}`, '投票');
      state.nomination = undefined; state.dayStage = state.results.length >= Math.ceil(alive() / 2) ? 'execution' : 'nominations'; state.deadline = state.dayStage === 'nominations' ? now + state.times.nomination * 1000 : undefined;
    } else state.deadline = now + state.times.vote * 1000;
  }
  function nominate(actorId: string | undefined, targetId: string | undefined) {
    requireThat(state.phase === 'day' && state.dayStage === 'nominations' && !state.nomination, '请在等待提名时操作');
    const actor = seat(actorId); const target = seat(targetId); requireThat(actor?.alive && target?.playerId, '只有存活玩家可发起提名');
    requireThat(!state.nominators.includes(actor.id), '你今天已发起过提名'); requireThat(!state.nominated.includes(target.id), '该玩家今天已被提名');
    requireThat(state.results.length < Math.ceil(alive() / 2), '今日提名次数已用尽');
    state.nominators.push(actor.id); state.nominated.push(target.id); state.nomination = { actorId: actor.id, targetId: target.id, order: [], cursor: 0, votes: {}, hands: {} }; state.dayStage = 'debate'; state.deadline = Date.now() + state.times.debate * 1000;
    log(`${actor.name}提名了${target.name}。`, '提名');
  }
  function nextDay() {
    requireThat(!current() && state.queue.every(item => ['done', 'skipped'].includes(item.status)), '请先完成全部夜晚行动');
    checkWinner(); if (state.phase === 'finished') return;
    state.phase = 'day'; state.dayStage = 'chat'; state.deadline = Date.now() + state.times.chat * 1000;
    state.seats.forEach(item => { item.publicAlive = item.alive; });
    state.results = []; state.nominated = []; state.nominators = []; state.nomination = undefined;
    const dead = state.seats.filter(item => item.deathAt === `第 ${state.round} 夜`); state.eventNotice = dead.length ? `昨夜，${dead.map(item => item.name).join('、')}死亡了。` : '昨夜，无人死亡。'; log(state.eventNotice, '黎明'); log('天亮了，进入公聊阶段。');
  }
  function secretSeat(item: PrivateSeat): SecretSeat { return { id: item.id, trueRole: item.trueRole, perceivedRole: item.perceivedRole, trueFaction: item.trueFaction, drunk: item.drunk, poisoned: item.poisoned, madness: item.madness, presetRole: item.presetRole, presetPerceivedRole: item.presetPerceivedRole }; }
  function cleanLog({ visibility, ...item }: PrivateLog): GameLog { return { ...item, public: visibility === 'public' }; }
  function project(): RoomSnapshot {
    const me = self(); const isHost = room.viewer === 'storyteller';
    const publicSeat = (item: PrivateSeat): Seat => ({ id: item.id, number: item.number, playerId: item.playerId, name: item.name, avatar: item.avatar, online: item.online, alive: state.phase === 'night' && !isHost && item.id !== me?.id ? item.publicAlive ?? true : item.alive, deadVoteUsed: item.deadVoteUsed, ...(state.phase === 'finished' ? { revealedRole: item.trueRole, revealedFaction: item.trueFaction, perceivedReveal: item.perceivedRole !== item.trueRole ? item.perceivedRole : undefined } : {}) });
    const visibleLog = (item: PrivateLog) => item.visibility === 'public' || isHost || item.visibility === me?.id || (state.phase === 'finished' && state.publishLogs);
    const action = current();
    const report = room.viewer === 'player' && me ? state.spyReports?.[me.id] : undefined;
    const grant = state.spyGrimoire;
    const canViewGrimoire = room.viewer === 'player' && grant?.recipientId === me?.id && state.phase === 'night' && action?.id === grant?.view.actionId && action?.stage === 'information' && !!action.deadline && action.deadline > (state.paused ? state.pauseAt ?? Date.now() : Date.now());
    let myAction: NightAction | undefined;
    if (action && action.actorId === me?.id && !action.roleId.startsWith('__') && !action.setup) {
      const { result, canAdjust: _canAdjust, grimoire, recognition: _recognition, informationChoice: _informationChoice, answerChoice: _answerChoice, answerId: _answerId, informationNone: _none, ...visibleAction } = action;
      myAction = { ...visibleAction, ...(action.stage === 'information' ? { result, ...(action.roleId !== 'Spy' ? { grimoire } : {}) } : {}) };
      if (PAIR_INFORMATION_ROLES.includes(action.roleId)) { myAction.eligiblePlayers = []; myAction.eligibleRoles = []; if (action.stage !== 'information') { myAction.targets = []; myAction.roleTargets = []; } }
    }
    // Reconstruct the object explicitly: no spreading private seats or the private State.
    const snapshot: GameSnapshot = {
      ...(canViewGrimoire && grant ? { grimoire: { ...structuredClone(grant.view), expiresAt: action!.deadline! } } : {}),
      ...(report ? { spyLogRound: report.round } : {}),
      nightInformation: (state.nightInformation ?? []).filter(info => info.recipientId === me?.id).map(({ recipientId: _recipient, ...info }) => structuredClone(info)),
      viewer: room.viewer, phase: state.phase, dayStage: state.dayStage, round: state.round, scriptId: state.scriptId,
      seats: state.seats.map(publicSeat), selfSeatId: me?.id, times: { ...state.times }, deadline: state.deadline, paused: state.paused, startedAt: state.startedAt,
      checklist: isHost ? checklist() : [], distribution: isHost ? counts() : undefined, godfather: state.godfather,
      myRole: me?.perceivedRole ? { roleId: me.perceivedRole, abilityRoleId: me.abilityRole, faction: factionFor(me.perceivedRole), remaining: roleById(me.perceivedRole)?.limit ? Math.max(0, (roleById(me.perceivedRole)?.limit ?? 0) - me.uses) : undefined, evilInfo: me.evilInfo } : undefined,
      myAction, ownLogs: state.logs.filter(item => item.visibility === me?.id).map(cleanLog).reverse(), logs: [...new Map([...state.logs.filter(visibleLog).map(cleanLog), ...(report?.logs ?? [])].map(item => [item.id, item])).values()].sort((a, b) => a.time - b.time),
      messages: state.messages.filter(message => message.channel === 'public' || isHost || message.channel.split('|').includes(room.profile.id)),
      nomination: state.nomination ? structuredClone(state.nomination) : undefined, voteResults: structuredClone(state.results), nominated: [...state.nominated], nominators: [...state.nominators], candidateId: executionCandidate(state.results, alive()),
      winner: state.winner, winnerReason: state.winnerReason, resultAt: state.resultAt, visitPending: state.decisions.some(item => item.kind === 'visit' && item.actorId === me?.id), usedDeclarations: state.declarationUses[me?.id ?? ''] ?? [], eventNotice: state.eventNotice,
    };
    if (!isHost) return snapshot;
    return { ...snapshot, viewer: 'storyteller', ...(state.phase === 'setup' ? { drunkRoleChoices: Object.fromEntries(state.seats.filter(item => item.presetRole === 'Drunk').map(item => [item.id, drunkRoleChoices()])) } : {}), secretSeats: state.seats.map(item => ({ id: item.id, trueRole: item.trueRole, perceivedRole: item.perceivedRole, trueFaction: item.trueFaction, drunk: item.drunk, poisoned: item.poisoned, madness: item.madness, presetRole: item.presetRole, presetPerceivedRole: item.presetPerceivedRole })), queue: state.queue.map(action => ({ ...structuredClone(action), ...(demoRecognition(action.roleId, state.seats) ? { recognition: demoRecognition(action.roleId, state.seats) } : {}), ...(PAIR_INFORMATION_ROLES.includes(action.roleId) && action.stage === 'decision' ? { informationChoice: pairChoice(action) } : {}), ...(ANSWER_INFORMATION_ROLES.includes(action.roleId) && action.stage === 'decision' ? { answerChoice: answerChoice(action) } : {}) })), decisions: structuredClone(state.decisions), publishLogs: state.publishLogs };
  }
  if (!restored) {
    if (room.mode === 'preview' && room.scenario !== 'setup') {
      state.scriptId = 'tb'; state.seats = Array.from({ length: 7 }, (_, i) => blankSeat(i)); fill();
      if (room.viewer === 'player') { state.seats[0]!.playerId = room.profile.id; state.seats[0]!.name = room.profile.displayName; state.seats[0]!.avatar = room.profile.avatar; }
      const previewRoles = ['Fortuneteller', 'Empath', 'Monk', 'Ravenkeeper', 'Slayer', 'Poisoner', 'Imp'];
      state.seats.forEach((item, i) => { item.presetRole = previewRoles[i]; }); assign(); state.round = 2;
      for (const item of state.seats.filter(item => item.perceivedRole === 'Fortuneteller')) (state.redHerrings ??= {})[item.id] = state.seats.find(target => target.playerId && target.trueFaction === 'good' && target.id !== item.id)!.id;
      if (room.scenario === 'night') { buildNight(); if (room.viewer === 'player') { const own = state.queue.find(item => item.actorId === self()?.id); if (own) { state.queue.forEach(item => { item.status = item === own ? 'active' : 'waiting'; }); own.deadline = Date.now() + state.times.night * 1000; } } }
      else { state.queue.forEach(item => { item.status = 'done'; }); nextDay(); }
    } else if (room.mode === 'joined') {
      state.scriptId = 'tb'; state.seats.slice(0, 3).forEach((item, i) => { item.playerId = `demo-${i}`; item.name = names[i]; });
    }
  }
  // v3 snapshots predating the structured information flow remain recoverable.
  if (restored) {
    for (const action of state.queue.filter(item => item.roleId === 'Spy')) {
      delete action.grimoire;
      if (action.stage === 'information' && !state.spyGrimoire) { action.stage = 'decision'; action.deadline = undefined; }
    }
    if (state.phase === 'night' && state.round === 1 && !state.queue.some(action => action.roleId.startsWith('__'))) {
      const minion = state.seats.find(item => roleById(item.trueRole)?.category === 'minion');
      const demon = state.seats.find(item => roleById(item.trueRole)?.category === 'demon');
      const additions = [...(minion ? [evilAction(minion.id, '__minions')] : []), ...(demon ? [evilAction(demon.id, '__demon'), evilAction(demon.id, '__bluffs')] : [])];
      if (additions.length) {
        const pending = current(); if (pending) { pending.status = 'waiting'; pending.deadline = undefined; }
        state.queue.unshift(...additions); activateNext();
      }
    }
    for (let index = 0; index < state.queue.length; index++) {
      const action = state.queue[index]!;
      if (action.roleId === '__demon' && action.roleCount === 3) {
        action.roleId = '__bluffs';
        action.eligibleRoles = evilAction(action.actorId, '__bluffs').eligibleRoles;
        if (!['done', 'skipped'].includes(action.status)) {
          action.roleTargets = action.roleTargets.filter(id => action.eligibleRoles.includes(id));
          if (action.roleTargets.length !== 3) action.stage = 'choose';
        }
        const recognition = evilAction(action.actorId, '__demon');
        if (['done', 'skipped'].includes(action.status)) { recognition.status = action.status; recognition.stage = 'complete'; }
        else if (['active', 'delegated'].includes(action.status)) { recognition.status = 'active'; action.status = 'waiting'; action.deadline = undefined; }
        state.queue.splice(index, 0, recognition); index++;
      }
    }
    const supported = [...PAIR_INFORMATION_ROLES, ...ANSWER_INFORMATION_ROLES];
    for (const action of state.queue) {
      if (action.stage === 'information' && action.result && supported.includes(action.roleId) && !state.nightInformation?.some(info => info.id === action.id)) {
        (state.nightInformation ??= []).push({ id: action.id, recipientId: action.actorId, sourceRoleId: action.roleId, round: state.round, playerIds: action.targets.filter(Boolean), roleId: action.roleTargets[0], text: action.result });
      }
    }
    if (state.phase === 'night') for (let index = 0; index < state.queue.length; index++) {
      const action = state.queue[index]!;
      if (action.roleId !== 'Fortuneteller' || action.setup || !['choose', 'decision'].includes(action.stage) || !['waiting', 'active', 'delegated'].includes(action.status) || state.redHerrings?.[action.actorId]) continue;
      if (state.queue.some(item => item.actorId === action.actorId && item.setup && ['waiting', 'active', 'delegated'].includes(item.status))) continue;
      const setupAction = redHerringSetup(action);
      if (['active', 'delegated'].includes(action.status)) { action.status = 'waiting'; action.deadline = undefined; setupAction.status = 'active'; }
      state.queue.splice(index, 0, setupAction); index++;
    }
  }
  finishSubmittedTargets();
  let snapshot = project();
  function publish() { snapshot = project(); try { storage?.setItem(storageKey, JSON.stringify(state)); } catch { /* Storage failures do not masquerade as a network save. */ } listeners.forEach(listener => listener()); }
  function dispatch(command: Command) {
    const now = command.now ?? Date.now();
    requireThat(state.phase !== 'finished' || ['chat', 'restart', 'publishLogs', 'tick'].includes(command.type), '本局已结束，游戏操作已冻结');
    if (['selectAnswer', 'selectInformation', 'offer', 'submitAction', 'resolve', 'demoResolve', 'ack', 'skip', 'demoNext', 'demoMode', 'dawn', 'demoDawn'].includes(command.type)) requireThat(state.phase === 'night', '此操作仅在夜晚可用');
    if (command.actionId) requireThat(command.actionId === current()?.id, '该行动已过期，请查看当前行动');
    if (['vote', 'demoVote', 'startVote', 'demoStartVote', 'nominate', 'demoNominate', 'endNominations', 'lastCall'].includes(command.type)) requireThat(state.phase === 'day', '此操作仅在白天可用');
    if (['offer', 'submitAction'].includes(command.type)) requireThat(!current()?.deadline || current()!.deadline! > now, '行动时间已结束，请等待说书人托管');
    if (command.type !== 'toggleConnection' && command.type !== 'chat' && command.type !== 'tick') requireThat(!state.paused, '说书人已断线，对局暂停中');
    const me = self();
    switch (command.type) {
      case 'script': host(); setup(); requireThat(scriptById(command.id ?? ''), '请选择有效剧本'); state.scriptId = command.id!; state.seats.forEach(item => { delete item.presetRole; delete item.presetPerceivedRole; }); break;
      case 'addSeat': host(); setup(); requireThat(state.seats.length < 15, '已达最大人数上限（15 人）'); state.seats.push({ ...blankSeat(state.seats.length), id: uid() }); break;
      case 'removeSeat': host(); setup(); requireThat(state.seats.length > 5, '已达最小人数下限（5 人）'); state.seats = state.seats.filter(item => item.id !== command.id).map((item, i) => ({ ...item, number: i + 1, presetRole: undefined, presetPerceivedRole: undefined })); break;
      case 'removePlayer': { host(); setup(); const target = seat(command.id); requireThat(target); target.playerId = undefined; target.name = undefined; break; }
      case 'sit': { setup(); requireThat(room.viewer === 'player', '观众不能落座'); requireThat(!me, '你已落座，请先离开当前座位'); const target = seat(command.id); requireThat(target && !target.playerId, '该座位已有人落座'); target.playerId = room.profile.id; target.name = room.profile.displayName; target.avatar = room.profile.avatar; log(`${target.name}坐在了${target.number}号座位。`, '入座'); break; }
      case 'stand': setup(); requireThat(me); me.playerId = undefined; me.name = undefined; break;
      case 'fill': setup(); fill(); break;
      case 'randomize': host(); setup(); randomize(); break;
      case 'preset': { host(); setup(); requireThat(state.scriptId, '请先选择剧本'); const target = seat(command.id); requireThat(target); if (command.text) { requireThat(scriptRoles().some(role => role.id === command.text), '角色不在当前剧本中'); requireThat(!state.seats.some(item => item.id !== target.id && item.presetRole === command.text), '角色已经分配'); } target.presetRole = command.text || undefined; clearInvalidPerceptions(); break; }
      case 'presetDrunkRole': { host(); setup(); const target = seat(command.id); requireThat(target?.presetRole === 'Drunk', '请先为此座位选择酒鬼'); requireThat(command.text && drunkRoleChoices().includes(command.text), '请选择范围内的不在场镇民角色'); target.presetPerceivedRole = command.text; break; }
      case 'godfather': host(); setup(); state.godfather = command.value === -1 ? -1 : 1; break;
      case 'time': { host(); requireThat(state.phase !== 'finished'); const field = TIME_FIELDS.find(item => item.key === command.key); requireThat(field && command.value !== undefined && command.value >= field.min && command.value <= field.max, '时间超出允许范围'); requireThat(state.phase === 'setup' || field.key === 'night' || (field.key === 'chat' && state.dayStage === 'chat') || (field.key === 'vote' && state.dayStage !== 'vote') || (['nomination', 'debate'].includes(field.key) && state.dayStage === 'chat'), '当前阶段不能调整此项'); state.times[field.key] = command.value; if (field.key === 'chat' && state.phase === 'day' && state.dayStage === 'chat') state.deadline = now + command.value * 1000; break; }
      case 'distribute': host(); setup(); assign(); break;
      case 'demoStart': setup(); requireThat(me || room.viewer !== 'player', '请先落座'); fill(); if (!state.scriptId) state.scriptId = 'tb'; randomize(); assign(); break;
      case 'offer': { const action = current(); requireThat(action && action.stage === 'offer'); requireThat(room.viewer === 'storyteller' || action.actorId === me?.id); if (command.yes) action.stage = 'choose'; else complete(action, true); break; }
      case 'submitAction': {
        const action = current(); requireThat(action && action.stage === 'choose');
        requireThat(room.viewer === 'storyteller' || action.actorId === me?.id);
        if (action.roleId === 'Fortuneteller') requireThat(room.viewer === 'storyteller' ? action.status === 'delegated' : room.viewer === 'player' && action.actorId === me?.id && action.status !== 'delegated', '请由占卜师玩家选择两名玩家；超时后由说书人托管');
        requireThat(validateSelection(command.ids ?? [], action.eligiblePlayers, action.targetCount, action.targetCount) && validateSelection(command.roleIds ?? [], action.eligibleRoles, action.roleCount, action.roleCount), '请完成全部选择');
        action.targets = command.ids ?? []; action.roleTargets = command.roleIds ?? []; action.stage = 'decision'; action.deadline = undefined; action.result = information(action);
        if (DIRECT_TARGET_ROLES.includes(action.roleId)) resolve(action, { type: 'resolve', yes: true }); break;
      }
      case 'selectInformation': {
        host(); const action = current(); requireThat(action && PAIR_INFORMATION_ROLES.includes(action.roleId) && action.stage === 'decision');
        const choice = pairChoice(action);
        if (command.key === 'none') { requireThat(choice.allowNone || command.yes === false); action.informationNone = !!command.yes; if (command.yes) { action.targets = []; action.roleTargets = []; } break; }
        const slot = command.key === 'player1' ? 0 : command.key === 'player2' ? 1 : command.key === 'role' ? 2 : -1;
        requireThat(slot >= 0 && command.id !== undefined);
        const allowed = slot === 2 ? choice.eligibleRoles : choice.eligiblePlayers[slot as 0 | 1];
        requireThat(!command.id || allowed.includes(command.id), '此选项不可选择，请重新选择');
        action.informationNone = false;
        if (slot === 2) action.roleTargets = command.id ? [command.id] : [];
        else { action.targets = [choice.players[0] ?? '', choice.players[1] ?? '']; action.targets[slot] = command.id; }
        break;
      }
      case 'selectAnswer': { host(); const action = current(); requireThat(action && ANSWER_INFORMATION_ROLES.includes(action.roleId) && action.stage === 'decision'); const choice = answerChoice(action); requireThat(command.id !== undefined && (!command.id || choice.options.some(option => option.enabled && option.id === command.id)), '此答案不可选择'); action.answerId = command.id || undefined; break; }
      case 'resolve': host(); { const action = current(); requireThat(action?.stage === 'decision'); resolve(action, command); break; }
      case 'demoResolve': { const action = current(); requireThat(action?.stage === 'decision'); if (action.roleId === 'Spy') host(); prepareDemoInformation(action); resolve(action, { ...command, yes: true }); break; }
      case 'ack': { const action = current(); requireThat(action?.stage === 'information'); requireThat(room.viewer === 'storyteller' || action.actorId === me?.id); complete(action); break; }
      case 'skip': host(); { const action = current(); requireThat(action); requireThat(!action.setup, '请先完成占卜师干扰项设置'); complete(action, true); break; }
      case 'demoNext': { requireThat(state.phase === 'night'); const action = current(); requireThat(action); if (action.setup) { prepareDemoInformation(action); resolve(action, { type: 'resolve' }); } else if (action.roleId.startsWith('__')) { action.roleTargets = action.eligibleRoles.slice(0, action.roleCount); resolve(action, { type: 'resolve' }); } else { if (action.actorId === me?.id) throw new Error('请先完成你当前的行动'); complete(action, true); } break; }
      case 'demoMode': {
        requireThat(me && room.viewer === 'player');
        const examples: Record<string, string> = { Monk: 'Monk', Butler: 'Butler', Poisoner: 'Poisoner', Washerwoman: 'Washerwoman', Librarian: 'Librarian', Investigator: 'Investigator', Empath: 'Empath', Fortuneteller: 'Fortuneteller', Undertaker: 'Undertaker', M1: 'Empath', M2: 'Fortuneteller', M3: 'Monk', M4: 'Courtier', M5: 'Ravenkeeper', M6: 'Spy', M7: 'Philosopher' };
        const selectedRole = examples[command.id ?? '']; requireThat(selectedRole);
        if (selectedRole === 'Fortuneteller' && !state.redHerrings?.[me.id]) (state.redHerrings ??= {})[me.id] = state.seats.find(item => item.playerId && item.trueFaction === 'good' && item.id !== me.id)!.id;
        const example = makeAction({ ...me, perceivedRole: selectedRole, abilityRole: selectedRole, uses: 0 }, command.id === 'M5' ? '死亡触发演示' : '交互演示'); requireThat(example);
        state.queue.forEach(item => { if (item.status === 'active' || item.status === 'delegated') item.status = 'skipped'; });
        example.status = 'active'; example.deadline = ['offer', 'choose'].includes(example.stage) ? now + state.times.night * 1000 : undefined; example.result = information(example); example.canAdjust = me.drunk || me.poisoned;
        state.queue.unshift(example); break;
      }
      case 'dawn': host(); nextDay(); break;
      case 'demoDawn': requireThat(state.phase === 'night'); state.queue.forEach(item => { item.status = 'skipped'; }); nextDay(); break;
      case 'nominations': host(); requireThat(state.phase === 'day' && state.dayStage === 'chat'); state.dayStage = 'nominations'; state.deadline = now + state.times.nomination * 1000; log('进入提名阶段。'); break;
      case 'demoNominations': requireThat(state.phase === 'day' && state.dayStage === 'chat'); state.dayStage = 'nominations'; state.deadline = now + state.times.nomination * 1000; break;
      case 'extend': host(); requireThat(state.dayStage === 'chat' && state.phase === 'day'); state.deadline = Math.max(now, state.deadline ?? now) + 60000; break;
      case 'nominate': nominate(me?.id, command.id); break;
      case 'demoNominate': nominate(command.actorId ?? state.seats.find(item => item.alive && !state.nominators.includes(item.id))?.id, command.id); break;
      case 'startVote': host(); startVote(now); break;
      case 'demoStartVote': startVote(now); break;
      case 'vote': vote(command, now); break;
      case 'demoVote': vote(command, now, true); break;
      case 'endNominations': host(); requireThat(state.dayStage === 'nominations'); state.dayStage = 'execution'; state.deadline = undefined; break;
      case 'lastCall': host(); requireThat(state.dayStage === 'nominations'); state.deadline = now + 3000; log('最后一次提名，剩余 3 秒。'); break;
      case 'execute': { host(); requireThat(state.phase === 'day' && state.dayStage === 'execution'); const target = seat(executionCandidate(state.results, alive()) ?? undefined); if (target) { log(`${target.name}被处决。`, '处决'); if (command.yes && target.alive) { state.execution = { round: state.round, roleId: target.trueRole! }; kill(target, '死于处决', true); } else log(`${target.name}被处决但未死亡。`, '处决'); } else log('今日无人被处决。', '处决'); state.dayStage = 'complete'; checkWinner(!!target && command.yes === true && target.trueRole === 'Saint'); break; }
      case 'night': host(); requireThat(state.phase === 'day' && state.dayStage === 'complete', '请先完成处决结算'); state.phase = 'night'; state.round++; buildNight(); log('夜幕降临。'); break;
      case 'declare': { requireThat(state.phase === 'day' && me?.alive, '请在白天存活时声明'); const role = roleById(command.id); requireThat(role?.declaration && scriptRoles().some(item => item.id === role.id)); const uses = state.declarationUses[me.id] ?? []; requireThat(!role.limit || !uses.includes(role.id), '该声明次数已使用'); requireThat(role.id !== 'Juggler' || state.round === 1, '杂耍仅限首个白天'); if (role.limit) uses.push(role.id); state.declarationUses[me.id] = uses; log(`${me.name}声明了${role.name}的能力${command.text ? `：“${command.text}”` : ''}。`, '声明'); log('你已公开声明。', '声明', me.id); state.decisions.push({ id: uid(), kind: 'declaration', actorId: me.id, roleId: role.id, text: command.text ?? '', targetIds: command.ids ?? [], matches: me.trueRole === role.id }); break; }
      case 'visit': { requireThat(state.phase === 'day' && me?.alive); const role = roleById(me.perceivedRole); requireThat(role?.visit, '此角色没有拜访能力'); requireThat(state.visits[me.id] !== state.round && (!role.limit || me.uses < role.limit), '本次拜访机会已使用'); requireThat(role.id !== 'Artist' || command.text?.trim(), '请输入是非问题'); state.visits[me.id] = state.round; if (role.limit) me.uses++; state.decisions.push({ id: uid(), kind: 'visit', actorId: me.id, roleId: role.id, text: command.text ?? '请求拜访说书人', targetIds: [] }); break; }
      case 'reply': { host(); const decision = state.decisions.find(item => item.id === command.id); requireThat(decision); if (decision.kind === 'visit') { requireThat(command.text?.trim(), '请填写回复'); log(`说书人的回复：${command.text}${command.text2 ? `；${command.text2}` : ''}`, '信息', decision.actorId); } else if (decision.kind === 'declaration' && decision.matches && command.yes) { const actor = seat(decision.actorId); if (!actor?.drunk && !actor?.poisoned && decision.roleId === 'Slayer') { const target = seat(decision.targetIds[0]); if (target && roleById(target.trueRole)?.category === 'demon') kill(target, '猎手声明'); checkWinner(); } } state.decisions = state.decisions.filter(item => item.id !== command.id); break; }
      case 'privateInfo': host(); requireThat(command.id && command.text?.trim()); log(`说书人向你发送信息：${command.text}`, '信息', command.id); break;
      case 'changeState': { host(); requireThat(state.phase !== 'setup' && state.phase !== 'finished'); const target = seat(command.id); requireThat(target); if (command.key === 'alive') { if (target.alive) kill(target, command.text || '说书人裁定'); else { target.alive = true; log(`${target.name}复活了。`, '复活'); } } else if (command.key === 'drunk') target.drunk = !target.drunk; else if (command.key === 'poisoned') target.poisoned = !target.poisoned; else if (command.key === 'madness') { if (command.yes) kill(target, '疯狂裁定'); delete target.madness; } log(`${target.name}状态已调整。`, '状态', 'storyteller'); checkWinner(); break; }
      case 'chat': { const text = command.text?.trim(); requireThat(text, '请输入消息'); requireThat(text.length <= 2000, '消息不能超过 2000 字'); const channel = command.id ?? 'public'; requireThat(channel === 'public' || room.viewer === 'storyteller' || channel.split('|').includes(room.profile.id), '无权访问此频道'); if (channel !== 'public' && !state.messages.some(item => item.channel === channel)) log(`${room.profile.displayName}发起了私聊。`, '私聊'); state.messages.push({ id: uid(), senderId: room.profile.id, senderName: room.profile.displayName, channel, text, time: now }); break; }
      case 'forceFinish': host(); requireThat(state.phase !== 'setup' && state.phase !== 'finished'); finish(command.faction ?? 'good', command.text?.trim() || '说书人手动结束本地演示'); break;
      case 'publishLogs': host(); requireThat(state.phase === 'finished'); state.publishLogs = !!command.yes; break;
      case 'restart': { host(); requireThat(state.phase === 'finished'); const seats = state.seats.map((item, i) => ({ ...blankSeat(i), id: item.id, playerId: item.playerId, name: item.name, avatar: item.avatar })); state = { ...initial(), seats }; log('说书人发起了新一局游戏。'); break; }
      case 'toggleConnection': { if (!state.paused) { state.paused = true; state.pauseAt = now; } else { const shift = now - (state.pauseAt ?? now); state.paused = false; if (state.deadline) state.deadline += shift; const action = current(); if (action?.deadline) action.deadline += shift; state.pauseAt = undefined; } break; }
      case 'tick': {
        if (state.paused || state.phase === 'finished' || state.phase === 'setup') return;
        const action = current();
        if (state.phase === 'night' && action?.deadline && action.deadline <= now) { action.deadline = undefined; if (action.stage === 'offer') complete(action, true); else if (action.stage === 'information') complete(action); else { action.status = 'delegated'; log(`${seat(action.actorId)?.name}行动超时，已转入托管。`, '托管', 'storyteller'); } }
        else if (state.phase === 'day' && state.deadline && state.deadline <= now) { state.deadline = undefined; if (state.dayStage === 'chat') { state.dayStage = 'nominations'; state.deadline = now + state.times.nomination * 1000; log('进入提名阶段。'); } else if (state.dayStage === 'debate') startVote(now); else if (state.dayStage === 'vote') settleVote(now); else if (state.dayStage === 'nominations') state.dayStage = 'execution'; }
        else return; break;
      }
      default: throw new Error('未知操作');
    }
    finishSubmittedTargets();
    publish();
  }
  publish();
  return { getSnapshot: () => snapshot, dispatch, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, clear: () => { storage?.removeItem(storageKey); } };
}
