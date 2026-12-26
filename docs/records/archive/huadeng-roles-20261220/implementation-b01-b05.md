# 华灯初上与山雨欲来 B01–B05 开发与验证记录

[现行相克契约](../../../reference/rules/interactions.md) · [角色规范](../../../guides/development/character-development.md) · [相克索引](interactions.md) · [角色注册](../../../../packages/characters/src/registry.ts) · [相克注册](../../../../packages/characters/src/interactions/huadeng.ts)

截至 2026-12-21，前五批已接入 **19 名角色、12 对相克**。在剧本工坊按「华灯初上」「山雨欲来」筛选，或用中英文名、拼音 ID 检索。可沿用自建剧本开房。[金戈铁马 V2.0 名单检查](../../../../packages/characters/test/huadeng-script.test.ts)通过，25 个角色配比为 13／4／4／4，剧本内只匹配召唤师与普卡、引路人与侍女。这次没有发布内置剧本，也未做整本多客户端通关。

## 分批结果

| 批次 | 实际触发与结果 | 本批用例 |
| --- | --- | --- |
| B01 | 七人局处决秉笔时，秉笔收到善良玩家，知府得否。换成处决刺客、恶魔夜杀秉笔，秉笔收到邪恶玩家，知府得是。道士实际死亡才使恶魔醉酒，旅店老板保护时不生效。店小二的醉酒可随来源失效、恢复，死亡后保留。 | [七人局与中途获能](../../../../packages/characters/test/huadeng-b01.test.ts) |
| B02 · [J23–25](interactions.md#b02) | 引路人计入未杀死目标的攻击和当夜新毒，排除单纯展示身份。侍女可预测后续夜醒，数学家受持续毒影响可以提前判断。方士到期只收一次，鸩放弃后保留机会，点罂粟种植者不施毒。暴君须亲自杀死爪牙邻座才获得次夜额外选人。 | [夜间历史、密选和奖励](../../../../packages/characters/test/huadeng-b02.test.ts) |
| B03 · [J29–32](interactions.md#b03) | 变脸师可再次证明，获能至次日黄昏。书生的第一次猜测全局共享，猜中后换角仍由原猜测者额外选人。入殓师五人续局、四人终局，对照红唇女郎优先级、哈迪寂亚复活、照看者及痢蛭宿主。画皮秘密死亡后仍可提名、投票、模拟夜醒，再受致命效果可复活。最后恶魔秘密死亡会结算胜负。 | [接任与变脸](../../../../packages/characters/test/huadeng-b03.test.ts) · [书生](../../../../packages/characters/test/huadeng-shusheng.test.ts) · [画皮](../../../../packages/characters/test/huadeng-huapi.test.ts) |
| B04 · [J53](interactions.md#b04) | 郎中仅收提示词。酒保按善良邻座施加醉酒，区分处决和其他死亡。饕餮可空选，同类整组无效，异类依次攻击。典狱长先选新组再判旧组，莽夫导致的当夜醉酒不擦除新组。召唤师第二夜召唤成功后不再重复召唤。 | [有序结算与跨夜名单](../../../../packages/characters/test/huadeng-b04.test.ts) |
| B05 · [J26、J64–66](interactions.md#b05) | 半仙、掮客、使节共用[转移处理](../../../../packages/core/src/engine/choice-redirect.ts)。同项最多改一次，竞争来源由主持选，双选不能撞位。掮客两端阵营分离即解除，使节死后可承接或放弃。数学家按人去重。鸩指名半仙和痢蛭选宿主均按相克处理。 | [原选、转移与实效](../../../../packages/characters/test/huadeng-b05.test.ts) |

## 跨批验证

- **秘密生死。** 画皮的受害者在入殓师门槛中仍计存活。沿用能力视角，活尸登记死亡后不计入，旅行者不计入。胜负使用实际生死。半兽人和中途入场的痢蛭的候选保留秘密死者。[房间测试](../../../../apps/server/test/ai-player/huapi.test.ts)核对主持真值、玩家和 AI 重连后的可见状态、黎明、提名及投票。
- **原选和实效。** [同一首夜](../../../../apps/server/test/ai-player/huadeng.test.ts)让典狱长依次选 3、5、4 号，4 号半仙把目标改为 1 号。重连后典狱长仍见原选，主持可核对转移，查 1 号的引路人只得「是」。珀、沙巴洛斯续选排除原选。管家参考原主人，莽夫响应实际目标。
- **授权和归因。** [书生房间](../../../../apps/server/test/ai-player/shusheng.test.ts)校验私访权限、重复提交、重连及额外选人。额外击杀源自书生，亡骨魔不因此保留爪牙能力。实际猜中者的主动选人参与转移，主持回看能区分授权者和选人者。理发师换角等未触发选人反应的代选保持原流程。
- **资料和 AI。** [资料清单](../../../../packages/content/manifest.json)采用 `content-2026-12-20.1`、`wiki-2026-12-20.1`、`roles-2026-12-20.1` 和 `jinx-2026-12-21.1`。共 154 人，新增第一季 7 人、第二季 12 人。134 对相克登记为自动支持。头像采用本地原创字标。[主持测试](../../../../apps/server/test/storyteller/huadeng.test.ts)逐个装载 19 名角色规则，并用模拟模型经正式适配器完成郎中答题。

## 校验范围与边界

| 范围 | 结果 |
| --- | --- |
| 引擎和资料 | 8 个华灯专项文件共 57 项通过，角色资料与相克覆盖另 3 项通过。死亡、夜序、复活、提名和投票相关的 11 个核心测试文件 132 项通过。资料包 9 项通过，`wiki:verify` 和服务端 `content:check` 通过。 |
| 房间和 AI | 本阶段 4 个服务端文件 7 项通过。使用真实房间会话、玩家任务解析、规则加载和离线模拟回复。没有请求真实模型，没有评估打法质量。 |
| Web | [夜间选人](../../../../apps/web/test/game/night-role-choices.test.tsx)、[白天能力](../../../../apps/web/test/game/day-ability-cards-ui.test.tsx)、[日志](../../../../apps/web/test/game/journal-rendering.test.tsx)、[百科](../../../../apps/web/test/wiki/wiki.test.tsx)、[剧本](../../../../apps/web/test/scripts/scripts.test.tsx)共 232 项通过。使用 jsdom，未做多浏览器联机或真人说书人现场代录实测。 |
| 静态检查 | core、characters、content、llm、server、web 的 TypeScript 检查通过。 |

**本次采用的规则口径**

- 方士从当夜选到座位总数。若入场时已超过上限，提供当夜并要求主持决定展示全部可用标记或跳过，保留裁定。郎中校验长度、空格和标点，词义及与能力的关联由主持判断。
- 入殓师在死亡结算时即接任以供胜负判断，通常在夜序 136 告知。接替小怪宝照看者时提前到夜序 1，以免先收到新角色的行动题。书生用夜序 202 处理额外选择。画皮夜里重新获能后排在当夜剩余行动之后，未穷举同夜反复获能与嵌套授能。
- 依照[文案分工](../../../guides/development/character-development.md)，19 份策略、10 份行动卡已登记，正文为空。无新增导演卡，已有 41 张不变。新角色目前使用通用任务及已加载规则。

**相关回归中另有三处既有问题，未改动原用例**

- [角色展示覆盖](../../../../apps/web/test/game/typed-decision-ui.test.tsx)仅缺旧角色 `zealot` 的展示配置。
- [主持路由](../../../../apps/server/test/storyteller/room-llm-storyteller.test.ts)有 11 项失败，旧测试服务缺少 `aiTrial.resolveTrialCredentialForAccount`。本批主持用例提供该依赖。
- [理发师换角](../../../../apps/server/test/ai-player/room-ai-actions.test.ts)放弃后直接等待夜晚结束而超时。单独在内存中补答主持的放弃确认后通过。
