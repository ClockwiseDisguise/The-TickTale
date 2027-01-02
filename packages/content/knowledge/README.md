# 离线角色资料

版本和覆盖数字见 `manifest.json`。网页与宿主通过 `@ticktale/content/knowledge/full` 按角色或文章加载。游戏插件是否可使用由注册表决定。

## 已收录的内容

`roles/` 随仓库收录 72 个角色在金石钟楼百科固定修订中的 702 个文字章节。每个角色的 `readingSections` 按原顺序保存正文、段落、列表与链接。玩家可以在角色页阅读游玩建议，以及 51 个角色的伪装建议或 21 个角色的对抗建议。展开「完整角色原文」可以通读角色背景、能力、范例与运作方式。两篇规则文章与一篇《用户手册》位于 `articles/`。

2026-11-21 项目维护者确认作者已许可本项目将这 72 份角色正文随仓库分发并在本站展示。`provenance.json` 记录本次确认的凭据指纹与逐角色修订号。既有能力段落和 72 份伪装或对抗建议的指纹在导入时逐一复核，对照基线位于 `docs/records/validation/role-knowledge/wiki-guides-20261118.json`。各节保留原站链接。[金石钟楼百科](https://clocktower-wiki.gstonegames.com/)

## 本机阅读官网快照

已有金石钟楼百科的固定修订快照时，在仓库根执行 `pnpm --filter @ticktale/content wiki:local SNAPSHOT_DIR`。导入器核对角色、修订和建议章节指纹，按官网顺序保存各二级标题下的正文、嵌套列表与链接。目录、编辑按钮及远程图片不进入本地文字版。全部通过后，原子替换本机 `.data/wiki-reading/<知识版本>.json`。

日常开发和线上构建直接按角色加载仓库内的正文。独立阅读时，依次执行 `pnpm --filter @ticktale/web wiki:local:build` 与 `pnpm --filter @ticktale/web wiki:local:preview` 即可打开本机静态站，构建产物位于 `.data/wiki-preview/`。独立阅读器优先使用同版本本机快照。

正式站的大厅百科和公开入口 `/wiki-reading.html` 共用页面与角色正文。公开入口可以直接分享给未登录的读者，例如 `/wiki-reading.html#wiki/Investigator?section=bluff`。

## 校对与发布

当前知识清单版本为 `wiki-2027-01-02.1`。华灯初上和山雨欲来共收录 48 份本站原创角色摘要，目录 `roles-index.json` 与 `roles/<图鉴ID>.json` 均保留对应的官网固定修订。山雨欲来的[暴君](roles/Baojun.json)和[暴君（旧）](roles/BaojunLegacy.json)分别引用修订 6395 和 5993。死神是本地角色（`edition: custom`），没有官网固定修订与来源链接。未收录的建议章节留空，`wiki:sync` 跳过没有原文章节映射的本站摘要。

[失忆者](roles/Amnesiac.json)参考[英文官方百科修订 3587](https://wiki.bloodontheclocktower.com/index.php?title=Amnesiac&oldid=3587)。本站把说书人可指定的能力限定为其他已注册角色的能力。该变体及范例由本站撰写，来源类型为 `wiki-reference`。

[无神论者](roles/Atheist.json)参考[英文官方百科修订 3585](https://wiki.bloodontheclocktower.com/index.php?title=Atheist&oldid=3585)。本站以每晚选择爪牙和恶魔能力、自由裁定送达信息来实现说书人打破规则的能力。正文和范例由本站撰写，来源类型为 `wiki-reference`。

实验性角色通过 `roles/` 提供仓库摘要和官方固定修订引用，寡妇、罂粟种植者、魔术师分别固定至 3616、3550、3556；这些摘要不计入上述 72 份授权原文。角色文件保留来源段落 ID 与修订，角色简介的补充段落在 `overviewReferences` 中记录标识和指纹。清单记录 Codex 于 2026-11-21 进行的来源核查，独立人工签核仍待进行。

在仓库根目录执行 `pnpm --filter @ticktale/content wiki:verify` 重建并比对本地清单。检查器校验完整章节、来源段落、分发授权和公开元数据的指纹。历史简卡及其来源修订核查见 [复核记录](../../../docs/records/validation/role-knowledge/ai-semantic-cards-20261121.json)。

执行 `pnpm --filter @ticktale/content wiki:import SNAPSHOT_DIR` 可只读核验 72 个固定修订。每个输入文件以来源角色 ID 命名，如 `Investigator.json`，内容为来源站 `action=parse` 返回的 `parse.title`、`parse.revid` 和 `parse.text`。

需要在获准分发的新版中收录完整原文时，执行 `pnpm --filter @ticktale/content wiki:import SNAPSHOT_DIR NEW_RELEASE_DIR GRANT_JSON`。授权记录的 `origin` 必须匹配来源，`scope` 为 `redistribution`，`evidence` 指向与记录相邻的书面依据文件，`evidenceSha256` 为该文件的 UTF-8 文本 SHA-256，`revisions` 按角色列明覆盖的修订，`releaseVersion` 为新版本号。维护者核实书面依据的真实性和适用范围。导入器逐章保留嵌套结构和链接，检查归一化后的全文，完成后把候选目录一次性发布到指定的新路径。失败保留原发布件。正式采用候选前重新核对来源与构建清单。

本次仅清空调查清单指定的93个仓库建议章节，保留对应的空数组与来源信息；其他chat和授权原文的建议、角色能力和规则不变。`readFull`对这些空章节返回`absent`，不回退复制Wiki或生成建议。今后AI具体文案仅创建空文件或空章节。
