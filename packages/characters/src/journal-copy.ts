import type { JournalEvent } from '@ticktale/core';
import { tableAnnouncement } from './table/text.js';

type Name = (seat: number) => string;

export function quotedClaim(lead: string, text: string) {
  return lead + '「' + text + '」' + (/[。！？!?]$/u.test(text) ? '' : '。');
}

/** A choice records intent. Only a resolution can establish what happened. */
export function playerChoiceVerb(role: string, targets: string, who: string): string {
  switch (role) {
    case '僧侣': return `${who}选择守护${targets}`;
    case '旅店老板': return `${who}选择保护${targets}`;
    case '魔鬼代言人': return `${who}选择保护${targets}，使其次日不死于处决`;
    case '投毒者': case '普卡': return `${who}选择向${targets}投毒`;
    case '小恶魔': case '死神': case '暴君（旧）': case '僵怖': case '沙巴洛斯': case '珀':
    case '方古': case '亡骨魔': case '诺-达鲺': case '诺·达鲺': case '涡流': case '教父':
      return `${who}选择袭击${targets}`;
    case '占卜师': case '守鸦人': case '侍女': case '筑梦师': case '村夫': case '女裁缝': case '引路人':
      return `${who}选择查验${targets}`;
    case '驱魔人': return `${who}选择对${targets}驱魔`;
    case '杂技演员': return `${who}选择观察${targets}`;
    case '守夜人': return `${who}选择向${targets}表明身份`;
    case '刺客': return `${who}选择刺杀${targets}`;
    case '教授': return `${who}选择复活${targets}`;
    case '水手': return `${who}选择与${targets}共饮`;
    case '女巫': return `${who}选择诅咒${targets}`;
    case '维齐尔': return `${who}决定立即处决${targets}`;
    case '管家': return `${who}选定${targets}为主人`;
    case '歌伶': return `${who}选定${targets}为观众`;
    case '传教士': return `${who}选择向${targets}传教`;
    default: return `${who}选择了${targets}`;
  }
}

export function choiceContextText(context: string, name: Name) {
  return context.replace(/^(为(?:堤丰之首的邻座)?)(\d+)号(?=指定的)/u, (_, prefix, seat) => prefix + name(Number(seat)));
}

const answers: Record<string, string> = {
  yes: '是', no: '否', join: '是', decline: '否', attend: '举手报名', skipShow: '不报名',
  live: '生', die: '死', rock: '石头', paper: '布', scissors: '剪刀', keep: '继续顺时针', reverse: '改为逆时针',
};

export function groupAnswer(event: Extract<JournalEvent, { type: 'group-choice.resolved' }>, name: Name) {
  const { value, optionLabel } = event;
  if (optionLabel) return optionLabel.replace(/^(?:选择)?(\d+)号$/u, (_, seat) => name(Number(seat)));
  if (typeof value === 'number') return name(value);
  return typeof value === 'string' && Object.hasOwn(answers, value) ? answers[value] : undefined;
}

export function groupChoiceClause(event: Extract<JournalEvent, { type: 'group-choice.resolved' }>, name: Name) {
  const who = event.seat === 0 ? '说书人' : name(event.seat);
  if (event.value === undefined) return who + '未作答';
  if (event.value === 'attend' || event.value === 'skipShow') return who + (event.value === 'attend' ? '举手报名' : '不报名') + '观看演出';
  if (event.value === 'join' || event.value === 'decline') return who + (event.value === 'join' ? '同意' : '拒绝') + '加入教派';
  const label = groupAnswer(event, name);
  return who + (label ? '选择' + label.replace(/^选择/u, '') : '已作答');
}

/** Only decode known system announcements. A player's quoted words stay intact. */
export function announcementText(event: Extract<JournalEvent, { type: 'ability.announced' }>, name: Name) {
  const { fact, text } = event;
  const table = tableAnnouncement(event, name);
  if (table) return table;
  if (fact?.key === 'geling.audience' && Array.isArray(fact.value) && fact.value.every(v => typeof v === 'number'))
    return fact.value.length ? `${name(fact.seat)}选定${fact.value.map(name).join('、')}为观众。` : `${name(fact.seat)}未选择观众。`;
  if (fact?.key === 'banshee.activation' && fact.value === true)
    return `${name(fact.seat)}死亡，报丧女妖的能力随之生效。此后每天可提名两次，每轮可投0、1或2票。`;
  if (text === '恐惧之灵选择了一名新玩家。') return '恐惧之灵选定了新的目标。';
  if (/^(?:哈迪寂亚选择了\d+号，请保持安静并选择生或死|说书人提名了\d+号|\d+号是维齐尔)。$/u.test(text))
    return text.replace(/(\d+)号/u, (_, seat) => name(Number(seat)));
  return text;
}

type Effect = Extract<JournalEvent, { type: 'effect.changed' }>;

export function effectClause(effect: Effect, source: string, targets: string, self: boolean, recovered = false) {
  const drunk = effect.kind === 'drunk';
  const state = drunk ? '醉酒' : '中毒';
  if (effect.prevented) return `${targets}免于${state}`;
  if (effect.state === 'active' && effect.role === 'lleech' && effect.key === 'lleech-host')
    return `${source}选定${self ? '自己' : targets}为宿主，${self ? '自己' : '对方'}随之中毒`;
  if (effect.state === 'active') return self ? source + state : `${source}使${targets}${state}`;
  if (recovered && effect.state === 'ended') {
    const recovery = drunk ? '已醒酒' : '已解毒';
    if (self) return source + recovery;
    return `${source}的${drunk ? '醉酒效果' : '毒效'}结束，${targets}${recovery}`;
  }
  const duration = effect.state === 'suspended' ? '暂时' : '';
  return `${self ? source : targets}${duration}不再受${self ? '自身' : source}的${drunk ? '醉酒效果' : '毒效'}影响`;
}

export function privateStateClause(event: Extract<JournalEvent, { type: 'privateState.changed' }>, owner: string, targets: string) {
  const active = event.state === 'active';
  if (event.key === 'master') return active ? `${owner}选定${targets}为主人` : `${targets}不再是${owner}的主人`;
  if (event.role === 'devilsadvocate') return active
    ? `${owner}保护了${targets}，使其次日不会死于处决` : `${targets}不再受${owner}的处决保护`;
  const verb = event.role === 'monk' ? '守护' : '保护';
  return active ? `${owner}${verb}了${targets}` : `${targets}不再受${owner}${verb}`;
}
