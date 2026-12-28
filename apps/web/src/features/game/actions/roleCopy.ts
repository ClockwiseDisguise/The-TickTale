import { publicRoleDescription } from '@ticktale/content/roles';
import { amnesiacPresentation } from '../amnesiac/copy';
import { atheistPresentation } from '../atheist/copy';

type InformationCopy = { subject: string; prompt: string; received: string; history: string };
export type RolePresentation = {
  path: 'active' | 'information' | 'passive' | 'setup';
  contentMode: 'standard' | 'editor';
  name: string;
  targetPrompt?: string;
  liveTargetPrompt?: string;
  liveTarget?: { count: number; prompt: string };
  rolePrompt?: string;
  playerPrompt?: string;
  submittedPrompt?: string;
  hostPrompt: string;
  liveHostPrompt?: string;
  hostTargetPrompt?: string;
  hostRolePrompt?: string;
  waitingPrompt: string;
  historyPrompt: string;
  liveHistoryPrompt?: string;
  preparationResult?: string;
  information?: InformationCopy;
  informationDefault?: 'unique';
  passLabel?: string;
  emptyChoiceText?: string;
  liveEmptyChoiceText?: string;
  /** 空选仍代表实际操作时，回看保留该操作的选项。 */
  emptyOptionLabel?: string;
  preservesAbility?: boolean;
};
type CopyOptions = Partial<Omit<RolePresentation, 'name' | 'path' | 'contentMode'>> & { contentMode?: 'standard' | 'editor' };

function information(name: string, subject: string, received: string, prompt = `请告知${name}${subject}：`): InformationCopy {
  return { subject, prompt, received, history: `已告知${name}${subject}：` };
}
function informed(name: string, subject: string, received: string, extra: CopyOptions = {}): RolePresentation {
  const copy = information(name, subject, received, extra.hostPrompt);
  return { name, path: 'information', contentMode: 'standard', hostPrompt: copy.prompt, waitingPrompt: '等待说书人发送信息…', historyPrompt: copy.history, information: copy, ...extra };
}
function active(name: string, verb: string, targetPrompt: string | undefined, extra: CopyOptions = {}): RolePresentation {
  return {
    name,
    path: 'active',
    contentMode: 'standard',
    targetPrompt,
    submittedPrompt: `你今晚选择${verb}：`,
    hostPrompt: `${name}选择${verb}：`,
    waitingPrompt: `等待{actor}选择${verb}目标…`,
    historyPrompt: `${name}选择${verb}：`,
    ...extra,
  };
}
function passive(name: string, historyPrompt: string, extra: CopyOptions = {}): RolePresentation {
  return { name, path: 'passive', contentMode: 'standard', hostPrompt: historyPrompt, waitingPrompt: '当前无需操作', historyPrompt, ...extra };
}
function setup(name: string, hostPrompt: string, historyPrompt: string, extra: CopyOptions = {}): RolePresentation {
  return { ...passive(name, historyPrompt, extra), path: 'setup', hostPrompt };
}
const preserve = { preservesAbility: true, passLabel: '本次不使用', emptyChoiceText: '你今晚保留了能力。', liveEmptyChoiceText: '该玩家今晚保留了能力。' };
const kill = (name: string, extra: CopyOptions = {}) => active(name, '杀害', '请选择一名要杀害的玩家：', extra);
const roleName = (id: string) => publicRoleDescription(id)!.name;
export const organGrinderChoice = { off: '保持清醒', on: '醉至黄昏' };

