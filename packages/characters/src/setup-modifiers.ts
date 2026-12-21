import type { SetupModifier } from '@ticktale/core';

/**
 * CharacterSkills.md 中全部 13 条方括号设置。完整角色插件实现时导入自己的
 * setup 声明；这份清单不注册运行时角色，也不冒充已经完成其余技能。
 *
 * 配置的解释逻辑在 core/rules/setup-character-rules.ts，通用 validator
 * 不认识这些官方角色 id。初始认知、首夜选择与信息送达不属于此处。
 */
export const characterSetupModifiers = {
  bountyhunter: {
    rules: ['one-evil-townsfolk'],
    requirements: [{
      id: 'evilTownsfolk', kind: 'seat', prompt: '请选择一名成为邪恶阵营的镇民',
      applies: view => !view.seats.some(player => view.registry.get(player.role)?.setup?.deferredMinionSetup),
      candidates: view => view.seats.filter(player => view.registry.get(player.role)?.team === 'townsfolk'
        && !view.registry.get(player.role)?.setup?.rules?.includes('replace-good-with-self'))
        .map(player => String(player.seat)),
    }],
  },
  balloonist: { outsiderDelta: [0, 1] }, // 气球驾驶员，由宿主显式选择
  huntsman: { extraRoles: ['damsel'] }, // 巡山人
  choirboy: { extraRoles: ['king'] }, // 唱诗男孩（镇民）
  atheist: { rules: ['no-evil-characters'] }, // 无神论者
  godfather: { outsiderDelta: [-1, 1] }, // 教父，由宿主显式选择
  marionette: { rules: ['demon-neighbor'] }, // 提线木偶
  baron: { outsiderDelta: 2 }, // 男爵
  xaan: { outsiderDelta: 'any' }, // 限
  fanggu: { outsiderDelta: 1 }, // 方古
  ganshiren: { outsiderDelta: -1 }, // 赶尸人
  qiongqi: { outsiderDelta: 1 }, // 穷奇
  vigormortis: { outsiderDelta: -1 }, // 亡骨魔
  riot: {}, // 暴乱在第三夜替换爪牙，开局保留正常配置。
  lilmonsta: { minionDelta: 1 }, // 小怪宝：只采用正文明确写出的 +1 爪牙
  legion: { rules: ['majority-self'] }, // 军团：按“半数以上”至少占一半
} as const satisfies Readonly<Record<string, SetupModifier>>;
