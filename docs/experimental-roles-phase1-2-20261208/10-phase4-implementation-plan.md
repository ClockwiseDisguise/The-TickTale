# 第四阶段后端实施计划（2026-12-09）

**规格：** [第四阶段七角色方案](06-phase4-roles-plan.md)。用户已授权直接实施，前端继续暂缓；保持main工作区与既有并行改动，不自行提交推送。

**目标：** Cult Leader、Psychopath、Boomdandy、Al-Hadikhia、Legion、Lil' Monsta、Summoner接入角色插件、官网相克及core→room→protocol→AI完整调用链。

**执行方式：** 根据用户减少不必要步骤的要求，公共接口先约定、互不重叠模块并行；实际行为先红后绿；新增范围定向回归，接口收敛后集中类型检查及一次整体复核。既有失败单独记录，不重复运行不受影响的全量套件。

## 公共契约

```ts
// collectChoices复用既有DecisionGateway；choice为option id或player seat。
collectChoices({seats, mode, visibility, prompt, questionFor,
  timeoutMs, shareDrafts, mutableUntilDeadline, beforeEach}): Promise<ReadonlyMap<number, JsonValue | undefined>>;
// setup.virtual声明不占座能力；noStartingDemon声明替换普通恶魔名额。
// ctx.demons()/setDemonHolder由统一恶魔查询及代币端口实现。
// onBeforeExecutionDeath发生于处决成立后、死亡提交前，可返回preventDeath。
```

- 群体选择不借用普通投票、待处决或亡者票；封存选择仅授权本人/说书人，公开选择与协商只向声明的受众投影。串行下一目标在前一选择完成后才公告。
- 恶魔集合统一处理实际恶魔与代币持有者；保持持有者原角色、能力及阵营。虚拟角色只由唯一匹配的实际设置配置启用，不因出现在剧本就自动激活。
- 角色、相克声明规则；core、room和AI不能新增角色ID、角色状态键或公告文本特判。

## 实施清单

- [x] 通用群体决策及房间计时、草稿、投影、重连与AI选择。
- [x] 处决前死亡拦截；Cult Leader、Psychopath、Boomdandy真实后端入口。
- [x] Al-Hadikhia顺序公告、生死选择与最终三人存活检查。
- [x] 虚拟角色、无恶魔设置、代币及登记；Legion、Lil' Monsta、Summoner。
- [x] 核对官网与全部对应相克，升级已有unsupported，未实现对手继续明确标记。
- [x] 正式注册、资料与摘要；角色及相克调用链、类型、架构边界集中验收，更新实施记录。

## 官网修正规则

按当前官方页面实施并记录与草案的差异：异教领袖每日一次，可由任何阵营发起；哈迪寂亚选择零人或恰好三人；炸弹人允许倒数截止前改指；小怪宝包括死爪牙参与照看，罂粟种植者在场时须串行唤醒直至接手；召唤出的恶魔当夜行动。来源及相克逐项保存于最终报告。

最终实现、官网修正、集中验收与暂缓范围见[实施与验收记录](11-phase4-verification.md)。AI具体文案按用户要求仅创建空文件，不补策略正文。
