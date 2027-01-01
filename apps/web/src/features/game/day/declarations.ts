import { ALCHEMIST_GUESS_ROLES } from '@ticktale/characters/reference';
import { journalRoleId, journalRoleName } from '@ticktale/characters/journal-text';
import type { Command, RoomSnapshot } from '../model';

export const PUBLIC_CLAIM_ROLE_IDS = [
  'Slayer', 'Gossip', 'Juggler', 'Moonchild', 'Klutz', 'Goblin', 'Alsaahir', 'Psychopath', 'Cultleader', 'Damsel', 'Alchemist', 'Magician', 'Yishi', 'Geling',
] as const;
export type PublicClaimRoleId = typeof PUBLIC_CLAIM_ROLE_IDS[number];
export type DeclarationClaim = NonNullable<RoomSnapshot['pendingDeclarationReview']>['claim'];

export function declarationResultText(snapshot: RoomSnapshot, presentation: NonNullable<RoomSnapshot['declarationPresentation']>) {
  if (presentation.stage !== 'revealed') return '';
  const audience = presentation.claim.type === 'custom' && presentation.claim.tag === 'geling'
    ? snapshot.journal.findLast(({ audience, day, event }) => audience.kind === 'public' && day === snapshot.round
      && event.type === 'ability.announced' && event.fact?.key === 'geling.audience' && event.fact.seat === presentation.actor)?.event
    : undefined;
  const text = audience?.type === 'ability.announced' ? audience.text : presentation.resultText.trim();
  return /^(已发生公开声明|声明已公开|猜测已公开|已公开选择座位 \d+)[。！]?$/u.test(text) ? '' : text;
}

const formulas = [{ id: 'wraith', role: 'Wraith', name: '幽魂', tag: 'magician-wraith', source: 'Magician' as const },
  ...ALCHEMIST_GUESS_ROLES.map(id => ({ source: 'Alchemist' as const,
  id, role: journalRoleId(id), name: journalRoleName(id), tag: 'alchemist-' + id,
}))];
export function alchemistOptions(snapshot: RoomSnapshot, source = 'Alchemist') {
  return formulas.filter(item => item.source === source && snapshot.script?.roles.includes(item.source) && snapshot.script.roles.includes(item.role));
}
export function ownAlchemistGuess(snapshot: RoomSnapshot, source = 'Alchemist') {
  const ability = snapshot.dayAbilities?.find(item => item.role === source.toLowerCase());
  if (!ability?.remaining) return;
  return alchemistOptions(snapshot, source).find(item => item.id === ability.guessRole);
}
export function declaredFormula(claim?: DeclarationClaim, ability?: string) {
  return formulas.find(item => item.tag === (claim?.type === 'custom' ? claim.tag : ability));
}
export function alchemistCommand(snapshot: RoomSnapshot, tag: string | undefined, target: string): Extract<Command, { type: 'customClaim' }> | undefined {
  const seat = snapshot.seats.find(item => item.id === target && item.playerId && item.alive);
  const source = declaredFormula(undefined, tag)?.source;
  if (!seat || !tag || !source || !alchemistOptions(snapshot, source).some(item => item.tag === tag) || unavailableReason(snapshot, source)) return;
  return { type: 'customClaim', key: tag, text: String(seat.number) };
}

export const performanceInvitation = '我是歌伶，请大家来看我的演出。';

