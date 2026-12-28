# @ticktale/content · 共享游戏资料

网页、房间宿主和模型使用同一套公开角色资料。查角色名称从[图鉴索引](knowledge/roles-index.json)开始，查已发布的卡片与版本看[内容清单](manifest.json)。能力由[角色插件](../characters/src/registry.ts)实现，文案只为阅读、选择和裁决提供参考。

## 角色目录与百科

当前注册表和图鉴各有 **185 个角色**。按类型分为镇民 93、外来者 29、爪牙 34、恶魔 29。按来源分为基础 72、实验 64、华灯初上 25、山雨欲来 23、本地角色 1。两季华灯的 `edition` 分别为 `huadeng-1`、`huadeng-2`，图鉴使用拼音 ID，英文名也可检索。

| 包导出 | 内容与用法 |
| --- | --- |
| `@ticktale/content/roles` | [目录与 ID 映射](src/role-catalogue.ts)提供公开名称、能力、别名和[基础剧本成员](src/edition-roles.ts)。查全量角色用 `allRoleDescriptions`，按输入查单个角色用 `publicRoleDescription`。 |
| `@ticktale/content/wiki-reference` | [来源索引](src/wiki-reference.ts)提供标题和固定修订链接。 |
| `@ticktale/content/knowledge/full` | [按需读取](src/knowledge/full.ts)通过 `readRoleDocument` 与 `readFull` 加载指定版本的角色、章节或规则文章。 |
| `@ticktale/content/assets` | [Node 工具入口](src/assets.mjs)提供知识清单、角色资料、行动卡、导演卡与本机预览目录的位置。 |

写文件时先查 `publicRoleAssetId`。例如红唇女郎的策略文件是 [scarlet-woman.md](role-strategies/scarlet-woman.md)，百科文件是 [Scarletwoman.json](knowledge/roles/Scarletwoman.json)。页面从[角色图标目录](../../public/char-avatar/)取图。不要用显示名或简单的小写转换推算全部文件名。

[知识清单](knowledge/manifest.json)收录 185 个角色和 3 篇文章。角色 JSON 使用 `source`、`flavor` 和 `sections`，保留修订来源。清单统计的游玩、伪装、对抗建议覆盖数分别为 132、89、43，部分章节留空。阅读与搜索见[百科参考](../../docs/reference/ui/wiki.md)，旧版资料结构和来源审计见[项目演进与重大决策备忘录](../../docs/records/README.md)。

## 相克规则

`@ticktale/content/interaction-rules` 公开[相克台账](interaction-rules/official.json)的版本、双方 ID、来源修订、核对日期、中文说明和支持状态。当前 `jinx-2026-12-21.3` 共 **196 条**唯一规则，均标为 `automatic`。其中华灯来源 75 对已接入 74 对，J17 戏子与无神论者仍待无神论者接入。

`automatic` 表示已注册自动处理策略，合法裁量和实际告知仍可能需要说书人选择。类型还允许 `assisted` 和 `unsupported`。变更条款时一并核对[策略注册](../characters/src/interactions/)和[核心端口](../core/src/interactions/)，按[交互规则](../../docs/reference/rules/interactions.md)验证触发、结算和各席收信。

## 模型卡片与人设

| 目录 | 加载器 | 当前覆盖 |
| --- | --- | --- |
| [role-strategies](role-strategies/) | `loadRoleStrategies` | 186 份，含 185 个角色和 `unknown`，其中华灯 47 份和失忆者 1 份为空 |
| [role-actions](role-actions/) | `loadRoleActions` | 105 份，其中华灯 27 份和失忆者 1 份为空 |
| [storyteller-roles](storyteller-roles/) | `loadStorytellerRoles` | 41 张导演卡，均有正文 |
| [personas](personas/) | `loadPersonas` | 16 张人设卡，均有正文 |

以上加载器分别从对应的 `@ticktale/content/<目录名>` 子路径导入。宿主按[房间资料装配](../../apps/server/src/application/ai-player/runtime/player-content.ts)把注册 ID 映射到资产 ID。策略覆盖全表，`unknown.md` 只供本席认知角色未知时使用。行动与导演卡仅为有相应决策场景的角色登记，校验时传入完整注册集合。

已登记的普通策略卡和行动卡可保留零字节文件，读取结果为 `cards[id] === ''`。未登记的行动卡没有对应键。[加载器](src/card-assets.ts)根据空策略卡生成冻结的 `pendingAiCopy`，行动卡空缺按文件另计。无需另建待补白名单，也不会自动补写默认文案。`unknown.md`、导演卡和人设必须有内容。

- 行动卡按「硬红线」「目标优先级」「时机与特例」「昼夜联动」编写，150–250 个非空白 Unicode 码点。见[小恶魔](role-actions/imp.md)。
- 导演卡按「裁决目标」「局势天平策略」「典型反例禁忌」编写，120–200 个非空白 Unicode 码点。见[酒鬼](storyteller-roles/drunk.md)。两类卡的标题均用「【】」单独成行并计入字数。
- 人设包含 `id`、`name`、`nickname`、`maxBubbles`、`temperament`、`rhythm`、`dramaFlavor`、`underPressure`、`dramaLevel`。风格名供编辑使用，昵称至多 12 个码点。气泡数为 1 或 2，戏剧程度取 `low`、`mid`、`high`。紧凑 JSON 至多 280 个码点，避免固定台词与具体座号。
- [36 个日常昵称](src/ai-nicknames.ts)与[AI 头像](src/ai-avatars.ts)、人设独立分配。使用独立昵称池的房间换人设时保留玩家名，人设昵称供选择器和兼容回退使用。

字段进入模型的条件见[提示词与资料来源](../../docs/reference/ai/AIPromptTextSources.md)。需要核对早期文案清理范围时，查[历史备忘录中的专题归档](../../docs/records/README.md)。

## 更新与检查

修改卡片时更新内容版本。变更知识或相克时同步调整对应版本，使用 `pnpm --filter @ticktale/content release:refresh` 从已审阅的本地输入重建知识清单及根清单中的版本与摘要。此命令会写文件，运行后检查差异。卡片快照按路径排序，读取 UTF-8 文本时统一 LF。同一发布的各类卡片应得到一致的内容摘要和知识来源。

在仓库根目录校验资料，并用一个发言任务检查拼装结果。

```sh
pnpm content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```

服务端启动时加载并冻结资料，新局绑定相应快照。发布时按[运行手册](../../docs/guides/operations/Runtime.md)同步更新并重启服务。
