# 开局设置校验与角色技能审计

事实来源：[角色技能正文](../../../../reference/rules/CharacterSkills.md)与[房间准备阶段](../../design/ui/requirements/03-房间准备阶段.md) §4.2 标准人数表。本轮通读 122 个角色正文，覆盖全部 14 条方括号配置；行动顺序表只有名字、没有技能正文的角色列为缺项，不按名字猜规则。

## 宿主入口

`@ticktale/core` 导出 `validateGameSetup(input, registry)` 与 `assertGameSetup(input, registry)`。

同时保留远端已发布的 `validateSetup({ script, seats, outsiderChoices? }, { registry })`、`assertValidSetup`、`SetupError`、`baseSetupComposition` 和 `expectedSetupComposition`。结构入口检查剧本人数范围，兼容 `StartGameRequest`；允许未选中的未注册候选，不检查 alignment，并保留当前不启用旅行者的边界。严格入口用于明确选择的最终真相校验，要求实际 alignment 与完整已注册剧本角色。两者共享结构、依赖和配比内核，不能把结构校验误当成最终阵营验证。

```ts
import { assertGameSetup, validateGameSetup } from '@ticktale/core';

// players 是房间层已经选好的最终真实指派，seat 为局内身份。
const input = {
  players: assignedPlayers,
  scriptRoles: selectedScript.roleIds,
  outsiderChoices: new Map([[godfatherSeat, 1]]),
};
const result = validateGameSetup(input, registry);
// result: { ok, issues: [{code, path, message}], actual, expected }
assertGameSetup(input, registry); // 失败抛 GameSetupError，携带全部 issues。
```

`actual` 是真实镇民/外来者/爪牙/恶魔人数，`expected` 是当前声明与已选参数允许的配比列表。缺少教父等必需选择时仍返回合法候选预览，但 `ok` 为 false；不得把预览当成已批准开局。上述结果包含真实角色和座位信息，只供服务端/说书人使用。

结构入口的 `expected` 保持唯一配比对象或 null；新增 `expectedOptions` 返回全部候选。`expectedSetupComposition` 只有当不需额外决定且配比唯一时才返回对象，不猜教父选项、任意外来者或军团的完整指派。查询参数中的在场角色若未注册或契约非法，也返回 null，不再沿用远端首版“跳过未知在场角色”的行为；这不影响结构入口允许未选中的未实现剧本候选。`baseSetupComposition` 返回独立副本，不能通过返回值污染人数表。

校验器不随机抽取、不重排座位、不分发身份、不执行钩子、不修改状态。房间成员权限与所有座位是否坐满由房间层验证；`validateSetup` 直接校验剧本人数范围，严格入口应在房间范围检查后使用。core 基础人数仅支持需求表的 5–15 名非旅行者。严格内核支持旅行者不计入基础人数表、仍占实际座位并影响相邻关系；结构入口按当前版本拒绝旅行者，fabled 在两者都不能占玩家座位。

## 模块边界

- `core/rules/setup.ts`：保留公开结构 API、脚本范围和配比查询，适配为共享内核请求并保留错误细节。
- `core/rules/game-setup.ts`：两种校验共享的结构/依赖内核，提供严格最终指派入口。
- `core/rules/setup-composition.ts`：唯一标准人数表，返回独立副本。
- `core/rules/setup-character-rules.ts`：解释插件声明中的配比/阵营/邻座规则，不读取官方角色 ID。
- `core/plugin/character-plugin.ts` 的 `SetupModifier`：固定或可选 `outsiderDelta`、`'any'`、固定 `minionDelta`、`extraRoles`、`rules`。插件契约校验非法声明。
- `characters/src/setup-modifiers.ts`：14 个技能正文中的配置声明。未来完整角色插件导入自己的 setup；这份文件不把未实现的角色注册进 `officialCharacters`。

只有真实在场的角色激活 setup；只在剧本候选池中的角色不激活。必带角色允许从原剧本角色向外引入依赖，但不能靠两个非法场外角色互相担保。重复角色通常拒绝，只有暴乱/军团的对应声明允许自身重复。

## 配置调整语义

