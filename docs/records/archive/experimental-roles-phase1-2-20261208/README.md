# 实验性角色阶段 1–2 推进开发指引

评估与规划日期：2026-12-08。前置基线：[2026-12-04 实验性角色评估](../experimental-roles-jinx-20261204/01-experimental-roles.md)、角色注册数 **96**（基础三剧本 72 + Balloonist 1 + A 组 14 + B 组已完成 9）。

2026-12-08 实施更新：前两阶段21个角色使注册数达到117。第三阶段八角色与相克已接入，当前代码注册 **125** 个角色，房间、协议和AI统一接线及独立代码审查完成，见[第三阶段实施记录](07-phase3-verification.md)。全量测试的既有失败与官方来源缺口单独记录。前两阶段完整记录见[实施报告](04-implementation-report.md)；前端专用交互继续暂缓。

---

## 1. 为什么重新划分阶段

2026-12-08 已完成**角色与能力解耦（`GrantedAbility`）+ 说书人虚拟载体（`STORYTELLER_SEAT = 0`）**引擎底座升级，使原本阻塞在 C 组的 6 个多能力/非座位角色（Plague Doctor、Boffin、Pixie、Hermit、Cannibal、Alchemist）大幅降维，前移至前两阶段。

剩余 **42 个未实现角色** 分为 5 个阶段：

| 阶段 | 数量 | 定位 | 核心特征 |
| --- | --- | --- | --- |
| **Phase 1（本目录覆盖）** | **11** | 直接收割期 | 几乎零底座改动，直接复用现有执行器与 `GrantedAbility` / `seat = 0` |
| **Phase 2（本目录覆盖）** | **10** | 轻量局部补丁期 | 每 2 个角色只需补 1 个边界清晰的小原语，互不耦合、可并行推进 |
| **Phase 3（本目录覆盖）** | **8** | 事务与白天策略化 | 原子批量换角、后置首夜设置、提名/投票额度与盲投（Engineer、Hatter、Kazali、Golem、Banshee、Vizier、Organ Grinder、Leviathan） |
| **Phase 4（本目录覆盖）** | **7** | 群体交互子流程 & 特殊恶魔 | 通用群体表决/对决子阶段、夜间串行交互、恶魔代币与群体恶魔（Cult Leader、Psychopath、Boomdandy、Al-Hadikhia、Legion、Lil' Monsta、Summoner） |
| Phase 5（后续立项） | 6 | 独立模式与开放边界 | 强制连锁提名、实时观察通道、防泄密义务、非玩家目标与模板化能力（Riot、Wraith、Zealot、Atheist、Amnesiac、Wizard） |

---

## 2. 本目录文档导航

| 文档 | 内容 |
| --- | --- |
| [01-ability-decoupling-baseline.md](01-ability-decoupling-baseline.md) | 已落地的 `GrantedAbility` 与 `STORYTELLER_SEAT = 0` 底座契约、调用方式与验收基线 |
| [02-phase1-roles-plan.md](02-phase1-roles-plan.md) | Phase 1（11 个角色）分批实现方案、相克边界与验收清单 |
| [03-phase2-roles-plan.md](03-phase2-roles-plan.md) | Phase 2（10 个角色）5 项小原语接口草案、角色实现方案与验收清单 |
| [04-implementation-report.md](04-implementation-report.md) | 21 角色后端实现、完整调用链、规则修正、验证结果和剩余验收边界 |
| [05-phase3-roles-plan.md](05-phase3-roles-plan.md) | Phase 3（8 个角色）批量换角事务、白天流程策略化、盲投可见性与跨日终局方案 |
| [06-phase3-implementation-plan.md](06-phase3-implementation-plan.md) | Phase 3 后端实施任务与统一调用链约束 |
| [07-phase3-verification.md](07-phase3-verification.md) | Phase 3 后端实现、规则修正、接口与验收记录 |
| [08-phase3-known-failures.md](08-phase3-known-failures.md) | 全量测试既有40项失败的完整名称与基线对照 |
| [09-phase3-decisions.md](09-phase3-decisions.md) | 实施期间的规则、接口与兼容取舍，按作出顺序保留 |
| [10-phase4-implementation-plan.md](10-phase4-implementation-plan.md) | 第四阶段后端实施范围与公共契约 |
| [11-phase4-verification.md](11-phase4-verification.md) | 七角色、34组相克、完整调用链与验收边界 |
| [06-phase4-roles-plan.md](06-phase4-roles-plan.md) | Phase 4（7 个角色）通用群体交互原语、夜间串行交互与特殊恶魔形态方案 |

