# 共享游戏资料

`@ticktale/content/roles` 提供公开角色名称、能力描述和图鉴剧本成员。`@ticktale/content/wiki-reference` 提供来源标题和固定修订链接。网页与宿主通过 `@ticktale/content/knowledge/full` 按需读取角色及规则文章，授权、校验与本机快照说明见 [离线角色资料](knowledge/README.md)。

`@ticktale/content/role-strategies` 和 `@ticktale/content/personas` 提供 Node 加载器。`loadRoleStrategies` 接收实际注册表的角色 ID，要求每个角色都有对应文案。策略文件名使用游戏注册表原 ID，例如 `scarlet-woman.md`。Wiki 文件仍使用来源 ID，例如 `Scarletwoman.json`，段落 ID 沿用同一来源命名。`unknown.md` 专用于本席认知角色未知的情况。人设文件只含 `id`、`name`、`who`、`voice`、`lines` 和可选的 `avoid`。`who` 是性格内核，`voice` 是句子骨架与口癖上限，`lines` 是 2–4 条只标处境的 `{ when, say }`，`avoid` 是这张卡独有的失败模式。加载时按字数和条数校验，超限即拒绝整份内容包。

两个加载器都检查 `manifest.json`、完整资料与公开角色表的版本和摘要，并返回冻结的卡片快照和同次读取的完整资料版本及摘要。同一套资产的摘要相同，按路径排序处理清单和卡片 UTF-8 文本，换行统一为 LF。加载器根据当前包的模块 URL 找文件。`@ticktale/content/assets` 为 Node 工具提供 Wiki 清单、角色 JSON 和本机快照位置。

修改策略或人设时更新根清单的内容版本。发布新版完整知识时同步更新根清单的知识版本及摘要。策略文案用于模型判断，正式能力和操作由游戏引擎执行。

从仓库根目录使用项目锁定的 pnpm 检查和预览。服务器启动时验证并冻结资产，新局绑定该快照。变更随下一次部署和重启生效。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona soft-hearted --task speech
```