export const CLAIM_META = {
  Yishi: {
    title: '驿使', timing: '每个白天一次', prompt: '选择一个剧本角色，公开声明该角色在场。今晚你会得知声明是否正确。',
    recordingPrompt: '选择该玩家公开声明在场的角色。', submitLabel: '声明在场',
    review: '{actor}以驿使身份声明以下角色在场。', confirm: '确认声明',
  },
  Geling: {
    title: '歌伶', timing: '每局一次', prompt: '全场均可报名，包括死者。你从报名者中选出观众。',
    recordingPrompt: '记录演出邀请，随后由发起人从报名者中选出观众。', submitLabel: '发起演出',
    review: '确认邀请全场报名吗？死者也可报名。', confirm: '开始报名',
  },
  Magician: {
    title: '魔术师', timing: '每次处决后一次', prompt: '请选择一名你认为是幽魂的存活玩家。',
    recordingPrompt: '请选择该玩家猜测为幽魂的存活玩家。', submitLabel: '公开猜测',
    review: '{actor}以魔术师身份公开猜测以下玩家是幽魂。', confirm: '确认猜测',
  },
  Alchemist: {
    title: '炼金术士', timing: '每次处决后一次', prompt: '请选择一名你认为是{role}的存活玩家。',
    recordingPrompt: '记录该玩家猜测为{role}的存活玩家：', submitLabel: '公开猜测',
    review: '{actor}公开猜测以下玩家是{role}。', confirm: '确认猜测',
  },
  Slayer: {
    title: '猎手', timing: '每局一次', prompt: '请选择一名你要射杀的玩家：',
    recordingPrompt: '记录该玩家选择射杀的玩家：', submitLabel: '公开射击',
    review: '猎手选择射杀：', confirm: '确认射击',
  },
  Gossip: {
    title: '造谣者', timing: '每个白天一次', prompt: '请输入你今天要公开发表的声明：',
    recordingPrompt: '记录该玩家今天公开发表的声明：', submitLabel: '公开造谣',
    review: '造谣者发表了以下声明：', confirm: '确认声明',
  },
  Juggler: {
    title: '杂耍艺人', timing: '你的第一个白天', recordingTiming: '第一个白天', prompt: '请选择玩家并猜测其角色，你还可以猜测 {n} 次：',
    recordingPrompt: '记录该玩家猜测的玩家与角色，还可记录 {n} 次：', submitLabel: '公开猜测',
    review: '杂耍艺人猜测了以下玩家的角色：', confirm: '确认猜测',
  },
  Moonchild: {
    title: '月之子', timing: '得知自己死亡时', prompt: '请选择一名存活的玩家：',
    recordingPrompt: '记录该玩家选择的存活玩家：', submitLabel: '公开选择',
    review: '月之子选择了：', confirm: '确认选择',
  },
  Klutz: {
    title: '呆瓜', timing: '得知自己死亡时', prompt: '请选择一名你认为是善良阵营的存活玩家：',
    recordingPrompt: '记录该玩家选择并认为善良的存活玩家：', submitLabel: '公开选择',
    review: '呆瓜选择了：', confirm: '确认选择',
  },
  Goblin: {
    title: '哥布林', timing: '被提名后的辩论阶段', prompt: '你要公开宣称自己是哥布林吗？',
    recordingPrompt: '记录该玩家公开宣称自己是哥布林：', submitLabel: '公开宣称',
    review: '这名玩家公开宣称自己是：', confirm: '确认声明',
  },
  Alsaahir: {
    title: '戏法师', timing: '每个白天一次', prompt: '请指出你认为是爪牙和恶魔的所有玩家：',
    recordingPrompt: '记录该玩家指认的所有爪牙和恶魔：', submitLabel: '公开指认',
    review: '戏法师指认了以下爪牙和恶魔：', confirm: '确认指认',
  },
  Psychopath: {
    title: '精神病患者', timing: '每天提名开始前', prompt: '请选择一名你要杀害的玩家：',
    recordingPrompt: '记录该玩家选择杀害的玩家：', submitLabel: '公开杀害',
    review: '精神病患者选择杀害：', confirm: '确认杀害',
  },
  Cultleader: {
    title: '异教领袖', timing: '每个白天一次', prompt: '你要邀请所有玩家加入你的教派吗？',
    recordingPrompt: '记录该玩家邀请所有玩家加入教派：', submitLabel: '发起邀请',
    review: '异教领袖邀请所有玩家加入教派：', confirm: '确认邀请',
  },
  Damsel: {
    title: '落难少女', timing: '所有爪牙每局共一次', prompt: '请选择一名你认为是落难少女的玩家：',
    recordingPrompt: '记录该玩家猜测为落难少女的玩家：', submitLabel: '公开猜测',
    review: '{actor}猜测以下玩家是落难少女：', confirm: '确认猜测',
  },
} satisfies Record<PublicClaimRoleId, { title: string; timing: string; recordingTiming?: string; prompt: string; recordingPrompt: string; submitLabel: string; review: string; confirm: string }>;

export function declarationRole(claim?: DeclarationClaim, ability?: string) {
  const formula = declaredFormula(claim, ability);
  if (formula) return formula.source;
  const key = claim?.type === 'roleGuess' ? claim.ability ?? 'juggler'
    : claim?.type === 'teamGuess' ? 'alsaahir'
    : claim?.type === 'statement' ? 'gossip'
    : claim?.type === 'custom' ? claim.tag : claim?.type ?? ability;
  return PUBLIC_CLAIM_ROLE_IDS.find(role => role !== 'Alchemist' && role !== 'Magician' && role.toLowerCase() === key?.toLowerCase());
}

export function jugglerProgress(remaining: number, draft: number, recording = false) {
  return `${recording ? '已记录' : '已提交'} ${5 - remaining} 次，草稿 ${draft} 次，还可添加 ${Math.max(0, remaining - draft)} 次。`;
}

export function jugglerRemaining(snapshot: RoomSnapshot) {
  const meta = snapshot.dayAbilities?.find(ability => ability.role === 'juggler');
  if (meta) return meta.remaining;
  const self = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.number;
  const used = snapshot.journal.reduce((count, entry) => entry.day === snapshot.round && entry.event.type === 'public.claim'
    && entry.event.seat === self && entry.event.claim.type === 'roleGuess'
    && (entry.event.claim.ability === undefined || entry.event.claim.ability === 'juggler')
    ? count + entry.event.claim.guesses.length : count, 0);
  return Math.max(0, 5 - used);
}

