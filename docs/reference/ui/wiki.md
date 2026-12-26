# 钟楼百科、阅读页与资料来源

百科用于查阅角色、剧本和本站玩法。角色能读到哪些资料、能否放进当前剧本、实际如何结算分别由内容库、开局校验和规则实现决定。查一处差异时，先记下图鉴 ID、栏目、清单版本和来源修订号。

## 阅读入口与地址

登录后的「钟楼百科」和独立的 [wiki-reading.html](../../../apps/web/wiki-reading.html) 复用 [WikiPage](../../../apps/web/src/features/wiki/WikiPage.tsx)。[独立阅读入口](../../../apps/web/src/features/wiki/local-reading.tsx)传入 `offline`，不启用账号剧本收藏请求。它仍需能加载对应的静态模块。不要把阅读页当作离线游戏服务。

| 地址示例 | 页面及资料 |
| --- | --- |
| `#wiki` | 角色索引，按阵营类别分组、搜索、筛选 |
| `#wiki/Investigator?section=bluff` | 调查员详情，定位伪装建议。省略参数从角色页开头读 |
| `#wiki/scripts`、`#wiki/scripts/:id` | 基础、官方和精选剧本。详情复用剧本信息与行动顺序，标为「仅供预览」的剧本可能含未收录角色 |
| `#wiki/rules` | [规则概要](../../../packages/content/knowledge/articles/rules.json)，`origin=project`，本站线上流程 |
| `#wiki/details` | [重要细节](../../../packages/content/knowledge/articles/details.json)，`origin=wiki`，社区百科规则与特例 |
| `#wiki/guide` | [用户手册](../../../packages/content/knowledge/articles/guide.json)，`origin=guide`，本站界面操作 |

[路由函数](../../../apps/web/src/features/wiki/wikiLinks.ts)负责参数编码和章节白名单。顶部栏目用替换历史条目，进入角色或剧本详情新增条目。切换路径回页首，只改章节时滚动并聚焦相应标题。无效章节不生成伪目录项。文章按 `blocks` 中的标题建目录，`tocDepth=2` 时只列二级标题。

[阅读样式](../../../apps/web/src/features/wiki/wiki.css)给桌面角色页和文章分别留 172px、220px 的右侧目录。900px 及以下转单列，角色目录放在正文前，767px 及以下横向滚动。改顶栏时一起检查章节标题的滚动留白和键盘焦点。

## 数据分层与覆盖口径

当前[清单](../../../packages/content/knowledge/manifest.json)版本为 `wiki-2026-12-24.1`。更新时以 `manifest.version` 和 `coverage` 为准。

| 数据 | 负责的事实 |
| --- | --- |
| [角色索引](../../../packages/content/knowledge/roles-index.json) | 182 个唯一图鉴 ID。`id`、`name`、`category`、`edition`、`text`、可用的英文名和 `source` 支持索引与链接 |
| [角色文档](../../../packages/content/knowledge/roles/) | 每个 ID 一份 JSON，顶层只有 `source`、`flavor`、`sections`。来源记录地址、修订号、章节锚点等，风味文字独立于规则正文 |
| [文章目录](../../../packages/content/knowledge/articles/) | 3 篇，含 ID、标题、来源类别、摘要、更新时间、正文块及可选目录深度。网页手册和仓库[操作指南](../../guides/user-guide.md)分别维护 |
| 清单与[类型](../../../packages/content/src/knowledge/types.ts) | 清单记录版本、来源、覆盖数与文件指纹。读取层保留段落 ID 和引用，正文改写会改变相应引用 |

按类型分为镇民 92、外来者 29、爪牙 34、恶魔 27。按来源分为基础 72、实验 63、华灯初上 25、山雨欲来 22。两组都合计 182，不能相加。`flavors` 与 `examples` 各 182，非空建议正文为 **`plays: 132`、`bluffs: 89`、`counters: 43`**。统计看内容是否非空，单看字段存在会高估覆盖。当前 132 份来源有章节锚点，另外 50 份没有。不要把摘要、空数组和原文章节混在一起计算。

## 搜索、引用和按需加载

