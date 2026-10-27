import type { RoomEntry } from '../../shared/types';
import type { ChatMessage, Command, DayStage, Faction, GameAdapter, GameLog, GameSnapshot, NightAction, Nomination, Phase, RoomSnapshot, Seat, SecretSeat, SpecialDecision, VoteResult } from './model';
import { ROLES, roleById, scriptById, TIME_FIELDS } from './catalog';
import { acceptVote, baseDistribution, clockwiseOrder, detectWinner, executionCandidate, validateSelection } from './rules';
import type { Category, Distribution } from './rules';

// Deliberately local simulation. Private state never leaves this adapter through a player DTO.
interface PrivateSeat extends Seat, SecretSeat { abilityRole?: string; uses: number; protected: boolean; deathAt?: string; publicAlive?: boolean; evilInfo?: string[] }
interface PrivateLog extends GameLog { visibility: 'public' | 'storyteller' | string }
interface State {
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
const initial = (): State => ({ version: 3, phase: 'setup', dayStage: 'chat', round: 1, scriptId: '', seats: Array.from({ length: 5 }, (_, i) => blankSeat(i)), times: { night: 45, chat: 300, nomination: 30, debate: 60, vote: 10 }, paused: false, startedAt: Date.now(), queue: [], logs: [], messages: [], decisions: [], results: [], nominated: [], nominators: [], godfather: 1, publishLogs: false, declarationUses: {}, visits: {} });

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
      { text: '角色分配符合剧本比例', done: (Object.keys(target) as Category[]).every(key => allocated[key] === target[key]) },
    ];
  }
  function fill() {
    state.seats.forEach((item, i) => { if (!item.playerId) { item.playerId = `demo-${i + 1}`; item.name = names[i % names.length]; item.online = true; } });
    log('演示玩家已落座，等待说书人分配角色。', '入座');
  }
  function randomize() {
    requireThat(state.scriptId, '请先选择剧本');
    state.seats.forEach(item => { delete item.presetRole; });
    // Pick minions/demons first, so setup modifiers are included in target counts.
    const shuffled = [...scriptRoles()].sort(() => Math.random() - .5);
    const base = baseDistribution(state.seats.length);
    const picked = shuffled.filter(item => item.category === 'minion').slice(0, base.minion).concat(shuffled.filter(item => item.category === 'demon').slice(0, base.demon));
    picked.forEach((item, index) => { state.seats[index]!.presetRole = item.id; });
    const target = counts().target;
    picked.push(...shuffled.filter(item => item.category === 'outsider').slice(0, target.outsider), ...shuffled.filter(item => item.category === 'townsfolk').slice(0, target.townsfolk));
    requireThat(picked.length === state.seats.length, '当前剧本角色池不足，请调整配置');
    picked.sort(() => Math.random() - .5).forEach((item, i) => { state.seats[i]!.presetRole = item.id; });
    log('说书人完成了角色预设。', '配置', 'storyteller');
  }
  function assign() {
    const error = checklist().find(item => !item.done); requireThat(!error, error?.text ?? '配置未完成');
    const used = state.seats.map(item => item.presetRole);
    state.seats.forEach(item => {
      item.trueRole = item.presetRole; item.trueFaction = factionFor(item.trueRole); item.perceivedRole = item.trueRole;
      item.drunk = item.trueRole === 'Drunk'; item.poisoned = false; item.alive = true; item.deadVoteUsed = false; item.uses = 0;
      if (item.trueRole === 'Drunk') item.perceivedRole = scriptRoles().find(role => role.category === 'townsfolk' && !used.includes(role.id))?.id ?? 'Chef';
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
  function buildNight() {
    state.deadline = undefined; state.queue = []; state.seats.forEach(item => { item.protected = false; });
    if (state.round === 1 && state.seats.length >= 7) {
      const minion = state.seats.find(item => roleById(item.trueRole)?.category === 'minion');
      const demon = state.seats.find(item => roleById(item.trueRole)?.category === 'demon');
      if (minion) state.queue.push({ id: uid(), actorId: minion.id, roleId: '__minions', mode: 'M1', stage: 'decision', status: 'waiting', targets: [], roleTargets: [], targetCount: 0, roleCount: 0, eligiblePlayers: [], eligibleRoles: [] });
      if (demon) state.queue.push({ id: uid(), actorId: demon.id, roleId: '__demon', mode: 'M3', stage: 'choose', status: 'waiting', targets: [], roleTargets: [], targetCount: 0, roleCount: 3, eligiblePlayers: [], eligibleRoles: scriptRoles().filter(role => (role.category === 'townsfolk' || role.category === 'outsider') && !state.seats.some(item => item.trueRole === role.id)).map(role => role.id) });
    }
    const actions = state.seats.filter(item => item.alive).map(item => makeAction(item)).filter((item): item is NightAction => !!item);
    actions.sort((a, b) => (state.round === 1 ? roleById(a.roleId)?.first ?? 0 : roleById(a.roleId)?.other ?? 0) - (state.round === 1 ? roleById(b.roleId)?.first ?? 0 : roleById(b.roleId)?.other ?? 0));
    state.queue.push(...actions); activateNext();
  }
  function activateNext() {
    const next = state.queue.find(item => item.status === 'waiting'); if (!next) return;
    if (!seat(next.actorId)?.alive && !next.trigger) { next.status = 'skipped'; activateNext(); return; }
    next.status = 'active'; next.deadline = ['offer', 'choose'].includes(next.stage) ? Date.now() + state.times.night * 1000 : undefined;
    next.result = information(next); next.canAdjust = !!(seat(next.actorId)?.drunk || seat(next.actorId)?.poisoned);
  }
  function complete(action: NightAction, skipped = false) { action.stage = 'complete'; action.status = skipped ? 'skipped' : 'done'; action.deadline = undefined; activateNext(); }
  function information(action: NightAction): string {
    const actor = seat(action.actorId);
    if (action.roleId === '__minions') return `爪牙：${state.seats.filter(item => roleById(item.trueRole)?.category === 'minion').map(item => `${item.number}号 ${item.name}（${roleById(item.trueRole)?.name}）`).join('、')}；恶魔：${state.seats.filter(item => roleById(item.trueRole)?.category === 'demon').map(item => `${item.number}号 ${item.name}`).join('、')}`;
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
  function resolve(action: NightAction, command: Command) {
    const actor = seat(action.actorId); requireThat(actor);
    action.canAdjust = actor.drunk || actor.poisoned;
    if (action.roleId === '__minions') {
      const info = information(action); state.seats.filter(item => roleById(item.trueRole)?.category === 'minion').forEach(item => { item.evilInfo = [info]; }); complete(action); return;
    }
    if (action.roleId === '__demon') { actor.evilInfo = [`你的爪牙：${state.seats.filter(item => roleById(item.trueRole)?.category === 'minion').map(item => `${item.number}号 ${item.name}`).join('、')}`, `伪装建议：${action.roleTargets.map(id => roleById(id)?.name).join('、')}`]; complete(action); return; }
    const role = roleById(action.roleId); requireThat(role);
    if (role.limit) actor.uses++;
    if (action.mode === 'M6') {
      action.grimoire = state.seats.map(item => ({ seat: item.number, name: item.name ?? '', role: roleById(item.trueRole)?.name ?? '', faction: item.trueFaction, states: [item.alive ? '存活' : '死亡', ...(item.drunk ? ['醉酒'] : []), ...(item.poisoned ? ['中毒'] : [])] })); action.stage = 'information'; log(`你查看了魔典：${action.grimoire.map(item => `${item.seat}号 ${item.name} · ${item.role} · ${item.faction === 'good' ? '善良' : '邪恶'} · ${item.states.join('/')}`).join('；')}`, '信息', actor.id); return;
    }
    if (action.mode === 'M1' || action.mode === 'M2' || action.mode === 'M5' || action.roleId === 'Seamstress') {
      action.result = action.canAdjust && command.text?.trim() ? command.text.trim() : information(action);
      action.stage = 'information'; action.deadline = Date.now() + state.times.night * 1000;
      log(`你获得的信息：${action.result}`, '信息', actor.id);
      if (action.roleId === 'Gambler' && !actor.drunk && !actor.poisoned && seat(action.targets[0])?.trueRole !== action.roleTargets[0]) { kill(actor, '赌徒猜测错误'); checkWinner(); }
      return;
    }
    if (command.yes !== false && !actor.drunk && !actor.poisoned) {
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
    log(`${actor.name}使用${role.name}，目标：${action.targets.map(id => seat(id)?.name).join('、')}。${actor.drunk || actor.poisoned || command.yes === false ? '效果未生效。' : '已裁定。'}`, '技能', 'storyteller');
    complete(action); checkWinner();
  }
  function startVote() { requireThat(state.nomination && state.dayStage === 'debate'); state.dayStage = 'vote'; state.nomination.order = clockwiseOrder(state.seats.filter(item => item.playerId).map(item => item.id), state.nomination.targetId); state.nomination.cursor = 0; state.deadline = Date.now() + state.times.vote * 1000; }
  function vote(command: Command, demo = false) {
    const nomination = state.nomination; requireThat(nomination && state.dayStage === 'vote');
    const voter = seat(nomination.order[nomination.cursor]); requireThat(voter);
    requireThat(!command.voterId || command.voterId === voter.id, '该投票请求已过期，请查看当前投票人');
    requireThat(!command.voteTargetId || command.voteTargetId === nomination.targetId, '提名已变化，请重新投票');
    requireThat(demo || voter.playerId === room.profile.id, '尚未轮到你投票');
    const result = acceptVote(voter.alive, voter.deadVoteUsed, !!command.yes, !!command.useDeadVote);
    nomination.votes[voter.id] = result.counted; if (result.consumed) voter.deadVoteUsed = true;
    nomination.cursor++;
    if (nomination.cursor >= nomination.order.length) {
      const total = Object.values(nomination.votes).filter(Boolean).length; state.results.push({ targetId: nomination.targetId, votes: total });
      const candidate = executionCandidate(state.results, alive());
      log(`${seat(nomination.targetId)?.name}获得${total}票。${candidate === nomination.targetId ? '暂列处决候选，等待提名结束。' : total < Math.ceil(alive() / 2) ? '票数不足。' : '未成为唯一最高票候选。'}`, '投票');
      state.nomination = undefined; state.dayStage = state.results.length >= Math.ceil(alive() / 2) ? 'execution' : 'nominations'; state.deadline = state.dayStage === 'nominations' ? Date.now() + state.times.nomination * 1000 : undefined;
    } else state.deadline = Date.now() + (seat(nomination.order[nomination.cursor])?.online ? state.times.vote : 10) * 1000;
  }
  function nominate(actorId: string | undefined, targetId: string | undefined) {
    requireThat(state.phase === 'day' && state.dayStage === 'nominations' && !state.nomination, '请在等待提名时操作');
    const actor = seat(actorId); const target = seat(targetId); requireThat(actor?.alive && target?.playerId, '只有存活玩家可发起提名');
    requireThat(!state.nominators.includes(actor.id), '你今天已发起过提名'); requireThat(!state.nominated.includes(target.id), '该玩家今天已被提名');
    requireThat(state.results.length < Math.ceil(alive() / 2), '今日提名次数已用尽');
    state.nominators.push(actor.id); state.nominated.push(target.id); state.nomination = { actorId: actor.id, targetId: target.id, order: [], cursor: 0, votes: {} }; state.dayStage = 'debate'; state.deadline = Date.now() + state.times.debate * 1000;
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
  function project(): RoomSnapshot {
    const me = self(); const isHost = room.viewer === 'storyteller';
    const publicSeat = (item: PrivateSeat): Seat => ({ id: item.id, number: item.number, playerId: item.playerId, name: item.name, avatar: item.avatar, online: item.online, alive: state.phase === 'night' && !isHost && item.id !== me?.id ? item.publicAlive ?? true : item.alive, deadVoteUsed: item.deadVoteUsed, ...(state.phase === 'finished' ? { revealedRole: item.trueRole, revealedFaction: item.trueFaction, perceivedReveal: item.perceivedRole !== item.trueRole ? item.perceivedRole : undefined } : {}) });
    const visibleLog = (item: PrivateLog) => item.visibility === 'public' || isHost || item.visibility === me?.id || (state.phase === 'finished' && state.publishLogs);
    const cleanLog = ({ visibility, ...item }: PrivateLog): GameLog => ({ ...item, public: visibility === 'public' });
    const action = current();
    let myAction: NightAction | undefined;
    if (action && action.actorId === me?.id && !action.roleId.startsWith('__')) {
      const { result, canAdjust: _canAdjust, grimoire, ...visibleAction } = action;
      myAction = { ...visibleAction, ...(action.stage === 'information' ? { result, grimoire } : {}) };
    }
    // Reconstruct the object explicitly: no spreading private seats or the private State.
    const snapshot: GameSnapshot = {
      viewer: room.viewer, phase: state.phase, dayStage: state.dayStage, round: state.round, scriptId: state.scriptId,
      seats: state.seats.map(publicSeat), selfSeatId: me?.id, times: { ...state.times }, deadline: state.deadline, paused: state.paused, startedAt: state.startedAt,
      checklist: isHost ? checklist() : [], distribution: isHost ? counts() : undefined, godfather: state.godfather,
      myRole: me?.perceivedRole ? { roleId: me.perceivedRole, abilityRoleId: me.abilityRole, faction: factionFor(me.perceivedRole), remaining: roleById(me.perceivedRole)?.limit ? Math.max(0, (roleById(me.perceivedRole)?.limit ?? 0) - me.uses) : undefined, evilInfo: me.evilInfo } : undefined,
      myAction, ownLogs: state.logs.filter(item => item.visibility === me?.id).map(cleanLog).reverse(), logs: state.logs.filter(visibleLog).map(cleanLog),
      messages: state.messages.filter(message => message.channel === 'public' || isHost || message.channel.split('|').includes(room.profile.id)),
      nomination: state.nomination ? structuredClone(state.nomination) : undefined, voteResults: [...state.results], nominated: [...state.nominated], nominators: [...state.nominators], candidateId: executionCandidate(state.results, alive()),
      winner: state.winner, winnerReason: state.winnerReason, resultAt: state.resultAt, visitPending: state.decisions.some(item => item.kind === 'visit' && item.actorId === me?.id), usedDeclarations: state.declarationUses[me?.id ?? ''] ?? [], eventNotice: state.eventNotice,
    };
    if (!isHost) return snapshot;
    return { ...snapshot, viewer: 'storyteller', secretSeats: state.seats.map(item => ({ id: item.id, trueRole: item.trueRole, perceivedRole: item.perceivedRole, trueFaction: item.trueFaction, drunk: item.drunk, poisoned: item.poisoned, madness: item.madness, presetRole: item.presetRole })), queue: structuredClone(state.queue), decisions: structuredClone(state.decisions), publishLogs: state.publishLogs };
  }
  if (!restored) {
    if (room.mode === 'preview' && room.scenario !== 'setup') {
      state.scriptId = 'tb'; state.seats = Array.from({ length: 7 }, (_, i) => blankSeat(i)); fill();
      if (room.viewer === 'player') { state.seats[0]!.playerId = room.profile.id; state.seats[0]!.name = room.profile.displayName; state.seats[0]!.avatar = room.profile.avatar; }
      const previewRoles = ['Fortuneteller', 'Empath', 'Monk', 'Ravenkeeper', 'Slayer', 'Poisoner', 'Imp'];
      state.seats.forEach((item, i) => { item.presetRole = previewRoles[i]; }); assign(); state.round = 2;
      if (room.scenario === 'night') { buildNight(); if (room.viewer === 'player') { const own = state.queue.find(item => item.actorId === self()?.id); if (own) { state.queue.forEach(item => { item.status = item === own ? 'active' : 'waiting'; }); own.deadline = Date.now() + state.times.night * 1000; } } }
      else { state.queue.forEach(item => { item.status = 'done'; }); nextDay(); }
    } else if (room.mode === 'joined') {
      state.scriptId = 'tb'; state.seats.slice(0, 3).forEach((item, i) => { item.playerId = `demo-${i}`; item.name = names[i]; });
    }
  }
  let snapshot = project();
  function publish() { snapshot = project(); try { storage?.setItem(storageKey, JSON.stringify(state)); } catch { /* Storage failures do not masquerade as a network save. */ } listeners.forEach(listener => listener()); }
  function dispatch(command: Command) {
    const now = command.now ?? Date.now();
    requireThat(state.phase !== 'finished' || ['chat', 'restart', 'publishLogs', 'tick'].includes(command.type), '本局已结束，游戏操作已冻结');
    if (['offer', 'submitAction', 'resolve', 'demoResolve', 'ack', 'skip', 'demoNext', 'demoMode', 'dawn', 'demoDawn'].includes(command.type)) requireThat(state.phase === 'night', '此操作仅在夜晚可用');
    if (command.actionId) requireThat(command.actionId === current()?.id, '该行动已过期，请查看当前行动');
    if (['vote', 'demoVote', 'startVote', 'demoStartVote', 'nominate', 'demoNominate', 'endNominations', 'lastCall'].includes(command.type)) requireThat(state.phase === 'day', '此操作仅在白天可用');
    if (['offer', 'submitAction'].includes(command.type)) requireThat(!current()?.deadline || current()!.deadline! > now, '行动时间已结束，请等待说书人托管');
    if (['vote', 'demoVote'].includes(command.type)) requireThat(!state.deadline || state.deadline > now, '本次投票窗口已结束');
    if (command.type !== 'toggleConnection' && command.type !== 'chat' && command.type !== 'tick') requireThat(!state.paused, '说书人已断线，对局暂停中');
    const me = self();
    switch (command.type) {
      case 'script': host(); setup(); requireThat(scriptById(command.id ?? ''), '请选择有效剧本'); state.scriptId = command.id!; state.seats.forEach(item => { delete item.presetRole; }); break;
      case 'addSeat': host(); setup(); requireThat(state.seats.length < 15, '已达最大人数上限（15 人）'); state.seats.push({ ...blankSeat(state.seats.length), id: uid() }); state.seats.forEach(item => { delete item.presetRole; }); break;
      case 'removeSeat': host(); setup(); requireThat(state.seats.length > 5, '已达最小人数下限（5 人）'); state.seats = state.seats.filter(item => item.id !== command.id).map((item, i) => ({ ...item, number: i + 1, presetRole: undefined })); break;
      case 'removePlayer': { host(); setup(); const target = seat(command.id); requireThat(target); target.playerId = undefined; target.name = undefined; break; }
      case 'sit': { setup(); requireThat(room.viewer === 'player', '观众不能落座'); requireThat(!me, '你已落座，请先离开当前座位'); const target = seat(command.id); requireThat(target && !target.playerId, '该座位已有人落座'); target.playerId = room.profile.id; target.name = room.profile.displayName; target.avatar = room.profile.avatar; log(`${target.name}坐在了${target.number}号座位。`, '入座'); break; }
      case 'stand': setup(); requireThat(me); me.playerId = undefined; me.name = undefined; break;
      case 'fill': setup(); fill(); break;
      case 'randomize': host(); setup(); randomize(); break;
      case 'preset': { host(); setup(); requireThat(state.scriptId, '请先选择剧本'); const target = seat(command.id); requireThat(target); if (command.text) { requireThat(scriptRoles().some(role => role.id === command.text), '角色不在当前剧本中'); requireThat(!state.seats.some(item => item.id !== target.id && item.presetRole === command.text), '角色已经分配'); } target.presetRole = command.text || undefined; break; }
      case 'godfather': host(); setup(); state.godfather = command.value === -1 ? -1 : 1; break;
      case 'time': { host(); requireThat(state.phase !== 'finished'); const field = TIME_FIELDS.find(item => item.key === command.key); requireThat(field && command.value !== undefined && command.value >= field.min && command.value <= field.max, '时间超出允许范围'); requireThat(state.phase === 'setup' || field.key === 'night' || (field.key === 'chat' && state.dayStage === 'chat') || (field.key === 'vote' && state.dayStage !== 'vote') || (['nomination', 'debate'].includes(field.key) && state.dayStage === 'chat'), '当前阶段不能调整此项'); state.times[field.key] = command.value; if (field.key === 'chat' && state.phase === 'day' && state.dayStage === 'chat') state.deadline = now + command.value * 1000; break; }
      case 'distribute': host(); setup(); assign(); break;
      case 'demoStart': setup(); requireThat(me || room.viewer !== 'player', '请先落座'); fill(); if (!state.scriptId) state.scriptId = 'tb'; randomize(); assign(); break;
      case 'offer': { const action = current(); requireThat(action && action.stage === 'offer'); requireThat(room.viewer === 'storyteller' || action.actorId === me?.id); if (command.yes) action.stage = 'choose'; else complete(action, true); break; }
      case 'submitAction': { const action = current(); requireThat(action && action.stage === 'choose'); requireThat(room.viewer === 'storyteller' || action.actorId === me?.id); requireThat(validateSelection(command.ids ?? [], action.eligiblePlayers, action.targetCount, action.targetCount) && validateSelection(command.roleIds ?? [], action.eligibleRoles, action.roleCount, action.roleCount), '请完成全部选择'); action.targets = command.ids ?? []; action.roleTargets = command.roleIds ?? []; action.stage = 'decision'; action.deadline = undefined; action.result = information(action); break; }
      case 'resolve': host(); { const action = current(); requireThat(action?.stage === 'decision'); resolve(action, command); break; }
      case 'demoResolve': { const action = current(); requireThat(action?.stage === 'decision'); resolve(action, { ...command, yes: true }); break; }
      case 'ack': { const action = current(); requireThat(action?.stage === 'information'); requireThat(room.viewer === 'storyteller' || action.actorId === me?.id); complete(action); break; }
      case 'skip': host(); { const action = current(); requireThat(action); complete(action, true); break; }
      case 'demoNext': { requireThat(state.phase === 'night'); const action = current(); requireThat(action); if (action.roleId.startsWith('__')) { action.roleTargets = action.eligibleRoles.slice(0, action.roleCount); resolve(action, { type: 'resolve' }); } else { if (action.actorId === me?.id) throw new Error('请先完成你当前的行动'); complete(action, true); } break; }
      case 'demoMode': {
        requireThat(me && room.viewer === 'player');
        const examples: Record<string, string> = { M1: 'Empath', M2: 'Fortuneteller', M3: 'Monk', M4: 'Courtier', M5: 'Ravenkeeper', M6: 'Spy', M7: 'Philosopher' };
        const selectedRole = examples[command.id ?? '']; requireThat(selectedRole);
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
      case 'startVote': host(); startVote(); break;
      case 'demoStartVote': startVote(); break;
      case 'vote': vote(command); break;
      case 'demoVote': vote(command, true); break;
      case 'endNominations': host(); requireThat(state.dayStage === 'nominations'); state.dayStage = 'execution'; state.deadline = undefined; break;
      case 'lastCall': host(); requireThat(state.dayStage === 'nominations'); state.deadline = now + 3000; log('最后一次提名，剩余 3 秒。'); break;
      case 'execute': { host(); requireThat(state.phase === 'day' && state.dayStage === 'execution'); const target = seat(executionCandidate(state.results, alive()) ?? undefined); if (target) { log(`${target.name}被处决。`, '处决'); if (command.yes) kill(target, '死于处决', true); else log(`${target.name}被处决但未死亡。`, '处决'); } else log('今日无人被处决。', '处决'); state.dayStage = 'complete'; checkWinner(!!target && command.yes === true && target.trueRole === 'Saint'); break; }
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
        else if (state.phase === 'day' && state.deadline && state.deadline <= now) { state.deadline = undefined; if (state.dayStage === 'chat') { state.dayStage = 'nominations'; state.deadline = now + state.times.nomination * 1000; log('进入提名阶段。'); } else if (state.dayStage === 'debate') startVote(); else if (state.dayStage === 'vote') vote({ type: 'vote', yes: false }, true); else if (state.dayStage === 'nominations') state.dayStage = 'execution'; }
        else return; break;
      }
      default: throw new Error('未知操作');
    }
    publish();
  }
  publish();
  return { getSnapshot: () => snapshot, dispatch, subscribe: listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, clear: () => { storage?.removeItem(storageKey); } };
}