| 角色 | 声明 | 本轮校验 |
|---|---|---|
| 赏金猎人 | `one-evil-townsfolk` | 恰好一名真实镇民以邪恶阵营开局；不把他算成爪牙 |
| 气球驾驶员 | `outsiderDelta: [0, 1]` | 宿主选择维持配比，或将一个镇民名额改为外来者 |
| 巡山人 | `extraRoles: ['damsel']` | 真实落难少女必须在场；必要时提高外来者名额下限，不新增座位 |
| 唱诗男孩 | `extraRoles: ['king']` | 真实国王必须在场；唱诗男孩本身是镇民 |
| 无神论者 | `no-evil-characters` | 零爪牙、零恶魔，相应名额转镇民，开局无邪恶阵营 |
| 教父 | `outsiderDelta: [-1, 1]` | 宿主显式选 -1 或 +1；不自行随机或默认其中一个 |
| 提线木偶 | `demon-neighbor` | 真实座位环上紧邻真实恶魔；不跳过旅行者，不用登记身份 |
| 男爵 | `outsiderDelta: 2` | 外来者 +2，镇民相应减少 |
| 限 | `outsiderDelta: 'any'` | 外来者任意数量，其他类别仍按目标配比；初始外来者数可由 actual 交给插件记账 |
| 方古 | `outsiderDelta: 1` | 外来者 +1，镇民相应减少 |
| 亡骨魔 | `outsiderDelta: -1` | 外来者 -1，合计下限为零 |
| 暴乱 | `replace-minions-with-self` | 基础爪牙名额换为暴乱，加上基础恶魔名额；无普通爪牙和其他恶魔 |
| 小怪宝 | `minionDelta: 1` | 按正文明确写出的 +1 爪牙调整，镇民相应减少；保留常规恶魔名额，夜间保姆及非座位 token 模型另定 |
| 军团 | `majority-self` | 按正文“半数以上”解释为至少 `ceil(非旅行者人数/2)`；正文未规定其余配比，不推测额外限制 |

调整先合并再处理外来者下限，避免叠加顺序影响结果。`extraRoles` 是必须存在的独立真实角色；已经在场不会再塞入另一份。外来者/爪牙/恶魔的类别名额变化由镇民补足，总座位数恒定；若无法产生非负配比则拒绝。`'any'` 明确覆盖普通外来者数值限制，但不免除必带角色、阵营与结构检查。

不同整体配比模式同时出现时拒绝。军团正文未给数值调整的基数，军团与人数增减/任意外来者规则叠加会报 `conflicting-setup-rules`；规则补充后再扩展，不能静默忽略某个角色的声明。本轮遵循当前正文，上表对军团、小怪宝的口径不等于补齐外部规则书的所有规则。

## 初始化和运行时边界

准备期选择按两条契约分开：`setup.rules` 只描述完整座位表上的结构约束（配比、邻座等），`setup.requirements` 描述需要说书人给出的值（例如酒鬼的 `disguise`）。每个 requirement 的候选由插件用同步纯函数声明；候选只读剧本、当前座位预设与注册表，不产生决策、不修改状态。房间层把值按座位存进 `rolePresets[].choices`，缺失的选择进入准备清单并在开局前拦住；随机分发会在抽好配比后自动补齐候选，并最多重试 64 次整份座位表。开局时选择随 `setupChoices` 提交给引擎，引擎在创建权威状态前拒绝缺值、越界值、未声明键和空候选；房间不提供 choices 时（CLI 手玩）引擎跳过这段检查，由角色 `onSetup` 回退到发牌阶段向说书人提问。结构规则仍只在完整座位表上判，单座预设不做邻座检查。

不改变角色配比、也不在准备期收值的技能仍归运行时：

