# 共享游戏资料

`@ticktale/content/roles` 提供公开角色名称、能力描述和图鉴剧本成员。`@ticktale/content/wiki-reference` 提供来源标题和固定修订链接。网页与宿主通过 `@ticktale/content/knowledge/full` 按需读取角色及规则文章，授权、校验与本机快照说明见 [离线角色资料](knowledge/README.md)。

`@ticktale/content/interaction-rules` 提供 `interaction-rules/official.json` 中 122 组相克的公开台账和版本，支持数量由 `release-refresh` 按实际台账输出。台账包含双方角色 ID、固定来源、修订、核对日期、中文说明及支持状态。策略注册入口集中在 `characters/src/interactions/`，通用端口位于 `core/src/interactions/`；`unsupported` 项只登记条款并通过统一机制拒绝相关剧本开局，不代表已实现技能。根清单绑定相克资产的版本与摘要，资料加载器验证后将其纳入本次内容摘要；条款变更必须同步更新规则集和内容版本。

`@ticktale/content/ai-nicknames` 提供 36 个日常 AI 玩家昵称，均为 2–4 字，与人设及头像独立随机分配。补位优先避开房内真人与 AI 已使用的昵称，目录耗尽后才追加区分后缀；使用独立昵称池的房间在更换人设时保留玩家名称。人设卡的 `nickname` 仍用于人设选择器及未提供昵称池时的兼容回退。

`@ticktale/content/role-strategies` 和 `@ticktale/content/personas` 提供 Node 加载器。`loadRoleStrategies` 接收实际注册表的角色 ID，要求每个角色都有对应文件。策略文件名使用游戏注册表原 ID，例如 `scarlet-woman.md`。Wiki 文件沿用来源 ID，例如 `Scarletwoman.json`。`unknown.md` 专用于本席认知角色未知的情况。人设使用十字段 `{ id, name, nickname, maxBubbles, summary, traits, style, stress, rewrites, avoid }`。`nickname` 是界面显示名，至多 12 码点；风格名 `name` 不进入界面。`maxBubbles` 为 1 或 2；`rewrites` 包含 `{ plain, say: string[] }`，每个示范为 1 至上限条单行文本，每条至多 300 码点并禁止固定数字座号。加载器校验结构并深度冻结卡片，局内状态只保存卡片 ID 与情绪。

`manifest.pendingAiCopy` 显式列出待编写 AI 文案的规范角色 ID。仅这些 ID 在策略和玩家行动清单中已声明的文件允许且要求留空；文件仍须存在。角色必须声明策略文件，被动角色无需因此新增行动文件。其他策略、行动、导演和人设资产继续要求非空。列表必须无重复并引用已声明的规范角色策略。策略和行动加载器返回的 `AiCopySnapshot` 保留 `cards[id] === ''`，另含冻结的全局 `pendingAiCopy` 列表，不补写默认文案。旧清单不带该字段时按空列表处理；字段参与内容摘要，发布摘要按各目录实际声明的文件分别统计 ready/pending。

`@ticktale/content/role-actions` 的 `loadRoleActions` 加载玩家行动卡，供选目标和可选技能决策使用。`@ticktale/content/storyteller-roles` 的 `loadStorytellerRoles` 加载说书人导演卡，供自由裁决使用。两者均接收完整的实际角色注册表 ID。清单中的 `roleActions` 和 `storytellerRoles` 各声明一个非空子集，只为有对应决策场景的角色建卡。文件按注册角色 ID 命名并保存为 Markdown。

已完成的行动卡依次包含「硬红线」「目标优先级」「时机与特例」「昼夜联动」，每张 150–250 个非空白 Unicode 码点；pending 文件保持零字节。导演卡依次包含「裁决目标」「局势天平策略」「典型反例禁忌」，每张 120–200 个非空白 Unicode 码点。标题使用 `【】` 单独成行，计入字数。

当前目录为132角色，声明133个策略文件（含unknown），其中74个非空、59个pending；74个玩家行动文件中40个非空、34个pending；18张说书人导演卡不变。按用户要求，清空本chat撰写的52份策略、27份行动文案，另保留第四阶段原有14个空文件；共93份文件占位。知识扩展中指定的93个游玩、伪装和对抗建议章节保留为空数组，读取结果为absent，不回退补文案。其他chat和用户已有文案、正式规则、操作提示及选项标签保留。清理范围和来源见[调查清单](../../docs/ai-copy-audit-20261209.md)。

以后新增AI具体文案只创建空文件或空章节并登记待编写；不自动撰写策略、行动建议、发言和伪装文案。公主、罂粟种植者、魔术师等被动角色继续不建立不需要的行动文件。实验性角色的能力和规则摘要仍使用官方固定修订引用。

所有卡片加载器都检查 `manifest.json`、完整资料与公开角色表的版本和摘要，并返回冻结的卡片快照和同次读取的完整资料版本及摘要。同一套资产的摘要相同，按路径排序处理清单和卡片 UTF-8 文本，换行统一为 LF。加载器根据当前包的模块 URL 找文件。`@ticktale/content/assets` 为 Node 工具提供行动卡和导演卡目录、Wiki 清单、角色 JSON 和本机快照位置。

修改卡片时更新根清单的内容版本。发布新版完整知识时同步更新根清单的知识版本及摘要。卡片文案用于模型判断，正式能力和操作由游戏引擎执行。

从仓库根目录使用项目锁定的 pnpm 检查和预览。服务器启动时验证并冻结资产，新局绑定该快照。变更随下一次部署和重启生效。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```
