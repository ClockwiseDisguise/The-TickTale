# 可信插件架构：职责、取舍与用例

> 当前契约：2026-11-13。本文解释当前实现的边界；具体流程见 [Architecture.md](../../design/engine/Architecture.md)，运行限制见 [Runtime.md](../../guides/operations/Runtime.md)。TaskLog 保留当时的实现与讨论，不是当前 API 指南。

## 插件与玩家位于不同的信任边界

角色插件是服务端第一方规则代码，可以读取真实角色、队伍、阵营、生死与醉毒状态。玩家浏览器只应收到有权知道的信息。因此，“插件能否知道真相”不需要另一套保密接口；“哪些内容可以交给玩家”仍需要投影、授权与明确的数据载荷。

插件使用 `ctx.self` / `ctx.players` 读取真实快照。需要角色文本中的“被当作”规则时，显式调用 `ctx.registration.identity` / `status` / `candidates`。这让调用点直接表达规则问题，而不是先进入一套通用感知机制，再寻找绕过它的真值入口。

## 删除的结构与原因

| 删除的结构 | 当前写法 | 删除原因 |
|---|---|---|
| QueryContext、truePerceive / trueStatus 及重复的 TruePlayer / PerceivedPlayer | 真相读 self / players；登记返回 RegisteredIdentity | 插件已有真实快照，不需要重复的真值 resolver 和模糊的感知命名；登记是独立游戏规则 |
| perception 目录与旧应答钩子 | registration 目录；onIdentityRegistration / onStatusRegistration | 命名应说明这是角色规则裁定，而不是替插件隐藏秘密 |
| 旧 layers、MaladyLayer 与按施加者阵营推断病种 | 必需的 StatusState.effects，效果显式记录 drunk / poisoned | 同一状态只保存一种表示；病种来自能力规则，不来自来源的善恶阵营 |
| applyMalady / releaseMalady 与上下文 purify 捷径 | update 中的 draft.effects.create / suspend / resume / end / purify | 效果与私有记账需要一起提交，多套写入口会绕开原子性与通知时序 |
| 可写 ctx.state 与排期时的记账副作用 | DeepReadonly 分离快照；所有写入经 update | 角色可信不代表可以有两条不同的提交路径；嵌套数组修改也必须触发一致的事务与缓存版本更新 |
| Drunk 的 generation、scheduledNight 等排期记账 | 纯排期捕获 view.ability.instanceId，运行时核对当前能力 | 身份换代已经是宿主事实，不需要角色再维护一份“计划是否过时”的平行状态 |
| core 的专用信息选择及假信息生成端口/校验实现 | characters 构造问题与 schema；core storyteller.decide 与 inform(info) | 信息真假、候选和措辞属于角色能力策略；通用引擎只负责等待裁定与实际送达 |

这些删除不提供别名、兼容导出或测试替身中的旧写法。`PlayerRef` 位于 domain/player-ref.ts，只含公开/操作所需的 seat 与 alive。`RegisteredIdentity` 表达裁定结果；真实内部玩家使用 `PluginPlayer` 快照，不再复制一套“真玩家”模型。

## 保留的机制及它们解决的规则问题

### 登记裁定与一致性

间谍、陌客可能按角色规则登记成其他角色、队伍或阵营；Zombuul 一类规则可改变别人得到的状态登记。对应的 `IdentityRegistrationEvent` / `IdentityRegistrationResponder` 与 `StatusRegistrationEvent` / `StatusRegistrationResponder` 在被查玩家自己的真实上下文运行。角色判断醉毒是否使登记失效；宿主不统一跳过这些钩子。

身份裁定缓存保证同一能力上下文、同一权威版本中，先筛候选、再读命中者身份时使用同一次裁定，不为一次信息反复询问说书人。私有记账的 update 或相关权威身份、效果等变化会使旧结果失效。缓存服务于裁定的一致性，不是保护插件看不到真相；无应答者的身份直接由当前权威数据取得。状态登记单独运行，不把身份缓存扩大为全局“感知世界”。

`registration.identity(player, reading)` 显式区分 `role`（角色/队伍）与 `alignment`（阵营）。事件携带 reading，每个维度独立裁定、独立缓存；角色保留未读取维度的真相。同一能力先查阵营再查角色不会互相覆盖。消费方读取规则要求的字段，不能由登记角色重新推断队伍。座位、注册角色及 allowed 选项约束仍要校验，以拒绝无效裁定。

### 提名处决与死亡替代

`onNomination` 可返回 `immediateExecution`，由宿主走完整处决及白天收尾流程；是否醉毒失效由角色自行决定。贞洁者先在 update 中消耗首次提名，再判断是否处决。死亡管道的 `onWillDeath` 在保护与仲裁之后、落实死亡之前询问死者自己，镇长可在这里提交替死；保护优先，pierce 跳过替代阶段。宿主不按醉毒统一过滤这些钩子。它们表达结算顺序，保留后不构成插件权限层。

### 效果来源与生命周期