1. [共享目录](../../../apps/web/src/shared/roles/catalog.ts)从[内容索引](../../../packages/content/src/role-catalogue.ts)取公开名称、能力、来源和英文名。角色搜索把输入和字段做 NFC 规范化、转小写，移除空白、点、下划线、中点及连字符，再按子串匹配。可搜中文名、图鉴 ID、英文名、来源或能力关键词，叠加类别筛选。无结果时可清除筛选。剧本编辑器复用匹配函数时不必传能力正文。
2. [页面加载器](../../../apps/web/src/features/lobby/preloadPages.ts)动态导入百科页面。索引使用目录文本，不在首次列出角色时逐一读取 182 份详情。[加载表](../../../packages/content/src/knowledge/loaders.ts)按角色 ID 导入该角色文件，文章按三个独立 ID 导入。一个角色的各节来自同一份文件。
3. [读取层](../../../packages/content/src/knowledge/full.ts)以 `KNOWLEDGE_VERSION` 校验版本。`readRoleDocument` 返回角色文档，`readFull` 读取 `ability`、指定章节或 `article`。版本不符、未知角色或不支持的文章 ID 返回空结果。能力文本取公开目录，正文块按来源生成 `paragraphs` 和 `paragraphRefs`。
4. [角色页](../../../apps/web/src/features/wiki/RoleWikiPage.tsx)常列简介、范例、规则细节、游玩建议。只有来源提供 `bluff` 或 `counter` 锚点才增加对应栏目。伪装建议写如何声称自己是这个角色，对抗建议写其他人怎样识别或应对它，都不能混入本人的玩法。月之子等本站特例用独立说明标出。
5. [章节组件](../../../apps/web/src/features/wiki/OfficialWikiAdvice.tsx)按当前角色读取风味和正文，切换后丢弃迟到的响应。读取中显示加载状态，空章节 `absent` 明示未收录，读取失败或只留来源时引导查原文。文章在首次打开时读取并按栏目保留，失败有独立提示。不要用别人的章节、模型生成内容或旧缓存填空。
6. [WikiText](../../../apps/web/src/features/wiki/WikiText.tsx)按结构渲染段落、标题、列表、子项和强调。识别角色名时长名优先，当前角色自引用保持纯文字，其他角色走站内链接。外部原文单独打开并使用 `noopener noreferrer`。页面读取本地内容包，不在阅读时抓外站 HTML。

## 来源维护与验证

- 先核对图鉴 ID 与来源标题。[来源映射](../../../packages/content/src/wiki-reference.ts)处理 `Eviltwin` 对应「镜像双子」、`Nodashii` 对应「诺-达鲺」等差异。优先保留准确地址、`revisionId` 和原章节标题。不要根据中文角色名拼一个未核对的锚点。
- [读取层](../../../packages/content/src/knowledge/full.ts)按来源与正文区分 `wiki-original` 和 `wiki-reference`。文章的读取来源为仓库，页面署名根据文章自身的 `origin` 区分。来源标记描述资料来历，不能代替授权凭据或规则实现。
- 对照 [content 脚本](../../../packages/content/package.json)和[清单检查器](../../../packages/content/scripts/wiki-verify.ts)。`wiki:sync` 属于内容同步，检查现有材料用 `pnpm --filter @ticktale/content wiki:verify`。校验会重建并比对清单，不能证明语义正确。改页面可按需运行 `pnpm --filter @ticktale/web exec vitest run test/wiki`，重点检查搜索、深链、无建议角色、文章来源与跨角色快速切换。
- 涉及项目判例时对照[角色规则](../rules/CharacterSkills.md)和[相克与交互](../rules/interactions.md)。百科覆盖、角色注册、AI 文案和双端实局验收分别统计。

## 历史证据的适用范围

[历史授权来源及 72 个角色修订号](https://github.com/ClockwiseDisguise/The-TickTale/blob/9fa3e7e013fcc5af08cc4b418ef89b5f5461d029/packages/content/knowledge/provenance.json)固定到保有证据的提交，记录来源、依据指纹和当时的修订号。当前内容树已移除该文件。旧版 72 角色、702 章节及在线读取的验收范围不能套到当前 182 份轻量文档，也不能据此推定新增资料的授权范围。

复核时可查[建议章节来源基线](../../records/validation/role-knowledge/wiki-guides-20261118.json)、[知识接入审查](../../records/validation/role-knowledge/AIWikiKnowledgeImplementationReview.md)和[语义复核数据](../../records/validation/role-knowledge/ai-semantic-cards-20261121.json)。其中 `humanSignoff` 仍为 `pending`，不能表述为已完成人工签署。