- 疯子、提线木偶：认知身份由身份送达方及角色状态维护，准备期没有独立的值选择。酒鬼的伪装镇民已是 `setup.requirements` 的 `disguise` 值，真实角色仍计入外来者，伪装镇民不是第二名玩家。
- 占卜师的善良干扰项、炼金术士的不在场爪牙能力、祖母的关联玩家、小精灵的在场镇民、镜像双子的对立玩家、解谜大师的醉酒目标：归插件自己的选择与记账。setup 不造决定、不施加醉毒。
- 国王、魔术师、罂粟种植者、告密者、落难少女、寡妇、维齐尔、利维坦：首夜互认、错误互认、隐藏互认或公开在场通报由插件/宿主完成，不在配比校验器中泄露身份。
- 狗狂的首夜目标、普卡/水手等首夜技能、限的初始外来者计数及后续中毒：归首夜执行与插件状态。
- 哲学家、工程师、舞蛇人、麻脸巫婆、理发师、方古、红唇女郎、农夫等游戏中换角/借用技能不重跑开局配比；角色变化归角色转换与夜晚/死亡执行器。

## 与远端实现的比较与保留

以远端 `4b0ca49` 的实现和本地首轮做行为比较后，保留 API 和有效约束，统一修复而非维护两套配比算法；随后到达的 `GameOptions` 与六项兼容测试一并保留。

| 比较项 | 最终保留 | 原因 |
|---|---|---|
| 对外接口与开局请求 | 保留远端 `validateSetup` / `assertValidSetup` / `SetupRequest` 等名字与结构 | 已被 `GameOptions` 使用，避免调用方迁移 |
| 剧本范围与未实现候选 | 保留远端结构入口的范围校验、允许未指派的未注册候选 | 支持逐步实现角色；严格真相入口仍要求完整注册 |
| 角色规则覆盖 | 保留本地 14 项声明与独立解释器 | 远端只有固定人数增减，缺候选、任意数量、特殊配比及座位例外 |
| 必带角色 | 使用本地的类别名额下限与实际在场校验 | 六人已有落难少女时，远端错误再要求第二名外来者 |
| 角色来源与契约 | 使用本地根植于剧本的依赖闭包及活跃插件契约校验 | 防止两个场外角色循环授权，拒绝非法插件声明 |
| 外来者负调整 | 合计后下限零，无法守恒的其他负名额仍拒绝 | 亡骨魔在原本零外来者的局不应被误判；调整旧测试用例以真正制造镇民负数 |
| 配比查询 | 保留远端查询能力，使用唯一共享表与计算函数 | 修复共享返回对象污染；不为缺少选择或完整指派的配置猜单个答案 |
| 阵营与旅行者 | 保留两个入口明确的政策边界 | 兼容现有结构请求，也保留本地更严格的最终指派验证能力 |
| 技能审计与资料冲突 | 保留本地逐角色审计及缺项清单 | 让未定义规则可见，避免把推测变成实现 |

## 逐角色核对

“常规运行时”表示正文没有额外的开局配比、强制在场或座位设置约束，其效果仍需各角色插件实现。以下列表按技能正文顺序，而非行动顺序表排序。