真实效果保存稳定 ID、显式种类、目标、来源能力 instanceId / seat / role / key、active / suspended / ended 以及独立的暂停原因。它们解决重叠来源、持续效果清理与跨夜恢复：暂停不是删除，结束不是暂停，移除一个来源不能移除另一个来源。死亡或换角色时，旧能力仍能按原 ID 收尾；A→B→A 也不能让 A 的旧能力实例重新生效。

`StatusState.effects` 是唯一醉毒记录；只有 active 效果贡献真实状态。净化在事务中结束匹配的 active 与 suspended 效果，因此不会在其他暂停原因解除后重新冒出。

### 原子事务与确定性反应

`ctx.state` 每次返回递归只读、与权威数据分离的快照。角色所有私有记账与效果修改通过一个同步 update 回调提交，非法或异步回调不提交；已提交后的草稿也不再与权威对象共享引用。这使“目标记账已更新但效果没建成”之类半次修改无法发生。

```ts
await ctx.update(draft => {
  const effectId = draft.effects.create({ target: target.seat, kind: 'poisoned' });
  draft.state.poison = { target: target.seat, effectId };
});
```

效果提交之后才派发 onStatusChanged，按目标和观察者座位顺序处理。钩子内 update 立即提交，新增通知等当前钩子返回后继续；最外层 update 等派生通知排空。有界反应循环保护让错误显式失败。这些约束维护真实游戏因果顺序；它们不是对角色代码的权限沙箱，也不是整条命令的回滚系统。通知抛错时，先前已提交的事务仍然存在。

### 显式模拟与能力绑定

酒鬼转发伪装角色时，`ctx.simulate(role, statePath)` 保留真实 self，绑定 simulated 能力身份与嵌套记账路径。choose、说书人问题来源、效果来源与 update 都随模拟能力绑定到同一根事务。角色自行决定模拟能力的选择、信息和有效效果，core 不提供假击杀结果或假效果 ID。

`NightScheduleView` 只有只读 self、players、state、ability 与 nightNumber；排期钩子返回行动计划，不修改记账。Drunk 计划捕获能力 instanceId，执行时在建立醉酒效果前后核对当前实例，阻止等待或换角后的旧计划继续转发。实际效果与记账发生在行动上下文的 update 中。

## 信息策略与通用决策如何协作

characters 的 `ability/ability.ts` 提供 learnInformation：清醒时可显式提出正常信息裁定问题，失效或 simulated 时构造适合该能力的假信息问题。校验集中在 `validation/`：`fake-info.ts` 校验假信息载荷，`pair-information.ts` 校验“两名玩家之一是某角色”的组合。信息助手决定何时需要说书人、提供何种参考真相、表单和 schema，再调用通用 `ctx.storyteller.decide`；最终 `ctx.inform(info)` 只送达并记录那条严格 GameInformation。ctx.action.run/resolve/rule/state 记录角色语义，宿主记录实际选择、收件与机制变化；唯一事件契约与权限边界见 [Logging.md](Logging.md)。

`ctx.scriptRoles` 是从宿主注入注册表提取的只读 `{ id, team }[]`。信息助手用它约束可呈现的角色池，使移动策略归属后仍保留剧本限制。core 中保留问题表单的可传输类型，客户端也保留相应 DTO、控件与输入校验；保留一个表单形状不等于由 core 选择信息内容或执行角色专用校验。

## 具体用例

| 用例 | 使用的事实与操作 | 为什么需要这条边界 |
|---|---|---|
| 小恶魔自杀后选择接任爪牙 | 从 players 取真实存活爪牙，再决定并 changeRole | 陌客登记成爪牙不获得接任资格；间谍登记成镇民不失去真实爪牙资格 |
| 洗衣妇寻找镇民信息 | registration.candidates 与 identity；角色侧组合问题/schema | 间谍/陌客的登记可参与规则；同次候选与身份读取保持一致；候选不能扩到剧本外 |
| 占卜师干扰项 | 插件读自己的记账，并在自己的判断中结合登记结果 | 干扰项只影响占卜师，不应被写成影响所有能力的全局登记规则 |
| 普卡醉着选择新目标 | 完成选择；角色暂停旧毒、不建立新毒或杀旧目标 | 宿主保留真实效果身份与结果，角色表达跨夜时长、暂停恢复和独立结算 |
| 净化暂停中的毒 | update 中 draft.effects.purify | 效果结束后不能被来源恢复；同一事务可同步清理相关记账 |
| 酒鬼换角后旧计划仍被持有 | 比较捕获的 ability.instanceId 与当前实例 | 不需要可写排期视图或另一套 generation；旧能力不能冒充重新获得的同名能力 |

## 客户端边界继续校验

choose 的玩家候选重新构造为公开 PlayerRef；inform / informPlayer 的实际消息与 action 的严格事件载荷由角色明确构造，不能展开内部真实玩家。投影按查看者裁剪真实状态、私密日志与待决策；玩家已知身份来自发牌知识快照，不从真实 self 自动补全。命令与答案必须经过协议形状、权限、候选及 schema 校验。这些检查针对外部输入与秘密向客户端传播的边界，不能因为服务端角色可信而删除。

目前仍是单服务端、内存对局。上述效果事务、缓存和能力绑定不承诺事件溯源、进程重启恢复或整个命令的原子回滚；运行边界以 Runtime.md 为准。
