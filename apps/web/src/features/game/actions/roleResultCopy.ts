import { getCopy } from '../../../shared/i18n';
import { actionTemplate } from './actionText';
import type { NightAction, RoomSnapshot } from '../model';
import { playerName } from '../text/playerName';
import { rolePresentation } from './roleCopy';

const record = (value: unknown): Record<string, unknown> => value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const normalize = (id: string) => id.replaceAll('-', '').toLowerCase();

/** Storyteller-only explanation of a recorded result, never a prediction from current state. */
export function storytellerResultCopy(action: NightAction, snapshot?: RoomSnapshot): string | undefined {
  const event = record(action.cardActualResult);
  const name = (seat: unknown) => {
    const player = snapshot?.seats.find(player => String(player.number) === String(seat) || player.id === seat);
    return player ? playerName(player.number, player.name) : typeof seat === 'number' ? actionTemplate`${seat}号` : '该玩家';
  };
  if (event.type === 'death.resolved' && event.outcome !== 'prevented') {
    return event.outcome === 'killed' ? '实际死亡：' : '生死状态未改变：';
  }
  if (event.type === 'death.resolved' && event.outcome === 'prevented') {
    const protections = Array.isArray(event.preventedBy) ? event.preventedBy.map(record) : [];
    if (protections.length !== 1) return actionTemplate`${name(event.seat)}受到保护，今晚不会死亡：`;
    const source = protections[0]!;
    const id = typeof source.role === 'string' ? normalize(source.role) : '';
    if (id === 'monk') return actionTemplate`僧侣保护了${name(event.seat)}，今晚不会死亡：`;
    if (id === 'soldier') return actionTemplate`士兵凭自身能力免于死亡，${name(event.seat)}今晚不会死亡：`;
    if (id === 'tealady') return actionTemplate`茶艺师保护了${name(event.seat)}，本次不会死亡：`;
    if (id === 'innkeeper') return actionTemplate`旅店老板保护了${name(event.seat)}，今晚不会死亡：`;
    const role = Object.entries(rolePresentation).find(([key]) => normalize(key) === id)?.[1].name;
    return role ? actionTemplate`${getCopy().label(role)}保护了${name(event.seat)}，本次不会死亡：` : actionTemplate`${name(event.seat)}受到保护，不会死亡：`;
  }
  if (event.type !== 'action.resolved' || typeof event.abilityKey !== 'string') return undefined;
  const id = normalize(typeof event.role === 'string' ? event.role : action.roleId);
  const key = event.abilityKey;
  const target = name(event.targetSeat);
  if (id === 'moonchild' && key === 'proxyChoice') return event.outcome === 'scheduled'
    ? actionTemplate`说书人代选了${target}，今晚结算其死亡。`
    : actionTemplate`说书人代选了${target}，未触发月之子的死亡效果。`;
  if (id === 'moonchild' && key === 'deathKill') return event.outcome === 'effective'
    ? actionTemplate`${target}因月之子的能力死亡。` : actionTemplate`${target}未因月之子的能力死亡。`;
  if (id === 'virgin' && key === 'nomination') return event.outcome === 'effective'
    ? '贞洁者能力触发，立即处决提名者：' : actionTemplate`贞洁者首次被${target}提名，能力已消耗。`;
  if (id === 'monk' && key === 'protection') return '僧侣选择保护：';
  if (id === 'grandmother' && key === 'passive') return '孙子死于恶魔之手，祖母随之死亡：';
  if (id === 'sailor' && key === 'drink') return '水手选择共饮：';
  if (id === 'innkeeper' && key === 'protection') return '旅店老板选择保护并已指定醉酒者：';
  if (id === 'gambler' && key === 'gamble') return '赌徒猜测了目标角色：';
  if (id === 'exorcist' && key === 'exorcise') return event.outcome === 'effective' ? actionTemplate`驱魔人选中了恶魔${target}，恶魔今晚不会醒来。` : event.outcome === 'noChange' ? actionTemplate`驱魔人选择的${target}不是恶魔，未触发效果。` : '驱魔人选择驱魔：';
  if (id === 'gossip') return key === 'statement' ? '造谣者的声明已裁定：' : key === 'death' ? '造谣者声明为真，今晚产生额外死亡：' : undefined;
  if (id === 'courtier' && key === 'inebriate') return event.outcome === 'passed' ? '侍臣保留了本局能力。' : '侍臣选择使以下角色醉酒：';
  if (id === 'professor' && key === 'resurrect') return event.outcome === 'passed' ? '教授保留了本局能力。' : event.reason === 'notTownsfolk' ? actionTemplate`教授选择的${target}不是镇民，复活失败。` : event.reason === 'notDead' ? actionTemplate`教授选择的${target}并未死亡，复活失败。` : '教授选择复活：';
  if (id === 'minstrel' && key === 'drunkenness') return '吟游诗人能力触发，相关玩家已醉酒：';
  if (id === 'fool' && key === 'survival') return event.outcome === 'effective' ? '弄臣触发首次免死，本次不会死亡：' : '弄臣的首次免死机会已消耗：';
  if (id === 'acrobat') return key === 'malady-death' ? actionTemplate`因为${target}今晚醉酒或中毒，杂技演员随之死亡：` : key === 'observe' ? event.outcome === 'scheduled' ? actionTemplate`杂技演员今晚正在观察${target}。` : '杂技演员选择观察：' : undefined;
  if (key === 'succession' && id !== 'farmer') return '接任者：';
  if (id === 'farmer' && key === 'succession') return event.outcome === 'effective' ? actionTemplate`农夫夜间死亡，${target}已成为新农夫。` : '农夫夜间死亡，但没有符合条件的继任者。';
  if (id === 'snakecharmer' && key === 'charm') return actionTemplate`舞蛇人选择了${target}。`;
  if (id === 'philosopher' && key === 'gainAbility') return event.outcome === 'passed' ? '哲学家保留了本局能力。' : '哲学家选择获得以下角色的能力：';
  if (id === 'seamstress' && event.outcome === 'passed') return '女裁缝保留了本局能力。';
  if (id === 'mayor' && key === 'redirect') return actionTemplate`镇长能力触发，由${target}替死。`;
  if (id === 'zombuul') return key === 'pass' ? '今天白天有人死亡，僵怖今晚无法行动。' : key === 'surviveFirstDeath' ? '僵怖首次死亡后仍存活，但对外显示为死亡：' : key === 'kill' ? '僵怖选择杀害：' : undefined;
  if (id === 'shabaloth') return key === 'regurgitate' ? event.outcome === 'passed' ? '沙巴洛斯今晚未复活任何玩家。' : '沙巴洛斯吐出并复活了以下玩家：' : key === 'kill' ? '沙巴洛斯选择杀害：' : undefined;
  if (id === 'pukka') return key === 'settlePoison' ? '普卡昨晚下毒的目标是：' : key === 'poison' ? '普卡选择下毒：' : undefined;
  if (id === 'xaan' && key === 'poison-townsfolk') return '限的能力触发，所有镇民中毒：';
  if (id === 'witch' && key === 'curse-death') return '被女巫诅咒的玩家发起提名，立即死亡：';
  if (id === 'goon' && key === 'chosen') return actionTemplate`莽夫被${target}今晚首次选中，能力已触发：`;
  if (id === 'scarletwoman' && key === 'takeover') return '红唇女郎已接任成为恶魔：';
  return undefined;
}
