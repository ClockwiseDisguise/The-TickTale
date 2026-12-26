# 共享游戏资料

`@ticktale/content/roles` 提供公开角色名称、能力描述和图鉴剧本成员。`@ticktale/content/wiki-reference` 提供来源标题和固定修订链接。网页与宿主通过 `@ticktale/content/knowledge/full` 按需读取角色及规则文章，授权、校验与本机快照说明见 [离线角色资料](knowledge/README.md)。

`@ticktale/content/interaction-rules` 提供 `interaction-rules/official.json` 中 196 组相克的公开台账和版本，支持数量由 `release-refresh` 按实际台账输出。台账包含双方角色 ID、固定来源、修订、核对日期、中文说明及支持状态。策略注册入口集中在 `characters/src/interactions/`，通用端口位于 `core/src/interactions/`；`unsupported` 项只登记条款并通过统一机制拒绝相关剧本开局，不代表已实现技能。根清单绑定相克资产的版本与摘要，资料加载器验证后将其纳入本次内容摘要；条款变更必须同步更新规则集和内容版本。

`@ticktale/content/ai-nicknames` 提供 36 个日常 AI 玩家昵称，均为 2–4 字，与人设及头像独立随机分配。补位优先避开房内真人与 AI 已使用的昵称，目录耗尽后才追加区分后缀；使用独立昵称池的房间在更换人设时保留玩家名称。人设卡的 `nickname` 仍用于人设选择器及未提供昵称池时的兼容回退。

`@ticktale/content/role-strategies` 和 `@ticktale/content/personas` 提供 Node 加载器。`loadRoleStrategies` 接收实际注册表的角色 ID，要求每个角色都有对应文件。策略文件名使用游戏注册表原 ID，例如 `scarlet-woman.md`。Wiki 文件沿用来源 ID，例如 `Scarletwoman.json`。`unknown.md` 专用于本席认知角色未知的情况。

人设卡包含 `id`、`name`、`nickname`、`maxBubbles`、`temperament`、`rhythm`、`dramaFlavor`、`underPressure` 和 `dramaLevel`。界面显示昵称 `nickname`，至多 12 个码点。风格名 `name` 只供内容编辑使用。`maxBubbles` 为 1 或 2，`dramaLevel` 可选 `low`、`mid` 或 `high`。填写性格、节奏、戏剧偏好与受压反应时，避免固定台词和具体座号。加载器校验并冻结人设卡，紧凑 JSON 不超过 280 个码点。局内玩家状态只保存卡片 ID，发言时再结合局势与近期发言选择表达角度。

策略卡（除 `unknown.md` 外）和玩家行动卡允许文件留空，不需在 `manifest.json` 维护白名单；加载器返回的 `AiCopySnapshot` 保留 `cards[id] === ''`，并自动将空策略角色汇总到冻结的 `pendingAiCopy` 列表，不补写默认文案。导演卡和人设资产继续要求非空。

`@ticktale/content/role-actions` 的 `loadRoleActions` 加载玩家行动卡，供选目标和可选技能决策使用。`@ticktale/content/storyteller-roles` 的 `loadStorytellerRoles` 加载说书人导演卡，供自由裁决使用。两者均接收完整的实际角色注册表 ID。清单中的 `roleActions` 和 `storytellerRoles` 各声明一个非空子集，只为有对应决策场景的角色建卡。文件按注册角色 ID 命名并保存为 Markdown。

已完成的行动卡依次包含「硬红线」「目标优先级」「时机与特例」「昼夜联动」，每张 150–250 个非空白 Unicode 码点；pending 文件保持零字节。导演卡依次包含「裁决目标」「局势天平策略」「典型反例禁忌」，每张 120–200 个非空白 Unicode 码点。标题使用 `【】` 单独成行，计入字数。

当前目录共 182 个角色，含基础 72 个、实验性 63 个、华灯初上 25 个和山雨欲来 22 个。两季华灯分别标为 `huadeng-1` 和 `huadeng-2`，用拼音作为注册 ID，另收录英文名供检索。百科采用本站撰写的简介、背景、范例与规则摘要，保留官网固定修订链接和空白建议章节。头像沿用仓库中的[角色图标](../../public/char-avatar/README.md)。

清单声明 183 个策略文件（含 `unknown`）、102 个行动文件和 41 张导演卡。华灯的 47 个策略文件和 27 个行动文件待补正文，导演卡有正文后再登记。历史清理记录见[调查清单](../../docs/records/archive/ai-copy-audit-20261209.md)。

所有卡片加载器都检查 `manifest.json`、完整资料与公开角色表的版本和摘要，并返回冻结的卡片快照和同次读取的完整资料版本及摘要。同一套资产的摘要相同，按路径排序处理清单和卡片 UTF-8 文本，换行统一为 LF。加载器根据当前包的模块 URL 找文件。`@ticktale/content/assets` 为 Node 工具提供行动卡和导演卡目录、Wiki 清单、角色 JSON 和本机快照位置。

修改卡片时更新根清单的内容版本。发布新版完整知识时同步更新根清单的知识版本及摘要。卡片文案用于模型判断，正式能力和操作由游戏引擎执行。

从仓库根目录使用项目锁定的 pnpm 检查和预览。服务器启动时验证并冻结资产，新局绑定该快照。变更随下一次部署和重启生效。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```