/** Display copy only: this table never creates actions, candidates, defaults or results. */
export const rolePresentation: Record<string, RolePresentation> = {
  wudaozhe: setup('悟道者','为悟道者选择一个未在场的外来者身份。','认知角色或最终身份已私下告知。'),
  xionghaizi: active('熊孩子','捣蛋',undefined,{rolePrompt:'请选择一个镇民角色。其能力将产生错误信息，直到下个黄昏。'}),
  niangjiushi: active('酿酒师','指定信息',undefined,{rolePrompt:'请选择一个镇民角色，再指定其下次获得的信息。'}),
  limao: active('狸猫','选择太子','请选择一名玩家。若他是善良角色且当夜被邪恶角色杀死，你们交换角色。'),
  mengpo: active('孟婆','选择玩家','可选择一名存活玩家。对方将私下决定失能或死亡。',{passLabel:'今晚不选'}),
  guhuoniao: kill('姑获鸟'),
  taowu: kill('梼杌'),
  jinweijun: passive('禁卫军','由说书人根据当前言论裁定。'),
  xizi: passive('戏子','私下与其他戏子互认。'),
  hundun: kill('混沌'),
  gudiao: active('蛊雕', '方向', undefined, { playerPrompt: '是否改变蛊毒的移动方向？全局限一次。', information: information('蛊雕', '本夜移动到的角色', '蛊毒标记移至') }),
  heshang: passive('和尚', '得知能力触发。'),
  qintianjian: informed('钦天监', '最近邪恶玩家的方向或等距', '最近邪恶玩家的方向'),
  yinyangshi: informed('阴阳师', '两名善良和两名邪恶角色', '以下四个角色中有两个在场'),
  nichen: active('逆臣', '结伴', '请选择另一名玩家。你们其中一人先死于处决时，另一人会在当晚转为邪恶。'),
  yishi: informed('驿使', '公开声明的角色当时是否在场', '你得知该角色在声明时是否在场'),
  ganshiren: passive('赶尸人', '邻近镇民首次死亡时仍表现为存活。'),
  jianning: kill('奸佞'),
  geling: active('歌伶', '观众', '从报名玩家中选择观众。'),
  chongfei: passive('宠妃', '说书人可以为你破例一次。'),
  tixingguan: informed('提刑官', '首次提名对象当时的角色', '你首次提名的玩家的角色'),
  yangguren: passive('养蛊人', '活着被提名后，提名者当晚死亡。'),
  shaxing: passive('煞星', '死亡后邻近存活玩家可能死亡。'),
  humeiniang: active('狐媚娘', '魅惑', '请选择一名玩家。如果你死于处决，他会在当晚变为邪恶。'),
  xuncha: active('巡察', '保护', undefined, {rolePrompt: '请选择两个善良角色，不能重复昨夜的任何一个。'}),
  jinyiwei: active('锦衣卫', '保护', '请选择一名玩家。若他即将死亡，你可能会替他死亡。'),
  dagengren: active('打更人', '距离', undefined, { playerPrompt: '猜测今晚首名将死玩家与你的距离。' }),
  qiongqi: kill('穷奇'),
  zhifu: informed('知府', '白天及今晚是否有非镇民死亡', '你得知今天白天及今晚的死亡情况'),
  bingbi: informed('秉笔', '一名符合死亡时段要求的玩家', '你得知以下玩家'),
  dianxiaoer: informed('店小二', '两名熟客', '以下两名熟客中有一人醉酒'),
  daoshi: active('道士', '驱邪', '请选择一名玩家。若他是恶魔且你因此死亡，他会醉酒至黎明。'),
  yinluren: active('引路人', '查验', '请选择一至三名其他玩家。', {
    information: information('引路人', '是否有邪恶玩家选择或影响了目标', '你得知今晚是否有邪恶玩家选择或影响了目标'),
  }),
  fangshi: active('方士', '夜晚', undefined, {
    playerPrompt: '请选择一个夜晚。届时你会得知对应数量的在场角色。',
    waitingPrompt: '等待{actor}选择夜晚…', information: information('方士', '在场角色', '你得知以下角色在场'),
  }),
  zhen: active('鸩', '用毒', undefined, { ...preserve, rolePrompt: '请选择一个镇民角色使其中毒并死亡，或保留能力。' }),
  baojun: kill('暴君', { passLabel: '今晚不攻击', emptyChoiceText: '你今晚没有攻击。' }),
  baojunlegacy: kill('暴君（旧）', { passLabel: '今晚不攻击', emptyChoiceText: '你今晚没有攻击。' }),
  bianlianshi: passive('变脸师', '裁定今天的疯狂表现。'),
  shusheng: passive('书生', '恶魔可以私下猜测书生。'),
  rulianshi: passive('入殓师', '处决后接任。'),
  huapi: active('画皮', '袭击', '请选择一名存活玩家。他会死亡，但仍被当作存活。'),
  langzhong: active('郎中', '问诊', '请选择另一名玩家，可以选择死者或上次的目标。', {
    information: information('郎中', '一个与目标能力有关的词语', '你得知的词语'),
  }),
  jiubao: setup('酒保', '请指定一名邻近的善良玩家醉酒。', '酒保使一名邻近的善良玩家醉酒。'),
  taotie: active('饕餮', '攻击', '请按攻击顺序选择任意数量的非旅行者或一名旅行者。也可以不选。', {
    passLabel: '今晚不攻击', emptyChoiceText: '你今晚没有攻击。',
  }),
  dianyuzhang: active('典狱长', '判罚', '请选择一至三名玩家，明晚对这组玩家判罚。'),
  banxian: passive('半仙', '夜间选择目标更换。'),
  qianke: active('掮客', '配对', '请选择两名存活玩家。若阵营相同，今晚指向一人的选择会转给另一人。'),
  shijie: passive('使节', '每夜可承接一次指向邪恶玩家的选择。'),
  washerwoman: informed('洗衣妇', '两名玩家与其中一人的镇民角色', '你得知以下两名玩家中有一人是该镇民角色：', { informationDefault: 'unique' }),
  librarian: informed('图书管理员', '两名玩家与其中一人的外来者角色（或没有外来者）', '你得知以下两名玩家中有一人是该外来者角色：', { informationDefault: 'unique' }),
  investigator: informed('调查员', '两名玩家与其中一人的爪牙角色', '你得知以下两名玩家中有一人是该爪牙角色：', { informationDefault: 'unique' }),
  chef: informed('厨师', '相邻邪恶玩家的对数', '你得知相邻邪恶玩家的对数为：'),
  empath: informed('共情者', '左右邻座中邪恶玩家的数量', '你今晚得知了邻座中邪恶玩家的数量为：'),
  fortuneteller: active('占卜师', '占卜', '请选择两名要占卜的玩家：', {
    liveTarget: { count: 2, prompt: '请让玩家指认两名要占卜的玩家。' },
    information: information('占卜师', '所选两人中是否有恶魔', '你得知这两人中是否有恶魔：', '这两人中是否有恶魔？'),
    hostTargetPrompt: '请选择一名善良玩家作为占卜师的干扰项。',
  }),
  undertaker: informed('送葬者', '今天被处决玩家的角色', '你得知今天被处决的玩家及其角色：'),
  monk: active('僧侣', '保护', '请选择一名除你以外要保护的玩家：', {
    liveTargetPrompt: '请选择一名除自己以外要保护的玩家：',
    liveTarget: { count: 1, prompt: '请让玩家指认除自己外要保护的一名玩家。' },
  }),
  ravenkeeper: active('守鸦人', '查验', '请选择一名玩家，得知其角色：', {
    submittedPrompt: '你选择了查验这名玩家：',
    waitingPrompt: '等待{actor}选择要查验的玩家…',
    information: information('守鸦人', '所选玩家的角色', '你得知所选玩家的角色是：'),
  }),
  virgin: passive('贞洁者', '贞洁者首次被提名：'),
  slayer: passive('猎手', '猎手发动了技能：', { targetPrompt: '请选择一名玩家发动猎手技能：', submittedPrompt: '你选择了对这名玩家发动技能：' }),
  soldier: passive('士兵', '士兵的能力抵挡了恶魔的袭击：'),
  mayor: passive('镇长', '镇长的能力已触发：', { hostTargetPrompt: '镇长即将在夜间死亡，请选择一名其他存活玩家替死（或不替死）：' }),
  clockmaker: informed('钟表匠', '恶魔与最近爪牙之间的距离', '你得知恶魔与最近爪牙的距离为：'),
  dreamer: active('筑梦师', '查看', '请选择一名除你和旅行者以外的玩家：', {
    liveTargetPrompt: '请选择一名除自己和旅行者以外的玩家：',
    liveTarget: { count: 1, prompt: '请让玩家指认除自己和旅行者外的一名玩家。' },
    submittedPrompt: '你今晚选择了查看这名玩家：',
    hostPrompt: '筑梦师选择查看：',
    waitingPrompt: '等待{actor}选择要查看的玩家…',
    historyPrompt: '筑梦师选择查看：',
    information: information('筑梦师', '所选玩家对应的一善一恶两个角色', '你得知所选玩家是以下两个角色之一：'),
  }),
  snakecharmer: active('舞蛇人', '查验', '请选择一名存活玩家：', {
    submittedPrompt: '你今晚选择了这名玩家：',
    hostPrompt: '舞蛇人选择了：',
    waitingPrompt: '等待{actor}选择一名存活玩家…',
    historyPrompt: '舞蛇人选择了：',
  }),
  mathematician: informed('数学家', '因其他角色能力而产生异常的玩家人数', '你得知今天因其他角色能力而产生异常的玩家人数为：', {
    information: {
      subject: '异常人数',
      prompt: '请核定因其他角色能力而产生异常的玩家人数，并选择告知数字：',
      received: '你得知今天因其他角色能力而产生异常的玩家有 {count} 名：',
      history: '已告知{actor}异常人数为 {count}（核定 {referenceCount}）：',
    },
  }),
  flowergirl: informed('卖花女孩', '今天是否有恶魔投票', '你得知今天是否有恶魔投票：'),
  towncrier: informed('城镇公告员', '今天是否有爪牙发起提名', '你得知今天是否有爪牙发起提名：'),
  oracle: informed('神谕者', '已死亡玩家中的邪恶数量', '你得知已死亡玩家中的邪恶数量为：'),
  amnesiac: amnesiacPresentation,
  atheist: atheistPresentation,
  savant: informed('博学者', '今天的两条信息', '你得知了以下两条信息：', {
    contentMode: 'editor',
    playerPrompt: '你可以私下向说书人获取两条信息：',
    submittedPrompt: '你今天向说书人请求了两条信息：',
    information: { subject: '两条信息', prompt: '请为博学者填写两条信息，并标注各自真假：', received: '你得知了以下两条信息：', history: '已告知{actor}以下两条信息：' },
  }),
  seamstress: active('女裁缝', '比较阵营', '请选择另外两名玩家，或保留能力：', {
    ...preserve,
    submittedPrompt: '你今晚选择比较这两名玩家的阵营：',
    waitingPrompt: '等待{actor}选择两名玩家…',
    information: information('女裁缝', '所选两名玩家的阵营是否相同', '你得知这两名玩家的阵营是否相同：'),
  }),
  philosopher: active('哲学家', '获得能力', undefined, {
    ...preserve,
    rolePrompt: '请选择一个善良角色以获得其能力，或保留能力：',
    submittedPrompt: '你今晚选择获得以下角色的能力：',
    hostPrompt: '哲学家选择获得以下角色的能力：',
    waitingPrompt: '等待{actor}选择要获得能力的角色…',
    historyPrompt: '哲学家选择获得以下角色的能力：',
    hostTargetPrompt: '请选择一名拥有该角色的玩家醉酒：',
  }),
  artist: informed('艺术家', '问题的回答', '你得到的回答是：', {
    contentMode: 'editor',
    playerPrompt: '请输入一个要私下询问说书人的是非问题：',
    submittedPrompt: '你提出的问题是：',
    information: { subject: '问题回答', prompt: '请裁定艺术家问题的真实答案，并选择实际告知：', received: '你得到的回答是：', history: '艺术家提问「{question}」，已告知：{answer}（真实：{referenceAnswer}）' },
  }),
  juggler: informed('杂耍艺人', '昨天猜测正确的数量', '你得知昨天猜测正确的数量为：', {
    playerPrompt: '请填写要公开猜测的玩家与角色：',
    submittedPrompt: '你公开提交了以下猜测：',
  }),
  sage: informed('贤者', '杀死自己的恶魔所在的两名玩家', '你得知杀死你的恶魔在以下两名玩家之中：', {
    hostTargetPrompt: '请选择告知贤者的两名玩家：',
    information: { subject: '两名玩家', prompt: '请选择告知贤者的两名玩家：', received: '你得知杀死你的恶魔在以下两名玩家之中：', history: '已告知{actor}恶魔在以下两名玩家之中：' },
  }),
  balloonist: informed('气球驾驶员', '今晚的玩家', '你今晚得知的玩家是：', {
    hostTargetPrompt: '请选择今晚要告知气球驾驶员的玩家：',
    information: { subject: '一名玩家', prompt: '请选择今晚要告知气球驾驶员的玩家：', received: '你今晚得知的玩家是：', history: '已告知{actor}以下玩家：' },
  }),
  grandmother: informed('祖母', '孙子及其角色', '你得知了你的孙子及其角色：', { hostTargetPrompt: '请为祖母选择一名善良玩家作为孙子：' }),
  sailor: active('水手', '共饮', '请选择一名存活玩家与你共饮：', {
    liveTargetPrompt: '请选择一名与水手共饮的存活玩家：',
    liveTarget: { count: 1, prompt: '请让玩家指认一名共饮的存活玩家。' },
    submittedPrompt: '你今晚选择与这名玩家共饮：',
    hostPrompt: '水手选择共饮，请指定醉酒者：',
    waitingPrompt: '等待{actor}选择共饮玩家…',
    historyPrompt: '水手选择共饮：',
    hostTargetPrompt: '请指定水手本次共饮中的醉酒者：',
  }),
  chambermaid: active('侍女', '查验', '请选择除自己以外的两名存活玩家：', {
    liveTarget: { count: 2, prompt: '请让玩家指认除自己外的两名存活玩家。' },
    submittedPrompt: '你今晚选择了这两名玩家：',
    hostPrompt: '侍女选择了：',
    waitingPrompt: '等待{actor}选择两名存活玩家…',
    historyPrompt: '侍女选择了：',
    information: information('侍女', '所选两名玩家中因自身能力醒来的人数', '你得知这两名玩家中因自身能力醒来的人数为：'),
  }),
  exorcist: active('驱魔人', '驱魔', '请选择一名与昨晚不同的玩家：'),
  innkeeper: active('旅店老板', '保护', '请选择两名玩家，让他们今晚不会死亡：', {
    submittedPrompt: '你今晚选择保护这两名玩家：',
    hostPrompt: '旅店老板选择保护，请指定其中一人醉酒：',
    hostTargetPrompt: '请从旅店老板选择的两名玩家中指定一人醉酒：',
  }),
  gambler: active('赌徒', '猜测角色', '请选择一名要猜测角色的玩家：', {
    liveTarget: { count: 1, prompt: '请让玩家指认一名玩家，再猜测其角色。' },
    rolePrompt: '请猜测这名玩家的角色：',
    submittedPrompt: '你今晚猜测了这名玩家的角色：',
    hostPrompt: '赌徒猜测了这名玩家的角色：',
    waitingPrompt: '等待{actor}选择目标并猜测角色…',
    historyPrompt: '赌徒猜测了这名玩家的角色：',
  }),
  gossip: passive('造谣者', '造谣者公开说了这句话：', {
    contentMode: 'editor',
    playerPrompt: '请输入今天要公开声明的内容：',
    submittedPrompt: '你公开声明了：',
    hostTargetPrompt: '造谣者声明为真，请选择今晚因此死亡的玩家：',
  }),
  courtier: active('侍臣', '灌醉', undefined, {
    ...preserve,
    rolePrompt: '请选择一个角色使其醉酒三天三夜，或保留能力：',
    submittedPrompt: '你今晚选择使以下角色醉酒：',
    hostPrompt: '侍臣选择使以下角色醉酒：',
    waitingPrompt: '等待{actor}选择要灌醉的角色…',
    historyPrompt: '侍臣选择使以下角色醉酒：',
  }),
  professor: active('教授', '复活', '请选择一名已死亡的玩家，或保留能力：', {
    ...preserve,
    submittedPrompt: '你今晚选择复活这名玩家：',
  }),
  minstrel: passive('吟游诗人', '吟游诗人的能力已触发：'),
  tealady: passive('茶艺师', '茶艺师保护了邻座，本次不会死亡：'),
  pacifist: passive('和平主义者', '和平主义者的能力已裁定：'),
  fool: passive('弄臣', '弄臣的首次免死已触发：'),
  noble: informed('贵族', '三名玩家', '你得知以下三名玩家中恰有一名邪恶玩家：', { hostTargetPrompt: '请选择告知贵族的三名玩家：' }),
  steward: informed('事务官', '一名善良玩家', '你得知以下玩家是善良的：', { hostTargetPrompt: '请选择告知事务官的一名善良玩家：' }),
  knight: informed('骑士', '两名不是恶魔的玩家', '你得知以下两名玩家都不是恶魔：', { hostTargetPrompt: '请选择告知骑士的两名非恶魔玩家：' }),
  shugenja: informed('修行者', '最近邪恶玩家所在的方向', '你得知最近的邪恶玩家在以下方向：'),
  general: informed('将军', '当前局势', '你得知当前的局势是：', {
    information: { subject: '当前局势', prompt: '请告知将军当前哪一方更占优势：', received: '你得知当前的局势是：', history: '已告知将军当前局势：' },
  }),
  highpriestess: informed('女祭司', '今天最应当交谈的玩家', '你得知今天最应当交谈的玩家是：', { hostTargetPrompt: '请选择告知女祭司应当交谈的玩家：' }),
  nightwatchman: active('守夜人', '亮明身份', '请选择一名玩家，让他得知你是守夜人，或保留能力：', {
    ...preserve,
    liveTargetPrompt: '请选择一名要亮明守夜人身份的玩家，或保留能力：',
    submittedPrompt: '你今晚选择向这名玩家亮明身份：',
    hostPrompt: '守夜人选择向以下玩家亮明身份：',
    waitingPrompt: '等待{actor}选择要亮明身份的玩家…',
    historyPrompt: '守夜人选择向以下玩家亮明身份：',
  }),
  fisherman: informed('渔夫', '行动建议', '你获得了说书人的建议：', {
    contentMode: 'editor',
    playerPrompt: '你可以向说书人请求一条有助获胜的建议：',
    submittedPrompt: '你今天向说书人请求了建议：',
    information: { subject: '行动建议', prompt: '请向渔夫提供一条行动建议：', received: '你获得了说书人的建议：', history: '已向渔夫发送行动建议：' },
  }),
  acrobat: active('杂技演员', '观察', '请选择一名玩家（若其今晚醉酒或中毒，你会死亡）：', {
    liveTargetPrompt: '请选择一名要观察的玩家（若其今晚醉酒或中毒，杂技演员会死亡）：',
    submittedPrompt: '你今晚选择观察这名玩家：',
    hostPrompt: '杂技演员选择观察：',
    waitingPrompt: '等待{actor}选择要观察的玩家…',
    historyPrompt: '杂技演员选择观察：',
  }),
  farmer: passive('农夫', '农夫死亡，已指定新农夫：', { hostTargetPrompt: '农夫在夜间死亡，请选择一名存活的善良玩家成为新农夫：' }),
  king: informed('国王', '一个仍在场的存活角色', '你得知以下角色仍在场并存活：'),
  choirboy: informed('唱诗男孩', '杀死国王的恶魔', '你得知杀死国王的恶魔是：'),
  alsaahir: passive('戏法师', '戏法师指认的爪牙和恶魔是：'),
  princess: passive('公主', '公主阻止了今晚的恶魔击杀：'),
  magician: passive('魔术师', '魔术师已隐藏邪恶阵营的互认信息：'),
  poppygrower: passive('罂粟种植者', '罂粟种植者已隐藏恶魔与爪牙的互认信息：'),
  butler: active('管家', '主人', '请选择一名除你以外的玩家作为明天的主人：', {
    liveTargetPrompt: '请选择一名除自己以外的玩家作为明天的主人：',
    liveTarget: { count: 1, prompt: '请让玩家指认除自己外的一名玩家作为明天的主人。' },
    submittedPrompt: '你今晚选择的主人是：',
    hostPrompt: '管家选择的主人是：',
    waitingPrompt: '等待{actor}选择主人…',
    historyPrompt: '管家选择的主人是：',
  }),
  drunk: setup('酒鬼', '请选择酒鬼自以为是的镇民角色：', '已设置酒鬼的假镇民身份：'),
  recluse: passive('陌客', '这次把陌客视为：'),
  saint: passive('圣徒', '圣徒被处决，邪恶阵营获胜：'),
  mutant: passive('畸形秀演员', '你对畸形秀演员是否暴露外来者身份的判断是：'),
  sweetheart: passive('心上人', '心上人死亡，一名玩家已醉酒：', { hostTargetPrompt: '心上人死亡，请选择一名玩家使其持续醉酒：' }),
  barber: passive('理发师', '理发师死亡，恶魔可选择交换两名玩家的角色：', { hostTargetPrompt: '请选择一名存活恶魔，由其决定是否交换角色：' }),
  klutz: passive('呆瓜', '呆瓜公开选择了：', { targetPrompt: '请选择一名你认为是善良阵营的存活玩家：', liveTargetPrompt: '请选择一名该玩家认为善良的存活玩家：', submittedPrompt: '你公开选择了这名玩家：' }),
  goon: passive('莽夫', '莽夫的能力已触发：'),
  lunatic: setup('疯子', '请选择疯子自以为是的恶魔角色：', '已设置疯子的假恶魔身份：'),
  moonchild: passive('月之子', '月之子公开选择了：', { targetPrompt: '请选择一名存活玩家：', submittedPrompt: '你公开选择了这名玩家：' }),
  tinker: passive('修补匠', '你对修补匠生死的决定是：'),
  snitch: passive('告密者', '告密者已向爪牙发送伪装角色：', { liveHostPrompt: '告密者已向爪牙告知伪装角色：', liveHistoryPrompt: '告密者已向爪牙告知伪装角色：' }),
  poisoner: active('投毒者', '下毒', '请选择一名玩家，使其今晚和明天白天中毒：', {
    liveTarget: { count: 1, prompt: '请让玩家指认一名今晚下毒的玩家。' },
  }),
  widow: active('寡妇', '下毒', '请选择一名玩家，使其持续中毒：', {
    hostTargetPrompt: '请选择一名善良玩家得知寡妇在场：',
  }),
  spy: informed('间谍', '今晚的魔典', '你今晚查看了魔典。', {
    waitingPrompt: '正在准备今晚的魔典…',
    hostPrompt: '请准备向间谍展示的魔典：',
    historyPrompt: '间谍已查看今晚的魔典：',
  }),
  'scarlet-woman': passive('红唇女郎', '红唇女郎已接任成为恶魔：'),
  baron: setup('男爵', '男爵在场，外来者人数已增加：', '男爵在场，外来者人数已增加：'),
  assassin: active('刺客', '刺杀', '请选择一名要刺杀的玩家，或保留能力：', preserve),
  devilsadvocate: active('魔鬼代言人', '保护', '请选择一名与昨晚不同的存活玩家，使其明天不会被处决死亡：'),
  godfather: active('教父', '杀害', '今天有外来者死亡，请选择一名要杀害的玩家：', {
    information: information('教父', '在场的外来者角色', '你得知在场的外来者角色有：'),
  }),
  mastermind: passive('主谋', '主谋的能力已触发：'),
  eviltwin: informed(roleName('eviltwin'), '对立双子的身份', '你得知对立双子的身份是：'),
  witch: active('女巫', '诅咒', '请选择一名要诅咒的玩家：'),
  cerenovus: active('洗脑师', '洗脑', '请选择一名今晚要洗脑的玩家：', {
    rolePrompt: '请选择其明天需要疯狂扮演的角色：',
    hostPrompt: '洗脑师选择让以下玩家明天疯狂扮演指定角色：',
  }),
  pithag: active('麻脸巫婆', '变更角色', '请选择一名要变更角色的玩家：', {
    waitingPrompt: '等待{actor}选择要变更角色的玩家…',
    rolePrompt: '请选择希望其变成的角色：',
    submittedPrompt: '你今晚选择变更这名玩家的角色：',
    hostPrompt: '麻脸巫婆选择变更角色：',
    historyPrompt: '麻脸巫婆选择变更角色：',
    hostTargetPrompt: '今晚创造了新恶魔，请选择额外死亡的玩家（或不选）：',
  }),
  fearmonger: active('恐惧之灵', '恐惧', '请选择一名玩家作为恐惧目标：', {
    submittedPrompt: '你今晚选择了恐惧目标：',
    hostPrompt: '恐惧之灵选择了恐惧目标：',
    waitingPrompt: '等待{actor}选择恐惧目标…',
    historyPrompt: '恐惧之灵选择了恐惧目标：',
  }),
  xaan: setup('限', '请选择限的初始外来者数量：', '限已使所有镇民中毒：'),
  goblin: passive('哥布林', '哥布林声明已记录：', { playerPrompt: '请公开声明你是哥布林：', submittedPrompt: '你已公开声明你是哥布林。' }),
  harpy: active('鹰身女妖', '指认', '请先选明天要指认他人的玩家，再选要被指认为邪恶的玩家。', {
    submittedPrompt: '你依次选择的指认者和被指认者是：',
    waitingPrompt: '等待{actor}选择指认者和被指认者…',
    historyPrompt: '鹰身女妖依次选择的指认者和被指认者是：',
  }),
  imp: kill('小恶魔'),
  deathruler: kill('死神', {
    passLabel: '今晚不选', emptyChoiceText: '你今晚没有选择目标。', liveEmptyChoiceText: '死神今晚没有选择目标。',
  }),
  pukka: active('普卡', '下毒', '请选择一名要下毒的玩家：', { historyPrompt: '普卡选择下毒：' }),
  zombuul: kill('僵怖', { targetPrompt: '今天白天无人死亡，请选择一名要杀害的玩家：' }),
  shabaloth: kill('沙巴洛斯', {
    targetPrompt: '请选择一名要杀害的玩家：',
    submittedPrompt: '你今晚选择杀害：',
    hostTargetPrompt: '请选择一名昨晚选过且已死亡的玩家复活（或不复活）：',
    historyPrompt: '沙巴洛斯选择杀害：',
  }),
  po: kill('珀', {
    targetPrompt: '请选择一名要杀害的玩家，或留空蓄力：',
    submittedPrompt: '你今晚选择杀害：',
    passLabel: '本次蓄力', emptyOptionLabel: '本次蓄力',
    emptyChoiceText: '你今晚选择了蓄力。',
    liveEmptyChoiceText: '该玩家今晚选择了蓄力。',
    historyPrompt: '珀今晚的选择是：',
  }),
  fanggu: kill('方古'),
  'no-dashii': kill(roleName('no-dashii')),
  vortox: kill('涡流', { historyPrompt: '涡流选择杀害：' }),
  vigormortis: kill('亡骨魔', { hostTargetPrompt: '请选择被杀爪牙邻座的一名镇民中毒：', historyPrompt: '亡骨魔选择杀害：' }),
  ojo: active('奥赫', '袭击角色', undefined, {
    rolePrompt: '请选择一个要袭击的角色：',
    submittedPrompt: '你今晚选择袭击以下角色：',
    hostPrompt: '奥赫选择袭击以下角色：',
    waitingPrompt: '等待{actor}选择要袭击的角色…',
    historyPrompt: '奥赫选择袭击以下角色：',
  }),
  bountyhunter: informed('赏金猎人', '一名邪恶玩家', '你得知以下玩家是邪恶阵营：', {
    preparationResult: '指定转为邪恶阵营的镇民：',
  }),
  huntsman: active('巡山人', '寻找落难少女', '请选择一名存活玩家，或保留能力：', {
    ...preserve,
    waitingPrompt: '等待{actor}选择要寻找的玩家…',
    submittedPrompt: '你今晚选择寻找这名玩家：',
    hostRolePrompt: '巡山人命中了落难少女，请为落难少女选择一个新的不在场镇民角色：',
  }),
  damsel: passive('落难少女', '落难少女的能力已触发：', {
    information: information('爪牙', '落难少女在场', '你得知落难少女在场：'),
  }),
  puzzlemaster: passive('解谜大师', '解谜大师猜测了醉酒玩家：', {
    preparationResult: '因解谜大师而持续醉酒的玩家：',
    hostTargetPrompt: '请选择因解谜大师而持续醉酒的玩家：',
    information: information('解谜大师', '恶魔玩家（猜错则为错误信息）', '你得知的恶魔玩家是：'),
  }),
  ogre: active('食人魔', '结交', '请选择另一名玩家，你将变成其阵营（不会得知结果）：', {
    liveTargetPrompt: '请选择另一名玩家（食人魔将变成其阵营，不会得知结果）：',
    submittedPrompt: '你选择了以下玩家：',
    hostPrompt: '食人魔选择了：',
    waitingPrompt: '等待{actor}选择一名玩家…',
    historyPrompt: '食人魔选择了：',
  }),
  marionette: setup('提线木偶', '请选择提线木偶自以为是的善良角色：', '提线木偶的认知身份已确定：'),
  mezepheles: informed(roleName('mezepheles'), '秘密词', '你得知的秘密词是：'),
  lleech: kill('痢蛭', {
    hostTargetPrompt: '痢蛭需要选择一名存活玩家作为宿主：',
    historyPrompt: '痢蛭今晚选择了：',
  }),
  yaggababble: informed('牙噶巴卜', '秘密短语', '你得知的秘密短语是：', {
    hostTargetPrompt: '牙噶巴卜说出了秘密短语。谁会因此死亡？也可以不选。',
  }),
  plaguedoctor: passive('瘟疫医生', '瘟疫医生死亡，说书人选择了以下爪牙能力：', {
    hostRolePrompt: '瘟疫医生死亡，请选择一个爪牙能力：',
  }),
  boffin: informed(roleName('boffin'), '恶魔获得的额外善良能力', '你得知恶魔额外获得了以下善良角色的能力：', {
    preparationResult: '为恶魔选定的能力：',
    hostRolePrompt: '请为恶魔选择一个不在场的善良角色能力：',
  }),
  pixie: informed('小精灵', '一个镇民角色', '你得知场上存在以下镇民角色：', {
    hostPrompt: '请选择一个要告诉小精灵的镇民角色。',
  }),
  hermit: passive('隐士', '隐士同时拥有剧本上其他外来者的能力：'),
  lycanthrope: active(roleName('lycanthrope'), '袭击', '请选择一名要袭击的存活玩家。', {
    preparationResult: '查验阵营时会被视为邪恶的玩家：',
    hostTargetPrompt: '请选择一名善良玩家。查验阵营时，这名玩家会被视为邪恶。',
  }),
  preacher: active('传教士', '传教', '你今晚要向谁传教？', {
    liveTargetPrompt: '传教士今晚要向谁传教？',
    waitingPrompt: '等待{actor}选择传教对象…',
    submittedPrompt: '你今晚选择向这名玩家传教：',
  }),
  cannibal: passive('食人族', '食人族继承了最近因处决而死玩家的能力：'),
  alchemist: informed('炼金术士', '炼金配方', '你的炼金配方是：', {
    preparationResult: '选定的炼金配方：',
    hostRolePrompt: '请为炼金术士选择一份配方：',
  }),
  villageidiot: active('村夫', '查验阵营', '请选择一名玩家，得知其阵营：', {
    preparationResult: '持续醉酒的村夫：',
    hostTargetPrompt: '场上存在多名村夫，请选择其中一名永久醉酒：',
    information: information('村夫', '所选玩家的阵营', '你得知所选玩家的阵营是：'),
  }),
  lordoftyphon: kill('堤丰之首'),
  heretic: passive('异端分子', '异端分子使胜负结果反转：'),
  politician: passive('政客', '政客触发了终局责任裁决：'),
  zealot: passive('狂热者', '狂热者的投票要求已触发：'),
  engineer: active('工程师', '更换角色', undefined, {
    ...preserve,
    rolePrompt: '请选择一个爪牙或恶魔角色，或保留能力。',
    waitingPrompt: '等待{actor}选择爪牙或恶魔角色…',
    submittedPrompt: '你希望在场的角色是：',
    hostPrompt: '工程师选择的角色是：',
    historyPrompt: '工程师选择的新角色是：',
  }),
  hatter: passive('帽匠', '帽匠死亡，爪牙与恶魔可以选择更换角色：', {
    rolePrompt: '请选择一个同类型的新角色，或保留原角色。',
    waitingPrompt: '等待{actor}决定是否更换角色…',
    submittedPrompt: '你选择了更换为：',
    emptyChoiceText: '你选择了保持原有角色。',
    liveEmptyChoiceText: '该玩家选择了保持原有角色。',
    passLabel: '保留原角色',
    hostPrompt: '帽匠死亡，等待邪恶玩家决定是否更换角色：',
    liveHostPrompt: '帽匠死亡，记录邪恶玩家是否更换角色：',
  }),
  kazali: kill('卡扎力', {
    hostTargetPrompt: '首夜：卡扎力正在选定爪牙玩家及其角色：',
    rolePrompt: '请为所选玩家指定一个爪牙角色：',
    historyPrompt: '卡扎力今晚的选择是：',
  }),
  golem: passive('魔像', '魔像提名了非恶魔玩家并使其死亡：'),
  banshee: passive('报丧女妖', '报丧女妖死于恶魔袭击，现已公开并获得双票与两次提名资格：'),
  vizier: passive('维齐尔', '维齐尔在白天触发了立即处决裁定：', {
    hostPrompt: '维齐尔可决定是否立即处决当前被提名玩家：',
  }),
  organgrinder: active('街头风琴手', '醉酒', '你今晚要让自己醉酒吗？', {
    liveTargetPrompt: '街头风琴手今晚要让自己醉酒吗？',
    waitingPrompt: '等待{actor}决定是否让自己醉至黄昏…',
    submittedPrompt: '你今晚的选择是：',
    emptyChoiceText: organGrinderChoice.off,
    hostPrompt: '街头风琴手今晚的选择是：',
    historyPrompt: '街头风琴手今晚的选择是：',
  }),
  wraith: informed('幽魂', '夜间观察', '你看到了以下玩家醒来。'),
  riot: active('暴乱', '目标', '请选择一名此前没有为这项相克选过的存活善良玩家。', {
    submittedPrompt: '你为这项相克选择了以下玩家。',
    hostPrompt: '暴乱为这项相克选择了以下玩家。',
    historyPrompt: '暴乱为这项相克选择了以下玩家。',
    waitingPrompt: '等待{actor}选择一名存活的善良玩家…',
  }),
  leviathan: passive('利维坦', '利维坦在场（第 5 天黄昏或善良玩家累计被处决两次时邪恶获胜）：'),
  cultleader: passive('异教领袖', '异教领袖这次邀请的结果是：', {
    hostPrompt: '谁愿意加入异教领袖的教派？',
  }),
  psychopath: passive('精神病患者', '精神病患者在白天公开发动了击杀或猜拳对决：', {
    hostPrompt: '精神病患者这次选择了谁？',
  }),
  boomdandy: passive('炸弹人', '炸弹人死于处决，大家分别指向了：', {
    hostPrompt: '炸弹人死于处决，请所有玩家在倒数结束前指向一名存活玩家。',
  }),
  alhadikhia: active('哈迪寂亚', '决定生死', '请依次选择三名玩家，让他们各自决定生死。', {
    waitingPrompt: '等待{actor}依次选择三名玩家…',
    passLabel: '今晚不行动',
    emptyChoiceText: '你选择了今晚不行动。',
    liveEmptyChoiceText: '该玩家选择了今晚不行动。',
    submittedPrompt: '你今晚选择了以下三名玩家：',
    hostPrompt: '哈迪寂亚选择了以下三名玩家：',
    historyPrompt: '哈迪寂亚选中的三人分别选择了：',
  }),
  legion: kill('军团', {
    hostTargetPrompt: '军团在场，请由说书人选择今晚被杀害的玩家（或不选）：',
    historyPrompt: '军团今晚的目标是：',
  }),
  'lil-monsta': passive('小怪宝', '爪牙们正在决定今晚由谁照看小怪宝：', {
    targetPrompt: '请选择今晚照看小怪宝的玩家：',
    submittedPrompt: '你提议由以下玩家照看小怪宝：',
    hostTargetPrompt: '请由说书人决定小怪宝今晚的杀害目标（或不选）：',
    hostPrompt: '今晚由谁照看小怪宝？',
  }),
  summoner: active('召唤师', '召唤恶魔', '请选择一名将成为恶魔的玩家。', {
    rolePrompt: '请选择要召唤的恶魔角色。',
    waitingPrompt: '等待{actor}选择将成为恶魔的玩家…',
    submittedPrompt: '你选择召唤的恶魔是：',
    emptyChoiceText: '等到明晚',
    hostPrompt: '召唤师正在选定新恶魔的人选与角色：',
    historyPrompt: '召唤师今晚的选择是：',
  }),
};