| 角色 | 技能正文位置 | 审计结论 |
|---|---|---|
| 洗衣妇 | CharacterSkills.md:5 | 常规运行时；正文无额外开局配置约束 |
| 图书管理员 | CharacterSkills.md:8 | 常规运行时；正文无额外开局配置约束 |
| 调查员 | CharacterSkills.md:11 | 常规运行时；正文无额外开局配置约束 |
| 厨师 | CharacterSkills.md:14 | 常规运行时；正文无额外开局配置约束 |
| 祖母 | CharacterSkills.md:17 | 关联善良玩家由插件选择 |
| 钟表匠 | CharacterSkills.md:20 | 常规运行时；正文无额外开局配置约束 |
| 贵族 | CharacterSkills.md:23 | 常规运行时；正文无额外开局配置约束 |
| 炼金术士 | CharacterSkills.md:26 | 不在场爪牙能力由插件选择 |
| 骑士 | CharacterSkills.md:29 | 常规运行时；正文无额外开局配置约束 |
| 赏金猎人 | CharacterSkills.md:32 | 开局一名邪恶镇民 |
| 小精灵 | CharacterSkills.md:37 | 在场镇民目标由插件首夜选择 |
| 事务官 | CharacterSkills.md:41 | 常规运行时；正文无额外开局配置约束 |
| 修行者 | CharacterSkills.md:44 | 常规运行时；正文无额外开局配置约束 |
| 食人族 | CharacterSkills.md:51 | 常规运行时；正文无额外开局配置约束 |
| 哲学家 | CharacterSkills.md:55 | 常规运行时；正文无额外开局配置约束 |
| 共情者 | CharacterSkills.md:60 | 常规运行时；正文无额外开局配置约束 |
| 数学家 | CharacterSkills.md:63 | 常规运行时；正文无额外开局配置约束 |
| 气球驾驶员 | CharacterSkills.md:66 | 可选外来者 +0 或 +1 |
| 将军 | CharacterSkills.md:69 | 常规运行时；正文无额外开局配置约束 |
| 女祭司 | CharacterSkills.md:72 | 常规运行时；正文无额外开局配置约束 |
| 占卜师 | CharacterSkills.md:77 | 善良干扰项由插件选择与记账 |
| 水手 | CharacterSkills.md:80 | 常规运行时；正文无额外开局配置约束 |
| 侍女 | CharacterSkills.md:83 | 常规运行时；正文无额外开局配置约束 |
| 筑梦师 | CharacterSkills.md:86 | 常规运行时；正文无额外开局配置约束 |
| 舞蛇人 | CharacterSkills.md:89 | 常规运行时；正文无额外开局配置约束 |
| 传教士 | CharacterSkills.md:92 | 常规运行时；正文无额外开局配置约束 |
| 侍臣 | CharacterSkills.md:97 | 常规运行时；正文无额外开局配置约束 |
| 教授 | CharacterSkills.md:100 | 常规运行时；正文无额外开局配置约束 |
| 女裁缝 | CharacterSkills.md:103 | 常规运行时；正文无额外开局配置约束 |
| 工程师 | CharacterSkills.md:106 | 常规运行时；正文无额外开局配置约束 |
| 巡山人 | CharacterSkills.md:109 | 必须有真实落难少女 |
| 守夜人 | CharacterSkills.md:112 | 常规运行时；正文无额外开局配置约束 |
| 僧侣 | CharacterSkills.md:117 | 常规运行时；正文无额外开局配置约束 |
| 驱魔人 | CharacterSkills.md:120 | 常规运行时；正文无额外开局配置约束 |
| 旅店老板 | CharacterSkills.md:123 | 常规运行时；正文无额外开局配置约束 |
| 赌徒 | CharacterSkills.md:126 | 常规运行时；正文无额外开局配置约束 |
| 半兽人 | CharacterSkills.md:129 | 常规运行时；正文无额外开局配置约束 |
| 送葬者 | CharacterSkills.md:134 | 常规运行时；正文无额外开局配置约束 |
| 卖花女孩 | CharacterSkills.md:137 | 常规运行时；正文无额外开局配置约束 |
| 城镇公告员 | CharacterSkills.md:140 | 常规运行时；正文无额外开局配置约束 |
| 神谕者 | CharacterSkills.md:143 | 常规运行时；正文无额外开局配置约束 |
| 贞洁者 | CharacterSkills.md:148 | 常规运行时；正文无额外开局配置约束 |
| 士兵 | CharacterSkills.md:152 | 常规运行时；正文无额外开局配置约束 |
| 镇长 | CharacterSkills.md:155 | 常规运行时；正文无额外开局配置约束 |
| 吟游诗人 | CharacterSkills.md:158 | 常规运行时；正文无额外开局配置约束 |
| 茶艺师 | CharacterSkills.md:161 | 常规运行时；正文无额外开局配置约束 |
| 和平主义者 | CharacterSkills.md:164 | 常规运行时；正文无额外开局配置约束 |
| 弄臣 | CharacterSkills.md:167 | 常规运行时；正文无额外开局配置约束 |
| 国王 | CharacterSkills.md:171 | 恶魔得知国王，由首夜插件通报 |
| 唱诗男孩 | CharacterSkills.md:174 | 必须有真实国王；自身为镇民 |
| 魔术师 | CharacterSkills.md:177 | 错误互认由首夜插件实现 |
| 无神论者 | CharacterSkills.md:180 | 无邪恶角色/阵营配置 |
| 猎手 | CharacterSkills.md:185 | 常规运行时；正文无额外开局配置约束 |
| 造谣者 | CharacterSkills.md:189 | 常规运行时；正文无额外开局配置约束 |
| 杂耍艺人 | CharacterSkills.md:192 | 常规运行时；正文无额外开局配置约束 |
| 异教领袖 | CharacterSkills.md:195 | 首夜及后续阵营变更归插件 |
| 博学者 | CharacterSkills.md:200 | 常规运行时；正文无额外开局配置约束 |
| 艺术家 | CharacterSkills.md:203 | 常规运行时；正文无额外开局配置约束 |
| 渔夫 | CharacterSkills.md:207 | 常规运行时；正文无额外开局配置约束 |
| 守鸦人 | CharacterSkills.md:213 | 常规运行时；正文无额外开局配置约束 |
| 贤者 | CharacterSkills.md:216 | 常规运行时；正文无额外开局配置约束 |
| 农夫 | CharacterSkills.md:219 | 常规运行时；正文无额外开局配置约束 |
| 罂粟种植者 | CharacterSkills.md:222 | 互认抑制/死亡后互认由插件实现 |
| 圣徒 | CharacterSkills.md:230 | 常规运行时；正文无额外开局配置约束 |
| 落难少女 | CharacterSkills.md:233 | 在场通报由插件送达 |
| 解谜大师 | CharacterSkills.md:239 | 醉酒目标与持续状态效果由插件管理 |
| 管家 | CharacterSkills.md:245 | 常规运行时；正文无额外开局配置约束 |
| 魔像 | CharacterSkills.md:250 | 常规运行时；正文无额外开局配置约束 |
| 酒鬼 | CharacterSkills.md:256 | 真实外来者；认知镇民由插件/送达方维护 |
| 疯子 | CharacterSkills.md:259 | 认知恶魔，由插件/送达方维护 |
| 月之子 | CharacterSkills.md:264 | 常规运行时；正文无额外开局配置约束 |
| 呆瓜 | CharacterSkills.md:267 | 常规运行时；正文无额外开局配置约束 |
| 陌客 | CharacterSkills.md:272 | 常规运行时；正文无额外开局配置约束 |
| 莽夫 | CharacterSkills.md:275 | 常规运行时；正文无额外开局配置约束 |
| 修补匠 | CharacterSkills.md:278 | 常规运行时；正文无额外开局配置约束 |
| 畸形秀演员 | CharacterSkills.md:281 | 常规运行时；正文无额外开局配置约束 |
| 心上人 | CharacterSkills.md:284 | 常规运行时；正文无额外开局配置约束 |
| 理发师 | CharacterSkills.md:288 | 常规运行时；正文无额外开局配置约束 |
| 瘟疫医生 | CharacterSkills.md:292 | 常规运行时；正文无额外开局配置约束 |
| 杂技演员 | CharacterSkills.md:296 | 常规运行时；正文无额外开局配置约束 |
| 异端分子 | CharacterSkills.md:299 | 常规运行时；正文无额外开局配置约束 |
| 政客 | CharacterSkills.md:302 | 常规运行时；正文无额外开局配置约束 |
| 告密者 | CharacterSkills.md:306 | 爪牙首夜伪装信息由插件送达 |
| 教父 | CharacterSkills.md:313 | 显式选择外来者 -1 或 +1 |
| 镜像双子 | CharacterSkills.md:316 | 对立阵营玩家关联由插件管理 |
| 灵言师 | CharacterSkills.md:319 | 常规运行时；正文无额外开局配置约束 |
| 间谍 | CharacterSkills.md:325 | 常规运行时；正文无额外开局配置约束 |
| 寡妇 | CharacterSkills.md:328 | 首夜魔典/中毒/在场通报由插件处理 |
| 刺客 | CharacterSkills.md:333 | 常规运行时；正文无额外开局配置约束 |
| 投毒者 | CharacterSkills.md:338 | 常规运行时；正文无额外开局配置约束 |
| 魔鬼代言人 | CharacterSkills.md:341 | 常规运行时；正文无额外开局配置约束 |
| 女巫 | CharacterSkills.md:344 | 常规运行时；正文无额外开局配置约束 |
| 洗脑师 | CharacterSkills.md:347 | 常规运行时；正文无额外开局配置约束 |
| 鹰身女妖 | CharacterSkills.md:350 | 常规运行时；正文无额外开局配置约束 |
| 恐惧之灵 | CharacterSkills.md:353 | 常规运行时；正文无额外开局配置约束 |
| 麻脸巫婆 | CharacterSkills.md:358 | 常规运行时；正文无额外开局配置约束 |
| 哥布林 | CharacterSkills.md:363 | 常规运行时；正文无额外开局配置约束 |
| 维齐尔 | CharacterSkills.md:366 | 公开角色由插件/宿主送达 |
| 精神病患者 | CharacterSkills.md:369 | 常规运行时；正文无额外开局配置约束 |
| 提线木偶 | CharacterSkills.md:374 | 真实恶魔邻座；认知另外处理 |
| 男爵 | CharacterSkills.md:379 | 外来者 +2 |
| 红唇女郎 | CharacterSkills.md:382 | 常规运行时；正文无额外开局配置约束 |
| 主谋 | CharacterSkills.md:385 | 常规运行时；正文无额外开局配置约束 |
| 炸弹人 | CharacterSkills.md:388 | 常规运行时；正文无额外开局配置约束 |
| 街头风琴手 | CharacterSkills.md:391 | 常规运行时；正文无额外开局配置约束 |
| 限 | CharacterSkills.md:394 | 任意外来者数；初始数由插件记账 |
| 普卡 | CharacterSkills.md:403 | 首夜中毒为运行时效果，不改变开局配置 |
| 狗狂 | CharacterSkills.md:407 | 首夜目标与中毒归插件，不推断痢蛭别名 |
| 小恶魔 | CharacterSkills.md:413 | 常规运行时；正文无额外开局配置约束 |
| 僵怖 | CharacterSkills.md:417 | 常规运行时；正文无额外开局配置约束 |
| 沙巴洛斯 | CharacterSkills.md:420 | 常规运行时；正文无额外开局配置约束 |
| 方古 | CharacterSkills.md:423 | 外来者 +1；游戏中转换另处理 |
| 诺·达鲺 | CharacterSkills.md:428 | 常规运行时；正文无额外开局配置约束 |
| 涡流 | CharacterSkills.md:432 | 常规运行时；正文无额外开局配置约束 |
| 亡骨魔 | CharacterSkills.md:436 | 外来者 -1 |
| 奥赫 | CharacterSkills.md:443 | 常规运行时；正文无额外开局配置约束 |
| 珀 | CharacterSkills.md:448 | 常规运行时；正文无额外开局配置约束 |
| 暴乱 | CharacterSkills.md:453 | 爪牙名额换为暴乱 |
| 小怪宝 | CharacterSkills.md:456 | 按正文 +1 爪牙；保姆/非座位模型另定 |
| 军团 | CharacterSkills.md:459 | 按正文半数以上军团 |
| 哈迪寂亚 | CharacterSkills.md:465 | 常规运行时；正文无额外开局配置约束 |
| 利维坦 | CharacterSkills.md:469 | 在场通报与计日胜负归插件 |

## 资料缺项与已纠正冲突

准备需求原把酒鬼同时写为“实际镇民”“计入外来者但消耗镇民名额”，并把唱诗男孩标成外来者，与技能正文矛盾。本轮统一酒鬼真实外来者、唱诗男孩镇民；认知身份独立保存。

行动顺序表有 143 个不同名称，其中以下 52 个没有对应技能正文。它们的设置能力本轮不声明、不自动接受，也不从外部规则猜测；若将来插件自己提供合法 setup 元数据，通用校验器可以消费该声明：

报丧女妖、暴君、秉笔、村夫、打更人、道士、堤丰之首、典狱长、店小二、方士、歌伶、公主、姑获鸟、蛊雕、狐媚娘、画皮、混沌、奸佞、锦衣卫、卡扎力、科学怪人、郎中、狸猫、痢蛭、帽匠、孟婆、逆臣、酿酒师、掮客、钦天监、穷奇、入殓师、煞星、失忆者、食人魔、书生、饕餮、梼杌、提刑官、亡魂、巫师、戏子、熊孩子、巡察、牙噶巴卜、养蛊人、驿使、阴阳师、引路人、召唤师、鸩、知府。
