import { interactionDescriptions, type InteractionDescription } from '@ticktale/content/interaction-rules';
import { ROLES } from './catalog';

export const normalizeRoleId = (id: string) => id.replaceAll('-', '').toLowerCase();
const roles = new Map(ROLES.map(role => [normalizeRoleId(role.id), role]));
const catalog = new Map(interactionDescriptions.map(rule => [rule.id, rule]));

function alchemistGuess(role: string) {
  return `炼金术士的配方是${role}时，场上有${role}。炼金术士不能使用${role}原本的能力，但每次处决后可以公开猜一名存活玩家是${role}。若猜对，恶魔当晚必须选择${role}。`;
}

// Display copy only. The saved rule text is part of the game's compatibility check.
const summaries: Readonly<Record<string, string>> = {
  'alchemist-spy': alchemistGuess('间谍'),
  'alchemist-widow': alchemistGuess('寡妇'),
  'alchemist-gudiao': alchemistGuess('蛊雕'),
  'alchemist-marionette': '炼金术士的配方是提线木偶时，场上有提线木偶，炼金术士本人没有这项能力。',
  'alchemist-mastermind': '炼金术士的配方是主谋时，场上没有主谋，炼金术士本人也没有这项能力。',
  'alchemist-organ-grinder': '炼金术士获得街头风琴手能力时，场上也有街头风琴手。若两人都清醒，他们会一同醉酒。',
  'alchemist-summoner': '炼金术士获得召唤师能力时，开局没有恶魔。炼金术士不会得知伪装，只选择要召唤的恶魔角色。若行动前死亡，邪恶阵营获胜。',
  'bounty-hunter-kazali': '若卡扎力将赏金猎人变为爪牙，就不会有镇民因此变为邪恶。否则，在卡扎力选完爪牙后再决定哪名镇民变为邪恶。',
  'kazali-marionette': '提线木偶必须与卡扎力相邻。卡扎力选完爪牙后，提线木偶会以为自己是一个善良角色。',
  'plague-doctor-evil-twin': '瘟疫医生死亡时，若说书人本应获得邪恶双子能力，改为让一名玩家变成邪恶双子。',
  'vizier-alsaahir': '剧本中有戏法师时，说书人不会公开宣布维齐尔在场。',
  'vizier-investigator': '剧本中有调查员时，说书人不会公开宣布维齐尔在场。',
};

function displayText(rule: InteractionDescription) {
  const known = catalog.get(rule.id);
  if (known?.revision !== rule.revision || known.publicText !== rule.publicText) return rule.publicText;
  return summaries[rule.id] ?? rule.publicText;
}

/** Match the public script only. Never infer participation from seats or actions. */
export function scriptInteractions(roleIds: readonly string[], rules: readonly InteractionDescription[] = interactionDescriptions) {
  const selected = new Set(roleIds.map(normalizeRoleId));
  return rules
    .filter(rule => rule.support !== 'unsupported' && rule.participants.every(id => selected.has(normalizeRoleId(id))))
    .map(rule => ({
      id: rule.id,
      text: displayText(rule),
      roles: rule.participants.map(id => roles.get(normalizeRoleId(id))),
      participantIds: rule.participants,
    }));
}
