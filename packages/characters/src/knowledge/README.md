# 离线角色资料

版本和覆盖数字见 `manifest.json`。网页通过 `@ticktale/characters/knowledge/full` 按角色或文章加载。对局通过独立的 `@ticktale/characters/knowledge/brief` 获取整条断言。游戏插件是否可使用仍由注册表决定。

## 已收录的内容

`full/roles/` 保留项目已有的规则细节与游玩正文。两篇既有规则文章在 `full/articles/`。金石钟楼百科的每个角色修订、能力段落、以及该角色的伪装或对抗章节都用固定修订快照核对过。每个角色文件的 `abilityReferences` 和 `citedSection` 存放稳定段落编号和 SHA-256。角色在来源站没有某节、来源有该节但此版本只收录出处、已收录本地全文，是三种不同状态。

2026-11-21 查询来源站的 MediaWiki `meta=siteinfo&siprop=rightsinfo`，许可文字与链接均为空。首页提供授权联系方式。当前发布件保留既有正文，新增引用只记录编号、哈希和原创简述。点击角色章节的“原文”可前往来源。完整对照基线保存在仓库的 `docs/validation/wiki-guides-20261118.json`。[金石钟楼百科](https://clocktower-wiki.gstonegames.com/)

## 校对与发布

`brief/packets.json` 收录原创机制说明以及标明可选的策略。一次选择给出一个用途的完整段落，预算少一个字符也不拆分。角色能力中涉及的时机、选择方、目标数和结果按角色核对，适用的醉毒、登记与关键例外一起保留。特殊互动的更完整说明由原角色页提供。各条的 `paragraphRefs` 对应本地正文段落或固定修订的原文段落。跨角色引用保留其角色前缀。

`source-checked` 记录本次由 Codex 对照来源的编辑核查。版本 wiki-2026-11-21.2 另经独立的 AI 复核，72 份官网固定修订均可读取。216 条卡的用途、修订链接、逐条断言指纹、来源段落和修正原因见 [复核记录](../../../../docs/validation/ai-semantic-cards-20261121.json)。角色简介的补充段落在角色文件的 overviewReferences 中仅保存标识和指纹。独立人工签核仍待进行。更改措辞、引用、修订或条件后，维护者需要重新核对并更新对应的审核指纹。检查器独立校验关键角色条件、策略语气、出处和内容哈希。

在仓库根目录执行 `pnpm --filter @ticktale/characters wiki:verify` 重建并比对本地清单。执行 `pnpm --filter @ticktale/characters wiki:import SNAPSHOT_DIR` 可只读核验 72 个固定修订。每个输入文件以规范角色 ID 命名，如 `Investigator.json`，内容为来源站 `action=parse` 返回的 `parse.title`、`parse.revid` 和 `parse.text`。

需要在获准分发的新版中收录完整原文时，执行 `pnpm --filter @ticktale/characters wiki:import SNAPSHOT_DIR NEW_RELEASE_DIR GRANT_JSON`。授权记录的 `origin` 必须匹配来源，`scope` 为 `redistribution`，`evidence` 指向与记录相邻的书面依据文件，`evidenceSha256` 为该文件的 UTF-8 文本 SHA-256，`revisions` 按角色列明覆盖的修订，`releaseVersion` 为新版本号。维护者核实书面依据的真实性和适用范围。导入器逐章保留嵌套结构和链接，检查归一化后的全文，完成后把候选目录一次性发布到指定的新路径。失败保留原发布件。正式采用候选前重新核对简卡与构建清单。
