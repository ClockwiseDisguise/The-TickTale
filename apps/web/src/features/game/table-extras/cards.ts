import { tableRole } from '@ticktale/core';
import type { NightAction, RoomSnapshot } from '../model';
import type { RolePresentation } from '../actions/roleCopy';

type Copy = Omit<RolePresentation, 'name' | 'contentMode'>;
const choose = (targetPrompt: string, waiting: string, submittedPrompt: string, historyPrompt: string,
  optional?: [string, string]): Copy => ({
  path: 'active', targetPrompt, submittedPrompt, historyPrompt, hostPrompt: targetPrompt,
  waitingPrompt: '等待{actor}' + waiting + '…',
  ...(optional && { passLabel: optional[0], emptyChoiceText: '你' + optional[1] + '。', liveEmptyChoiceText: '该玩家' + optional[1] + '。' }),
});
const ruling = (historyPrompt: string, path: Copy['path'] = 'passive'): Copy => ({
  path, historyPrompt, hostPrompt: '请按本次问题裁定。', waitingPrompt: '等待说书人裁定…',
});

// 被动角色只有在引擎确实生成记录时才展示。这里不创建待办，也不根据角色推断实际结果。
const copy: Record<string, Copy> = {
  bureaucrat: choose('请选择另一名玩家。明天他的票数按三倍计算。', '选择票数按三倍计算的玩家', '你选择让这名玩家次日的票数按三倍计算：', '官员选定的三倍票目标：'),
  thief: choose('请选择另一名玩家。明天他的票数取反。', '选择票数取反的玩家', '你选择让这名玩家次日的票数取反：', '窃贼选定的负票目标：'),
  gunslinger: choose('请选择一名刚才举手的玩家作为开枪目标，也可以放弃。', '决定是否开枪', '你选择向这名玩家开枪：', '枪手选定的开枪目标：', ['不开枪', '放弃了这次开枪']),
  scapegoat: ruling('替罪羊的替代处决裁定：'),
  beggar: ruling('乞丐收到投票标记后获知的阵营：', 'information'),
  apprentice: ruling('为学徒选定的能力：', 'setup'),
  bonecollector: { ...choose('请选择一名死者，让其恢复能力至下个黄昏。', '决定是否恢复一名死者的能力', '你选择让这名死者恢复能力：', '集骨者选择恢复能力的玩家：', ['保留能力', '保留了本局的恢复机会']), preservesAbility: true },
  judge: ruling('法官对本次提名的决定：'),
  matron: choose('请选择一组交换座位的玩家。', '选择交换座位的两人', '你选择让这两名玩家互换座位：', '女舍监选定的换座组合：', ['结束换座', '结束了今天的换座']),
  voudon: ruling('巫毒师生效时的投票资格与门槛：'),
  bishop: ruling('主教在场时由说书人发起的提名：'),
  deviant: ruling('怪咖的流放裁定：'),
  barista: ruling('咖啡师选定的玩家：'),
  harlot: choose('请选择一名存活玩家拜访。对方可以拒绝。', '选择拜访对象', '你选择拜访：', '流莺选定的拜访对象：'),
  butcher: choose('请选择一名玩家追加提名，可以重复提名。', '决定是否追加提名', '你追加提名了：', '屠夫追加提名的玩家：', ['不再提名', '放弃了追加提名']),
  gangster: ruling('黑帮征求邻座同意的结果：'),
  cacklejack: ruling('笑匠能力指定的变更对象：'),
  gnome: choose('你的同伴被提名，是否击杀提名者？', '决定是否击杀提名者', '你选择击杀提名者：', '侏儒选择击杀的提名者：', ['不击杀', '放弃了击杀提名者']),
  jiaohuazi: { ...ruling('为叫花子选定的能力：'), rolePrompt: '请选择一项非恶魔角色的能力交给叫花子。', submittedPrompt: '你为叫花子选择的能力：' },

  sentinel: ruling('哨兵允许的外来者人数调整：', 'setup'),
  angel: ruling('接受天使保护的新手：', 'setup'),
  ferryman: ruling('摆渡人归还投票标记的裁定：'),
  doomsayer: ruling('末日预言者选定的玩家：'),
  fiddler: ruling('小提琴手的决胜选择：'),
  toymaker: ruling('玩具匠影响下的攻击选择：'),
  buddhist: ruling('同意静默两分钟的玩家：'),
  revolutionary: ruling('革命者的同阵营与登记设置：', 'setup'),
  hellslibrarian: ruling('地狱藏书员的安静提醒：'),
  fibbin: ruling('骗人精的错误信息裁定：'),
  duchess: ruling('公爵夫人选定的错误信息接收者：', 'information'),
  spiritofivory: ruling('圣洁之魂对阵营变化的限制：'),
  djinn: ruling('灯神公布的相克规则：'),
  deusexfiasco: ruling('失败的上帝的公开纠错决定：'),
  qilin: ruling('麒麟的幸运条件与私密提示：'),
  shelingchengzhi: ruling('赦令承旨放宽的选人范围：'),
};

