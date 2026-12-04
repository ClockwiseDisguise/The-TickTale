# 共享游戏资料

`@ticktale/content/roles` 提供公开角色名称、能力描述和图鉴剧本成员。`@ticktale/content/wiki-reference` 提供来源标题和固定修订链接。网页与宿主通过 `@ticktale/content/knowledge/full` 按需读取角色及规则文章，授权、校验与本机快照说明见 [离线角色资料](knowledge/README.md)。

`@ticktale/content/ai-nicknames` 提供 36 个日常 AI 玩家昵称，均为 2–4 字，与人设及头像独立随机分配。补位优先避开房内真人与 AI 已使用的昵称，目录耗尽后才追加区分后缀；使用独立昵称池的房间在更换人设时保留玩家名称。人设卡的 `nickname` 仍用于人设选择器及未提供昵称池时的兼容回退。

`@ticktale/content/role-strategies` 和 `@ticktale/content/personas` 提供 Node 加载器。`loadRoleStrategies` 接收实际注册表的角色 ID，要求每个角色都有对应文案。策略文件名使用游戏注册表原 ID，例如 `scarlet-woman.md`。Wiki 文件沿用来源 ID，例如 `Scarletwoman.json`。`unknown.md` 专用于本席认知角色未知的情况。人设使用十字段 `{ id, name, nickname, maxBubbles, summary, traits, style, stress, rewrites, avoid }`。`nickname` 是界面显示名，至多 12 码点；风格名 `name` 不进入界面。`maxBubbles` 为 1 或 2；`rewrites` 包含 `{ plain, say: string[] }`，每个示范为 1 至上限条单行文本，每条至多 300 码点并禁止固定数字座号。加载器校验结构并深度冻结卡片，局内状态只保存卡片 ID 与情绪。

`@ticktale/content/role-actions` 的 `loadRoleActions` 加载玩家行动卡，供选目标和可选技能决策使用。`@ticktale/content/storyteller-roles` 的 `loadStorytellerRoles` 加载说书人导演卡，供自由裁决使用。两者均接收完整的实际角色注册表 ID。清单中的 `roleActions` 和 `storytellerRoles` 各声明一个非空子集，只为有对应决策场景的角色建卡。文件按注册角色 ID 命名并保存为 Markdown。

行动卡依次包含「硬红线」「目标优先级」「时机与特例」「昼夜联动」，每张 150–250 个非空白 Unicode 码点。导演卡依次包含「裁决目标」「局势天平策略」「典型反例禁忌」，每张 120–200 个非空白 Unicode 码点。标题使用 `【】` 单独成行，计入字数。

当前清单覆盖暗流涌动、黯月初升和梦殒春宵，共 40 张玩家行动卡、18 张说书人导演卡。疯子的模拟行动沿用其认知恶魔的行动指引。发言策略侧重白天博弈、藏牌与伪装，具体选人优先级请维护在玩家行动卡。

所有卡片加载器都检查 `manifest.json`、完整资料与公开角色表的版本和摘要，并返回冻结的卡片快照和同次读取的完整资料版本及摘要。同一套资产的摘要相同，按路径排序处理清单和卡片 UTF-8 文本，换行统一为 LF。加载器根据当前包的模块 URL 找文件。`@ticktale/content/assets` 为 Node 工具提供行动卡和导演卡目录、Wiki 清单、角色 JSON 和本机快照位置。

修改卡片时更新根清单的内容版本。发布新版完整知识时同步更新根清单的知识版本及摘要。卡片文案用于模型判断，正式能力和操作由游戏引擎执行。

从仓库根目录使用项目锁定的 pnpm 检查和预览。服务器启动时验证并冻结资产，新局绑定该快照。变更随下一次部署和重启生效。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```
