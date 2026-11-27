# 共享游戏资料

`@ticktale/content/roles` 提供公开角色名称、能力描述和图鉴剧本成员。`@ticktale/content/wiki-reference` 提供来源标题和固定修订链接。网页与宿主通过 `@ticktale/content/knowledge/full` 按需读取角色及规则文章，授权、校验与本机快照说明见 [离线角色资料](knowledge/README.md)。

`@ticktale/content/role-strategies` 和 `@ticktale/content/personas` 提供 Node 加载器。`loadRoleStrategies` 接收实际注册表的角色 ID，要求每个角色都有对应文案。策略文件名使用游戏注册表原 ID，例如 `scarlet-woman.md`。Wiki 文件沿用来源 ID，例如 `Scarletwoman.json`。`unknown.md` 专用于本席认知角色未知的情况。人设使用十字段 `{ id, name, nickname, maxBubbles, summary, traits, style, stress, rewrites, avoid }`。`nickname` 是界面显示名，至多 12 码点；风格名 `name` 不进入界面。`maxBubbles` 为 1 或 2；`rewrites` 包含 `{ plain, say: string[] }`，每个示范为 1 至上限条单行文本，每条至多 300 码点并禁止固定数字座号。加载器校验结构并深度冻结卡片，局内状态只保存卡片 ID 与情绪。

两个加载器都检查 `manifest.json`、完整资料与公开角色表的版本和摘要，并返回冻结的卡片快照和同次读取的完整资料版本及摘要。同一套资产的摘要相同，按路径排序处理清单和卡片 UTF-8 文本，换行统一为 LF。加载器根据当前包的模块 URL 找文件。`@ticktale/content/assets` 为 Node 工具提供 Wiki 清单、角色 JSON 和本机快照位置。

修改策略或人设时更新根清单的内容版本。发布新版完整知识时同步更新根清单的知识版本及摘要。策略文案用于模型判断，正式能力和操作由游戏引擎执行。

从仓库根目录使用项目锁定的 pnpm 检查和预览。服务器启动时验证并冻结资产，新局绑定该快照。变更随下一次部署和重启生效。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```