export const tablePresentations = new Map<string, RolePresentation>(
  Object.entries(copy).map(([id, item]) => [id, { ...item, name: tableRole(id)!.name, contentMode: 'standard' }]),
);

export function tableConfirmation(roleId: string, operation: string) {
  const role = roleId.toLowerCase();
  if (operation === 'voteWeight' && (role === 'bureaucrat' || role === 'thief'))
    return tablePresentations.get(role)?.historyPrompt;
  if (operation === 'gainAbility' && role === 'bonecollector') return copy.bonecollector?.historyPrompt;
}

export function tableSelection(action: NightAction, snapshot?: RoomSnapshot) {
  const role = action.roleId.toLowerCase();
  if (action.grantedByOther || !tablePresentations.has(role)) return;
  // 保留换座轮次、决胜者的当前提问，以及协议给出的实际限制。
  if (role === 'matron' || role === 'fiddler') return action.decision?.prompt;
  if (!snapshot?.extras?.fabled.includes('shelingchengzhi')) return;
  switch (role) {
    case 'bureaucrat': return '请选择一名玩家。明天他的票数按三倍计算，可以选自己。';
    case 'thief': return '请选择一名玩家。明天他的票数取反，可以选自己。';
    case 'gunslinger': return '请选择一名玩家作为开枪目标，也可以放弃。';
    case 'bonecollector': return '请选择一名玩家。只有死者能恢复能力，也可以保留机会。';
  }
}

/** 同一角色的不同裁决只按本步的题型、已交答案和已授权的回执区分。 */
export function tableReview(action: NightAction, viewer: 'player' | 'storyteller') {
  const role = action.roleId.toLowerCase();
  const entry = tablePresentations.get(role);
  const reference = action.cardReference;
  if (viewer === 'storyteller' && reference && typeof reference === 'object'
    && 'tableRuling' in reference && reference.tableRuling === 'fibbin') return '是否使用骗人精的裁定：';
  if (!entry || action.grantedByOther || action.choiceContext || action.information) return;
  const kind = action.decisionType;
  if (viewer === 'player') {
    if (kind === 'chooseOption' || action.content?.type === 'statement') return '你的答复：';
    if (action.targets.length || action.roleTargets.length) return entry.submittedPrompt;
    return;
  }
  if (action.status === 'skipped' || action.cardStage === 'failed') return action.result ?? '本次没有完成选择。';
  if (kind === 'chooseOption') return '本次答复：';
  if (role === 'qilin' && kind === 'textInput') {
    const actual = action.cardActualResult;
    if (actual && typeof actual === 'object' && 'type' in actual && actual.type === 'ruling.made'
      && 'answer' in actual && typeof actual.answer === 'string') {
      const gift = reference && typeof reference === 'object' && 'phraseKey' in reference && reference.phraseKey === 'qilinGift';
      return (gift ? '为幸运玩家写下的提示' : '记录的幸运条件') + '是「' + actual.answer + '」。';
    }
    return '已记录麒麟的私密内容。';
  }
  if (!action.targets.length && !action.roleTargets.length && action.content?.type === 'selection'
    && action.decisionKind === 'storyteller' && kind === 'choosePlayer') return '本次未指定玩家。';
  if (kind === 'booleanRuling') {
    switch (role) {
      case 'barista': return '为这名玩家选定的咖啡师效果：';
      case 'harlot': return '流莺拜访后的裁定：';
      case 'jiaohuazi': return '是否授予临时能力的裁定：';
      case 'fiddler': return '是否启动决胜的裁定：';
      case 'revolutionary': return '本次异常登记裁定：';
    }
  }
  if (kind === 'chooseRole' && role === 'cacklejack') return '为变更对象选定的新角色：';
  if (role === 'gnome' && action.decisionKind === 'storyteller') return '侏儒的公开同伴：';
  if (role === 'angel' && !action.preparation && action.phaseKey !== 'N1') return '天使惩罚的裁定：';
  if (role === 'revolutionary' && kind === 'choosePlayer') {
    if (action.choiceIndex === 1) return '同阵营相邻座位的起点：';
    if (action.choiceIndex === 2) return '允许异常登记一次的玩家：';
    return '革命者选定的玩家：';
  }
  if (role === 'revolutionary' && kind === 'chooseRole') return '异常登记使用的角色：';
  if (role === 'revolutionary' && kind === 'chooseAlignment') return '异常登记使用的阵营：';
  if (role === 'qilin' && kind === 'choosePlayer') return '麒麟选定的幸运玩家：';
  if (role === 'duchess' && kind === 'information') return '为访客选定的告知内容：';
  if (action.content?.type === 'selection' && !action.targets.length && !action.roleTargets.length
    && entry.liveEmptyChoiceText && action.decisionKind === 'choose') return entry.liveEmptyChoiceText;
  return entry.historyPrompt;
}
