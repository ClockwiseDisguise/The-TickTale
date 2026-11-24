# 离线角色资料

版本和覆盖数字见 `manifest.json`。网页通过 `@ticktale/characters/knowledge/full` 按角色或文章加载。对局通过独立的 `@ticktale/characters/knowledge/brief` 获取整条断言。游戏插件是否可使用仍由注册表决定。

## 已收录的内容

`full/roles/` 随仓库收录 72 个角色在金石钟楼百科固定修订中的 702 个文字章节。每个角色的 `readingSections` 按原顺序保存正文、段落、列表与链接。玩家可以在角色页阅读游玩建议，以及 51 个角色的伪装建议或 21 个角色的对抗建议。展开「完整角色原文」可以通读角色背景、能力、范例与运作方式。两篇规则文章位于 `full/articles/`。

2026-11-21 项目维护者确认作者已许可本项目将这 72 份角色正文随仓库分发并在本站展示。`provenance.json` 记录本次确认的凭据指纹与逐角色修订号。既有能力段落和 72 份伪装或对抗建议的指纹在导入时逐一复核，对照基线位于 `docs/records/validation/role-knowledge/wiki-guides-20261118.json`。各节保留原站链接。[金石钟楼百科](https://clocktower-wiki.gstonegames.com/)

## 本机阅读官网快照

已有金石钟楼百科的固定修订快照时，在仓库根执行 `pnpm --filter @ticktale/characters wiki:local SNAPSHOT_DIR`。导入器核对角色、修订和建议章节指纹，按官网顺序保存各二级标题下的正文、嵌套列表与链接。目录、编辑按钮及远程图片不进入本地文字版。全部通过后，原子替换本机 `.data/wiki-reading/<知识版本>.json`。

日常开发和线上构建直接按角色加载仓库内的正文。独立阅读时，依次执行 `pnpm --filter @ticktale/web wiki:local:build` 与 `pnpm --filter @ticktale/web wiki:local:preview` 即可打开本机静态站，构建产物位于 `.data/wiki-preview/`。独立阅读器优先使用同版本本机快照。

正式站的大厅百科和公开入口 `/wiki-reading.html` 共用页面与角色正文。公开入口可以直接分享给未登录的读者，例如 `/wiki-reading.html#wiki/Investigator?section=bluff`。

## 校对与发布

Wiki 正文版本为 `wiki-2026-11-21.3`。AI 玩家和说书人读取 `brief/packets.json` 的 216 条简卡，独立版本由 `brief/edition.json` 记录，当前为 `wiki-2026-11-21.2`。一次选择给出一个用途的完整段落，预算少一个字符也不拆分。各条的 `paragraphRefs` 指向仓库段落或固定修订中的来源段落。

`source-checked` 记录本次由 Codex 对照来源的编辑核查。版本 wiki-2026-11-21.2 另经独立的 AI 复核，72 份官网固定修订均可读取。216 条卡的用途、修订链接、逐条断言指纹、来源段落和修正原因见 [复核记录](../../../../docs/records/validation/role-knowledge/ai-semantic-cards-20261121.json)。角色简介的补充段落在角色文件的 overviewReferences 中仅保存标识和指纹。独立人工签核仍待进行。更改措辞、引用、修订或条件后，维护者需要重新核对并更新对应的审核指纹。检查器独立校验关键角色条件、策略语气、出处和内容哈希。

在仓库根目录执行 `pnpm --filter @ticktale/characters wiki:verify` 重建并比对本地清单。执行 `pnpm --filter @ticktale/characters wiki:import SNAPSHOT_DIR` 可只读核验 72 个固定修订。每个输入文件以规范角色 ID 命名，如 `Investigator.json`，内容为来源站 `action=parse` 返回的 `parse.title`、`parse.revid` 和 `parse.text`。

需要在获准分发的新版中收录完整原文时，执行 `pnpm --filter @ticktale/characters wiki:import SNAPSHOT_DIR NEW_RELEASE_DIR GRANT_JSON`。授权记录的 `origin` 必须匹配来源，`scope` 为 `redistribution`，`evidence` 指向与记录相邻的书面依据文件，`evidenceSha256` 为该文件的 UTF-8 文本 SHA-256，`revisions` 按角色列明覆盖的修订，`releaseVersion` 为新版本号。维护者核实书面依据的真实性和适用范围。导入器逐章保留嵌套结构和链接，检查归一化后的全文，完成后把候选目录一次性发布到指定的新路径。失败保留原发布件。正式采用候选前重新核对简卡与构建清单。