---

## 3. Phase 1–4 角色总览与进度台账（共 36 个）

| 阶段 | 批次 | 角色 | 类型 | 原分组 | 所需引擎前置 | 状态 |
| --- | --- | --- | --- | --- | --- | --- |
| Phase 1 | 1A | 解谜大师 Puzzlemaster | 外来者 | B | 无（复用来源化醉酒与 `dayAbilities`） | 后端已实现，见验收报告 |
| Phase 1 | 1A | 痢蛭 Lleech | 恶魔 | B | 无（复用防死、中毒与连锁死亡） | 后端已实现，见验收报告 |
| Phase 1 | 1A | 食人魔 Ogre | 外来者 | B | 复用已有静默状态变更与显式通知 | 后端已实现，见验收报告 |
| Phase 1 | 1A | 赏金猎人 Bounty Hunter | 镇民 | B | 无（已有 `one-evil-townsfolk` 声明） | 后端已实现，见验收报告 |
| Phase 1 | 1B | 巡山人 Huntsman | 镇民 | B | 依赖 Damsel 同步落地 | 后端已实现，见验收报告 |
| Phase 1 | 1B | 落难少女 Damsel | 外来者 | B | 无（复用 `dayAbilities`、`gameFlags`、`winClaim`） | 后端已实现，见验收报告 |
| Phase 1 | 1B | 提线木偶 Marionette | 爪牙 | B | 无（复用模拟认知 + `systems` 互认） | 后端已实现，见验收报告 |
| Phase 1 | 1C | 瘟疫医生 Plague Doctor | 外来者 | C | 已就绪（`STORYTELLER_SEAT = 0` + `grantAbility`） | 后端已实现，见验收报告 |
| Phase 1 | 1C | Boffin | 爪牙 | C | 已就绪（`impairmentMode: 'granter'`） | 后端已实现，见验收报告 |
| Phase 1 | 1C | 小精灵 Pixie | 镇民 | C | 已就绪（`onMadness` + `grantAbility`） | 后端已实现，见验收报告 |
| Phase 1 | 1C | 隐士 Hermit | 外来者 | C | 已就绪（单座多 `grantAbility` 实例） | 后端已实现，见验收报告 |
| Phase 2 | 2A | 狼人 Lycanthrope | 镇民 | C | 外部登记覆盖（`externalIdentityRegistration`） | 后端已实现，见验收报告 |
| Phase 2 | 2A | 传教士 Preacher | 镇民 | C | 正交能力禁用层（`silenced`） | 后端已实现，见验收报告 |
| Phase 2 | 2B | 食人族 Cannibal | 镇民 | C | 处决真正致死的因果快照 | 后端已实现，见验收报告 |
| Phase 2 | 2B | 炼金术士 Alchemist | 镇民 | C | `ctx.choose` 说书人改选拦截 | 后端已实现，见验收报告 |
| Phase 2 | 2C | 梅泽佩莱斯 Mezepheles | 爪牙 | B | 发言证据确认流（秘密词） | 后端已实现，见验收报告 |
| Phase 2 | 2C | 牙噶巴卜 Yaggababble | 恶魔 | B | 发言证据确认流 + 跨日死亡额度池 | 后端已实现，见验收报告 |
| Phase 2 | 2D | 村夫 Village Idiot | 镇民 | C | 开局声明式同角色上限（0–2 额外） | 后端已实现，见验收报告 |
| Phase 2 | 2D | 堤丰之首 Lord of Typhon | 恶魔 | C | 开局环形连续邪恶链校验 | 后端已实现，见验收报告 |
| Phase 2 | 2E | 异端分子 Heretic | 外来者 | C | 终局独立全局反转阶段 | 后端已实现，见验收报告 |
| Phase 2 | 2E | 政客 Politician | 外来者 | C | 终局个人胜负表与责任裁决 | 后端已实现，见验收报告 |
| Phase 3 | 3A | 工程师 Engineer | 镇民 | C | 原子批量换角事务（`ctx.changeRoles`） | 后端实现与独立审查完成 |
| Phase 3 | 3A | 帽匠 Hatter | 外来者 | C | 原子批量换角事务 + 邪恶多方选角汇聚 | 后端实现与独立审查完成 |
| Phase 3 | 3A | 卡扎力 Kazali | 恶魔 | C | 两段式开局（独立前置爪牙指派） | 后端实现与独立审查完成 |
| Phase 3 | 3B | 魔像 Golem | 外来者 | B | `dayPolicy`（整局 1 次提名限制） | 后端实现与独立审查完成 |
| Phase 3 | 3B | 报丧女妖 Banshee | 镇民 | C | `dayPolicy`（0/1/2 票免扣死票） | 后端实现与独立审查完成 |
| Phase 3 | 3B | 维齐尔 Vizier | 爪牙 | C | `onPostVote` 计票后同步立即处决窗口 + 公开身份 | 后端实现与独立审查完成 |
| Phase 3 | 3C | 街头风琴手 Organ Grinder | 爪牙 | C | `voteVisibility: 'blind'` 端到端四层盲投脱敏 | 后端实现与独立审查完成 |
| Phase 3 | 3C | 利维坦 Leviathan | 恶魔 | C | 跨日善良处决计数 + 第 5 天黄昏终局 + 无夜杀相克 | 后端实现与独立审查完成 |
| Phase 4 | 4A | 异教领袖 Cult Leader | 镇民 | B | 通用群体决策原语（独立全员加入表决） | 后端已实现，见第四阶段实施记录 |
| Phase 4 | 4A | 精神病患者 Psychopath | 爪牙 | C | 处决前挂点 + 双人盲选猜拳对决 | 后端已实现，见第四阶段实施记录 |
| Phase 4 | 4A | 炸弹人 Boomdandy | 爪牙 | C | 处决后缩减 3 人 + 主持可控倒数全体指人 | 后端已实现，见第四阶段实施记录 |
| Phase 4 | 4B | 哈迪寂亚 Al-Hadikhia | 恶魔 | C | 夜间串行公告 + 私密生死选择（可复活） | 后端已实现，见第四阶段实施记录 |
| Phase 4 | 4C | 军团 Legion | 恶魔 | C | 复合团队登记 + 群体共享夜杀 + 全邪恶票归零 | 后端已实现，见第四阶段实施记录 |
| Phase 4 | 4C | 小怪宝 Lil' Monsta | 恶魔 | C | `demonHolderSeat` 代币解耦 + 爪牙意向同步 | 后端已实现，见第四阶段实施记录 |
| Phase 4 | 4C | 召唤师 Summoner | 爪牙 | C | 无恶魔开局 + 第 3 夜造恶魔承诺期 | 后端已实现，见第四阶段实施记录 |

---

## 4. 统一完成定义（DoD）

每个批次交付均需满足：

1. **规则固定**：在测试与资料中固定英文官网修订口径与所采用的可选规则，不沿用旧文案。
2. **后端全链路接通**：插件注册（`packages/characters/src/registry.ts`）、开局约束、夜间行动序、局中首次获得、资料与策略卡（`packages/content`）、必要的房间/协议/AI 合法候选接线。
3. **相克显式化**：涉及未实现角色的官方相克必须在 `packages/characters/src/interactions/` 登记为 `unsupported`（开局拦截），涉及已实现角色的相克按 `automatic` 或 `assisted` 落地并补测。
4. **验证基线**：
   - `pnpm --filter @ticktale/core typecheck` 与 `pnpm --filter @ticktale/characters typecheck` 通过；
   - `pnpm --filter @ticktale/core test` 全量通过；
   - 新增角色专项测试（正常、醉毒、涡流、登记、死亡/换角、重复调用/幂等、相关相克）全部通过。
5. **协作纪律**：遵守 [AGENTS.md](../../../../AGENTS.md)，仅提交当前批次改动，不覆写其他并行开发内容；提交信息采用 `<英文简写>. <中文说明>`。