export function usedToday(snapshot: RoomSnapshot, roleId: PublicClaimRoleId) {
  if (roleId === 'Alchemist' || roleId === 'Magician') return snapshot.usedDeclarationsToday?.includes(roleId.toLowerCase()) ?? false;
  if (roleId === 'Juggler') return jugglerRemaining(snapshot) <= 0;
  if (roleId === 'Goblin') return false;
  const key = roleId === 'Klutz' ? 'custom' : roleId === 'Alsaahir' ? 'teamGuess'
    : roleId === 'Damsel' ? 'damselGuess' : roleId.toLowerCase();
  const used = snapshot.usedDeclarationsToday ?? [];
  if (used.includes(key) || (roleId === 'Gossip' && used.includes('statement'))) return true;
  return snapshot.dayAbilities?.some(ability => ability.role === roleId.toLowerCase() && ability.remaining <= 0
    && (roleId !== 'Klutz' || ability.publiclyDead)) ?? false;
}

export function diedToday(snapshot: RoomSnapshot) {
  const self = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId);
  if (!self || self.alive) return false;
  return (snapshot.dawn?.day === snapshot.round && snapshot.dawn.deathIds.some(id => id === self.id || id === String(self.number)))
    || snapshot.journal.some(entry => entry.day === snapshot.round && entry.event.type === 'life.announced'
      && entry.event.seat === self.number && !entry.event.alive);
}

export function unavailableReason(snapshot: RoomSnapshot, roleId: PublicClaimRoleId, recording = false) {
  const stage = snapshot.dayStage;
  const alive = snapshot.seats.find(seat => seat.id === snapshot.selfSeatId)?.alive;
  const actor = recording ? '该玩家' : '你';
  const chat = recording ? '自由讨论' : '公聊';
  if (roleId === 'Alchemist' || roleId === 'Magician') {
    if (!alive) return `${actor}已死亡，无法发起这项声明。`;
    if (snapshot.phase !== 'day' || stage !== 'complete' || !snapshot.executedToday) return '请在处决后、入夜前猜测。';
    if (usedToday(snapshot, roleId)) return recording ? '本次处决后该玩家已记录过猜测。' : '本次处决后你已提交过猜测。';
    return;
  }
  if (roleId === 'Moonchild' || roleId === 'Klutz') {
    const publiclyDead = roleId === 'Klutz' && snapshot.dayAbilities?.find(ability => ability.role === 'klutz')?.publiclyDead;
    if (alive || !(publiclyDead || diedToday(snapshot))) return recording ? '该玩家得知死亡后才能选择玩家。' : '得知自己死亡后才能选择玩家。';
    if (['accepting', 'debate', 'vote'].includes(stage)) return '请等这轮提名结束后再选择。';
  } else if (!alive && !['Slayer', 'Goblin', 'Damsel'].includes(roleId)
    && !(roleId === 'Psychopath' && snapshot.script?.roles.includes('Vigormortis'))) {
    return `${actor}已死亡，无法发起这项声明。`;
  }
  if (roleId === 'Slayer' && snapshot.myRole?.roleId === 'Slayer' && snapshot.myRole.remaining === 0) return `${actor}已经用过这局唯一的射击机会了。`;
  if (roleId === 'Geling' && snapshot.dayAbilities?.some(item => item.role === 'geling' && item.remaining === 0)) return `${actor}本局已发起过演出。`;
  if (roleId === 'Juggler') {
    const firstDay = snapshot.dayAbilities?.find(item => item.role === 'juggler')?.firstDay;
    if (firstDay !== undefined && snapshot.round !== firstDay) return '只能在获得能力后的第一个白天猜测。';
  }
  if (roleId === 'Yishi' && snapshot.dayAbilities?.some(item => item.role === 'yishi' && !item.usedToday && item.remaining === 0)) return `${actor}已收到过“是”和“否”，驿使能力已用完。`;
  if (usedToday(snapshot, roleId)) return roleId === 'Juggler' ? `${actor}今天的猜测次数已用完。` : `${actor}今天已经发起过这项声明了。`;
  switch (roleId) {
    case 'Slayer':
    case 'Damsel':
      return ['chat', 'nominations', 'debate', 'vote'].includes(stage) ? undefined : `请在${chat}、提名或投票时发起声明。`;
    case 'Gossip':
    case 'Yishi':
    case 'Geling':
    case 'Juggler':
      return ['chat', 'nominations'].includes(stage) ? undefined : `请在${chat}或等待提名时发起声明。`;
    case 'Goblin':
      return stage === 'debate' && snapshot.nomination?.targetId === snapshot.selfSeatId
        ? undefined : `请在${actor}被提名后的辩论阶段宣称身份。`;
    case 'Alsaahir':
    case 'Cultleader':
      return ['chat', 'nominations', 'debate'].includes(stage) ? undefined : `请在${chat}、等待提名或辩论时发起声明。`;
    case 'Psychopath':
      return stage === 'chat' ? undefined : `请在提名开始前的${chat}阶段选择玩家。`;
  }
}
