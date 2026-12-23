# 4. 新添角色前端 UI 适配清单

面向 A 组（14 个）、B 组（20 个）及 Phase 1–4 新增实验角色的前端统一适配规范。核心原则：**按“渲染能力面”归类复用通用组件，不为单个角色重复写专属弹窗或页面。**

---

## 1. 通用基础接入（所有新角色必经）

| 接入点 | 主要文件 | 适配内容 |
| --- | --- | --- |
| **角色目录与图标** | `shared/roles/catalog`、`night/ActionIcon.tsx` | 同步新增角色 ID、中文名、队伍配色、技能简介与百科条目；缺专属头像时沿用文字/纹章回退 |
| **行动名称与结果文案** | `night/actionNames.ts`、`actions/roleCopy.ts`、`actions/roleReceiptCopy.ts`、`actions/roleResultCopy.ts` | 补齐行动队列标题、操作提示语、玩家私密回执与日志摘要文案 |
| **开局准备与配置** | `preparation/`、`room/` | 支持多实例角色计数（Village Idiot 0–2 额外）、外来者自由增减（Xaan / Kazali / Lord of Typhon / Hermit）、无恶魔开局（Summoner / Lil' Monsta）及 `unsupported` 相克开局拦截原因展示 |

---

## 2. 新增信息类型与回执卡片

统一复用 `InformationPlanAction` / `RoleListInformationAction` / `SubjectiveInformationAction` 与 `NightInformation`：

| 信息形态 | 覆盖角色 | 展示要点 |
| --- | --- | --- |
| **单人 / 多人座位卡** | Steward（1 人）、Knight（2 人）、Noble（3 人）、High Priestess（1 人）、Bounty Hunter（邪恶目标）、Choirboy（恶魔）、King（角色/通知） | 复用座位徽章列表；第三方通知（Nightwatchman / Preacher / Widow）默认隐藏来源，仅 `revealSource: true` 时显示能力来源 |
| **枚举 / 方向 / 阵营卡** | Shugenja（顺/逆时针）、General（善/邪/均势）、Village Idiot（善/邪）、Harpy（疯狂目标与邪恶对象） | 复用结构化枚举徽章 + 说书人侧裁决下拉/单选 |
| **主观文本 / 秘密词卡** | Fisherman（建议）、Mezepheles（秘密词）、Yaggababble（秘密短语）、Gossip/Madness 证据 | 文本只读展示卡（玩家端持久可回看）；说书人端支持填词/模板选取 |
| **额外能力 / 在场通知卡** | Boffin（恶魔与 Boffin 得知额外善良能力）、Alchemist（得知爪牙能力）、Damsel（爪牙得知在场）、Widow（善良得知在场）、Snitch（爪牙 3 伪装） | 复用角色令牌卡片，严格按收件人投影，屏蔽 Marionette |

---

## 3. 座位标记、魔典与附加能力展示（说书人端 vs 玩家端）

| 能力面 | 说书人端（圆桌 / 魔典 / 座位详情） | 玩家端（严格防泄密） |
| --- | --- | --- |
| **附加能力实例（`GrantedAbility`）** | 座位卡旁展示额外能力小徽章（Boffin、Pixie、Hermit、Alchemist、Cannibal）；说书人专属持能区展示 `seat = 0`（Plague Doctor）当前持有的爪牙能力 | `hiddenFromOwner: true`（如 Cannibal）绝不展示；已知获得的额外能力（Alchemist / Boffin / Pixie）在「角色」Tab 以副卡展示 |
| **正交状态与专属标记** | 区分显示：醉酒、中毒、**传教士禁用（Silenced）**、**狼人 Faux Paw 伪邪恶**、**痢蛭宿主**、**村夫指定醉酒**、**小怪宝恶魔代币（`demonHolderSeat`）** | 玩家端一律隐藏真实醉毒/禁用/伪邪恶/宿主标记；小怪宝照看者按规则可见自己持宝 |
| **认知覆盖与静默变阵营** | 魔典同时展示真实角色与认知角色（Marionette / Drunk / Hermit+Drunk），标注 Ogre 真实阵营 | 玩家端仅展示认知身份；Ogre 静默改阵营不弹阵营变化提示 |

---

## 4. 特殊交互卡片与公屏状态

| 交互场景 | 对应角色 | 前端组件落点 |
| --- | --- | --- |
| **说书人白天静态工具卡** | Tinker、Cerenovus / Mutant / Harpy / Pixie（疯狂）、Mezepheles / Yaggababble（短语确认 & 额度下刀） | 白天队列左侧静态常驻区（按本局实际在场机制动态显隐，详见 [02-storyteller-day-queue.md](02-storyteller-day-queue.md)） |
| **说书人改选拦截卡** | Alchemist | 玩家选完目标后，说书人「决策」Tab 弹出确认/改选卡片（默认保留玩家选择，可改选后放行） |
| **批量换角 / 选爪牙卡** | Engineer、Hatter、Kazali | 多行「座位 ↔ 目标角色」配对表单（校验终态无重复，允许角色互换） |
| **公开身份与全局公告条** | Vizier（开局公开身份）、Leviathan（公开在场 + 天数计数）、Banshee（恶魔致死公开激活）、Fearmonger（换目标提示） | 圆桌座位常驻公开身份徽章 + 顶部状态栏天数/规则提示条 |
| **多票、盲投、群体决策与意向同步** | Banshee、Organ Grinder、Cult Leader、Psychopath、Boomdandy、Al-Hadikhia、Lil' Monsta | 统一复用 `ActionCardShell` 与投票面板策略扩展（详见 [03-action-cards-and-declarations.md](03-action-cards-and-declarations.md)） |

---

## 5. 终局结算页扩展

- **非基础胜负原因文案**：补齐 Goblin、Alsaahir、Fearmonger、Damsel、Cult Leader、Leviathan、Summoner 等胜利原因的中文标题与描述。
- **异端分子反转标注**：结算横幅明确展示“原由 XX 阵营获胜 → 因【异端分子】反转为 YY 阵营获胜”。
- **政客个人胜负展示**：结算名单读取 `playerVerdicts`，对政客单独标注最终转换后的阵营与“个人获胜”徽章。

---

## 6. 推荐分批适配节奏

1. **随骨架一起做（第一批）**：通用基础接入 + Phase 1–2 已落地的 21 个角色信息卡、状态徽章与白天静态工具卡（修补匠、疯狂、短语、牙噶巴卜额度），让当前 117 个已注册角色全部具备完整前端可用性。
2. **随 Phase 3 同步做（第二批）**：批量换角配对卡、报丧女妖多票、风琴手盲投脱敏、维齐尔公开身份与计票后确认卡、利维坦天数条。
3. **随 Phase 4 同步做（第三批）**：通用群体决策行动卡（异教领袖、猜拳、炸弹人倒数、哈迪寂亚串行生死）与小怪宝 `shareDrafts` 意向同步。
