# The TickTale · 工程目录结构设计

> 当前实现（2026-11-06）：运行与配置以 [Runtime.md](../../guides/operations/Runtime.md) 为准。本文的大型目录树、事件溯源、重启恢复、历史服务、AI 与多节点部分保留为长期设计；未标明已落地的目录不保证存在。末尾带日期的记录是历史快照，其中双宿主、旧协议和本地演示说明已失效。

> 配套文档：[`Architecture.md`](../engine/Architecture.md)（游戏核心架构）、[`CharacterSkills.md`](../../reference/rules/CharacterSkills.md)（角色能力与行动顺序）、[`TaskLog/`](../../records/development/)（任务记录）

本文保留游戏核心、前端、房间、通信、账号和对局历史的目录规划。按当前工作树定位模块，见[工程导览](../../reference/platform/README.md)。

HTTP / WS 联机链路、人类与 AI 说书人接入的分阶段开发说明见 [前后端通信与说书人接入开发指南](../../reference/platform/CommunicationAndStorytellerDevelopment.md)。该指南区分当前实现与后续方案，沿用本文的分层和依赖约束。

## AI 玩家在仓库中的位置

[服务端玩家运行时](../../../apps/server/src/application/ai-player/runtime/)按本局成员绑定资料、模型、完整授权事实和唯一座位协调器。发言队列使用机械元数据、时钟、冷却、输入暂停和额度。正式选择、提名、投票、公开能力和魔典遵守房间与引擎权限。时间配置在 [timing.json](../../../apps/server/src/application/ai-player/config/timing.json)。

[LLM 玩家模块](../../../packages/llm/src/player/)包含回合契约、状态合并和请求客户端。[提示文案](../../../packages/llm/content/player/)归 LLM 包。[共享内容](../../../packages/content/)拥有策略卡、人设、公开能力和完整 Wiki 资料。网页与说书人按需读取完整章节。单人和多人共用普通房间运行时，拟想对决沿用独立模拟器入口。详见 [AI 运行架构](../ai/player-refactor-architecture.md)。

## 1. 设计原则

- **先模块化单体，后按需拆分服务**：只有一个可部署的服务端，但包与包之间边界清晰；只有在扩容或团队协作需要时才拆成独立服务。
- **`core` 是纯领域层且确定性可复现**：不依赖 socket、数据库、文件系统、LLM 或真实时钟。所有副作用通过端口（port）注入。
- **服务端是唯一可信边界**：客户端永远拿不到隐藏真相，服务端只下发按查看者裁剪后的投影。
- **每个房间只有一个写入者**：房间与对局的所有变更都经过串行命令队列，避免并发写状态。
- **对局历史的长期目标是事件溯源**：当前尚无持久对局历史或重放服务；账号持久化不保存对局执行栈。
- **前端使用授权后的共享契约**：Web 通过 `protocol` 通信，并直接复用 `core/journal` 从 core 主出口导出的类型、schema 与分类常量；不得导入引擎实现或读取服务器权威真相状态。
- **说书人裁决**通过 core 的 `Storyteller.decide()` 接口接入。模型适配器在 `packages/llm`，脚本说书人供服务端测试使用。

技术栈假设：TypeScript、Node 22、pnpm、React + Vite、Fastify 或 Hono、`ws`、Zod、PostgreSQL + Drizzle、Redis、Vitest。这些都可以替换，不影响目录边界。

## 2. 顶层结构

当前实际运行链路为 `apps/web → protocol → server application → RoomManager → GameSession → core`（网络经 communication 注入端口）。组合根 `server.ts` 共用一个账号容器、HTTP 路由和 WS 网关，`main.ts` 是产品入口。当前工作区含 accounts、characters、communication、content、core、llm、persistence、protocol、room 等包及 web/server 应用。下图记录长期规划。

```text
The-TickTale/
├─ apps/
│  ├─ server/                  # HTTP + WebSocket 组合根（Composition Root）
│  └─ web/                     # React 客户端：玩家 / 说书人 / 旁观者
│
├─ packages/
│  ├─ core/                    # 纯游戏引擎（Architecture.md 的落地）
│  ├─ characters/              # 官方角色插件
│  ├─ game-scripts/            # 剧本定义：暗流涌动 / 歌与月 / 紫罗兰等
│  ├─ protocol/                # 服务端与前端共享的通信契约
│  ├─ room/                    # 房间生命周期、座位、对局会话
│  ├─ accounts/                # 身份、认证、资料、会话
│  ├─ history/                 # 对局记录、时间线、复盘、统计
│  ├─ communication/           # WebSocket 网关、频道、在线状态、可靠性
│  ├─ llm/                     # 模型客户端、提示词与 AI 说书人
│  ├─ persistence/             # PostgreSQL、Redis 适配器与迁移
│  ├─ ui/                      # 共享设计系统与基础组件
│  ├─ config/                  # 共享 tsconfig / eslint / vitest 预设
│  └─ testing/                 # 跨包测试工具与夹具
│
├─ e2e/                        # Playwright 端到端测试
├─ .github/workflows/          # CI 流水线（见第 16 节）
├─ docs/
├─ resources/                  # 原始素材（psd / xcf / 原图）
├─ scripts/                    # 仓库工具与代码生成脚本
├─ patches/
├─ public/                     # 后续迁入 apps/web/public
├─ dist/                       # 构建产物，不应提交到版本库
├─ package.json
├─ pnpm-workspace.yaml
└─ tsconfig.base.json
```

## 3. `packages/core`：游戏核心引擎

```text
packages/core/
├─ package.json
├─ tsconfig.json
├─ src/
│  ├─ index.ts                     # 主出口；测试工具经 ./testing 子路径导出，其余禁止跨包深层导入
│  │
│  ├─ engine/
│  │  ├─ game-engine.ts            # 门面（已落地）：start() 做开局校验、座位/插件状态初始化、发牌（onSetup → onDealt 交付认知身份）与首夜，生命周期 idle→starting→running，发牌或首夜失败都落 failed 并封网关；dispatch() 仅在 running 放行，返回 CommandResult（日志区间 / 检查点 / 提名结果）；state 暴露权威快照（首夜期间与失败后仅作投影 / 诊断）
│  │  ├─ game-loop.ts              # 主循环（已落地）：首夜 / 进白天（dawn 检查点 → 迁移 → 公开条目 → 生死公告 → onDawn）/ 收尾白天（处决结算 → execution 检查点 → onDusk → dusk 检查点 → 置 dayEnded）/ 开夜（迁移 → 公开 dusk 条目 → 跑夜）/ 白天命令 / 终局封卷封网关
│  │  ├─ phase-machine.ts          # 阶段迁移与不变量（已落地）：enterDayPhase / enterNightPhase 校验合法位置并推进 phase + dayNumber、清空 dayState；入夜前要求处决已结算且 dayEnded；不跑结算 / 钩子 / 日志
│  │  ├─ command.ts                # 命令面（已落地）：八条写命令的操作者 + 载荷联合、终局 / 权限 / 阶段与白天收尾 / 座位引用校验；dispatch 在 game-engine
│  │  ├─ game-options.ts           # 开局设置（已落地）：GameOptions / StartGameRequest / 初始阵营默认值；座位可显式覆盖阵营
│  │  └─ context.ts                # 生产版 PluginContext 工厂（Architecture.md §9「引擎接线」）：choose / storyteller / inform / informPlayer / action / kill / revive / changeRole / registration / 效果事务 / 稳定决策 id / 按座位只读 state
│  │
│  ├─ domain/
│  │  ├─ ids.ts                    # 品牌类型 AccountId / RoomId / GameId；局内身份即座位号（不设 PlayerId），AccountId 为跨包共享词汇，映射在大厅
│  │  ├─ game-state.ts             # 权威状态（仅服务端持有）
│  │  ├─ player.ts
│  │  ├─ player-ref.ts             # 最小公开/操作引用 PlayerRef { seat, alive }，不携带真实身份
│  │  ├─ role.ts
│  │  ├─ alignment.ts
│  │  ├─ status.ts                 # 必需的 StatusState.effects；仅显式 kind 的 active 效果贡献真实醉毒，死亡真值在 Player.alive
│  │  ├─ phase.ts
│  │  ├─ death.ts
│  │  └─ errors.ts
│  │
│  ├─ plugin/                      # 角色插件机制
│  │  ├─ character-plugin.ts       # CharacterPlugin 接口
│  │  ├─ hooks.ts                  # SetupTrigger（发牌）、NightAction、DeathTrigger、AbilityLostTrigger、DayListener 等
│  │  ├─ plugin-context.ts         # ctx：真实 self/players、registration、scriptRoles、inform / informPlayer / action / choose / kill / night；state 为 DeepReadonly 分离快照，写入经 update
│  │  ├─ plugin-registry.ts        # 注册表，按 id / 阵营 / 行动值查找
│  │  ├─ plugin-state.ts           # 按座位保留的角色私有记账及 DeepReadonly 类型（换角色沿用，所有写入经 update）
│  │  └─ contract.ts               # 插件声明的运行时校验
│  │
│  ├─ night/                       # 对应 Architecture.md 第 4 节
│  │  ├─ night-controller.ts
│  │  ├─ night-pipeline.ts         # 中间件链
│  │  ├─ night-scheduler.ts        # 计算今晚谁行动、按什么顺序行动
│  │  ├─ night-schedule.ts        # ScheduledAction：今晚行动表条目（kind / order / owner / role / run）
│  │  ├─ night-control.ts          # 插件侧夜控接口：insert 插入行动 / suppress 禁止行动 / awaken 复活后补回未到时段
│  │  ├─ night-context.ts         # NightContext：夜晚行动上下文 = PluginContext + 今晚环境（nightNumber，1 起计数）
│  │  └─ action-order.ts           # order / firstNightOrder 解析
│  │
│  ├─ day/                         # 对应 Architecture.md 第 5 节
│  │  ├─ day-controller.ts        # 刻意不落地：昼夜切换时机归 game-loop
│  │  ├─ day-bus.ts                # 白天事件总线（已落地）：emit 按座位序分发到存活玩家的日间钩子，dawn/dusk 同机制；提名/声明/处决的公开条目随分发落账
│  │  ├─ nomination.ts             # 提名宿主入口（已落地）：校验（存活 / 不自提 / 每日发起与受提各一次 / 当日已处决则关闭）→ emit nomination → 跑投票 → 落 NominationRecord 与 pendingExecution；平票清空待处决项
│  │  ├─ voting.ts                 # 指针计票（已落地）：从被提名者下一位起顺时针扫满一圈（被提名者最后）、一次性死人票、投了可撤（无弃票态）；决策点 kind='vote'、稳定 id，举手明细在结算时汇总落账、结果单独落账
│  │  ├─ execution.ts              # 处决结算（已落地）：pendingExecution 交死亡管道（tags: ['execution']）→ emit execution → 公开 life.announced
│  │  └─ public-claim.ts           # 公开声明入口（已落地）：结构校验后 emit publicClaim，不核对真实角色
│  │
│  ├─ death/                       # 对应 Architecture.md 第 6 节
│  │  ├─ death-resolver.ts         # submit 入口：五阶段调度、连锁递归（frame 栈识别嵌套）
│  │  ├─ death-intent.ts
│  │  ├─ death-outcome.ts
│  │  ├─ death-errors.ts           # DeathPipelineError（独立叶子模块）
│  │  └─ stages/
│  │     ├─ collect-prevention.ts  # 阶段 1：收集阻止修饰（存活玩家的 deathImmunity，快照询问）
│  │     ├─ arbitrate.ts           # 阶段 2：仲裁与穿透（pierce 使阻止无效，询问照常）
│  │     ├─ will-die.ts            # 阶段 2.5：代死询问（只问死者自己的 onWillDeath，保护优先、pierce 跳过）
│  │     ├─ apply-death.ts         # 阶段 3：执行死亡（Player.alive 翻转，死者不可再死）
│  │     ├─ death-triggers.ts      # 阶段 4：触发死亡时能力（onDeath 先、onOtherDeath 座位序，受众快照）
│  │     └─ chain-deaths.ts        # 阶段 5：连锁簿记（ChainFrame——无独立 pass，ctx.kill 当场递归）
│  │
│  ├─ revival/                     # 对应 Architecture.md 第 6 节"复活"：死亡真值的反向操作
│  │  ├─ apply-revival.ts          # 翻转 Player.alive（活人不可再复活，其余身份字段不动）
│  │  └─ revival-actions.ts        # 插件面 revive：按座位读权威记录、落实翻面、记 life.changed 事实、onRevived 回调（夜晚接 awaken）
│  │
│  ├─ status/                      # 对应 Architecture.md 第 7 节
│  │  ├─ status-effects.ts         # EffectId / AbilityInstanceId / 来源、暂停原因、事务草稿
│  │  └─ effect-runtime.ts         # 真实效果生命周期、原子 state/effects 提交、确定性状态通知与循环保护
│  │
│  ├─ registration/                # 对应 Architecture.md 第 8 节；显式游戏登记，不是保密层
│  │  ├─ registration-context.ts  # RegistrationContext.identity/status/candidates、RegisteredIdentity 与候选约束
│  │  ├─ identity-registration.ts # createIdentityRegistrationResolver：onIdentityRegistration、权威版本内裁定一致性缓存
│  │  └─ status-registration.ts   # createStatusRegistrationResolver：onStatusRegistration；真实状态直接从 self/players 读取
│  │
│  ├─ storyteller/                 # 通用问题契约与可传输表单形状，不定义角色的信息真假策略
│  │  ├─ decision-point.ts        # 通用问题、答案、schema 接口与表单 DTO 形状
│  │  └─ questions.ts             # 通用问题与答案的 schema
│  │
│  ├─ rules/
│  │  ├─ setup.ts                  # 保留 validateSetup / assertValidSetup 与配比查询 API；公开严格入口；结构入口校验剧本范围
│  │  ├─ game-setup.ts             # 两种校验共享的结构/剧本依赖内核；严格最终指派额外检查真实阵营
│  │  ├─ setup-composition.ts      # 所有入口共享的 5–15 人基础表，查询返回独立副本
│  │  ├─ setup-character-rules.ts   # 独立的设置规则解释器：增减/选择/任意外来者、特殊配比、阵营和真实邻座，不硬编码角色 id
│  │  ├─ win-condition.ts          # 基础胜负兜底（恶魔全灭 / 仅剩两人）+ 插件 winCondition 钩子的链式汇聚
│  │  ├─ role-change.ts            # 换角色宿主入口（已落地）：旧角色 onAbilityLost → 改写 Player.role → 回调夜晚重排；插件面经 ctx.changeRole 调用
│  │  ├─ traveler.ts
│  │  └─ game-end.ts
│  │
│  ├─ journal/                     # 唯一对局事件契约；当前内存实现，详见 Logging.md
│  │  └─ index.ts                 # 严格事件/信息 schema、派生类型、prepareGameEvents/recordGameEvent、权限查询与安全元数据投影
│  │
│  ├─ view/                        # 信息隔离边界（首轮已落地，独立于引擎门面；见 Architecture.md §9「独立视图投影」）
│  │  ├─ public-view.ts            # 公共座位/白天进度/局面；生死只来自公开公告
│  │  ├─ player-view.ts            # 本人已获知身份（宿主知识快照）；缺失时未知，不回退真相
│  │  ├─ storyteller-view.ts       # 真实角色/阵营/生死/票数/醉毒；无限票编码为 unlimited
│  │  └─ projector.ts              # projectGameView：同步纯函数、按查看者隔离、旁观权限取开局设置、独立快照
│  │
│  ├─ events/                      # 领域事件流（下一阶段；本阶段 dispatch 只返回 CommandResult）
│  │  ├─ domain-event.ts
│  │  ├─ event-log.ts
│  │  └─ event-factory.ts
│  │
│  ├─ ports/                       # 注入式依赖
│  │  ├─ clock.ts
│  │  ├─ random-source.ts          # 可播种 RNG，用于复现和测试
│  │  ├─ decision-gateway.ts       # 挂起/恢复玩家与说书人决策；答案按 decisionId 旁路注入，不经命令队列
│  │  ├─ id-generator.ts           # 生成 GameId / RoomId；局内身份是座位号无需生成，账号 id 归 accounts
│  │  └─ storyteller.ts            # 通用 Storyteller 端口的唯一定义处：decide(question)
│  │
│  └─ testing/                     # 经 @ticktale/core/testing 子路径导出，供其他包的测试使用
│     ├─ mock-context.ts
│     ├─ stub-id-generator.ts      # 确定性 IdGenerator 替身（g1/room1 递增）
│     ├─ stub-storyteller.ts       # 脚本化说书人替身：decide 按脚本应答、记录问题
│     ├─ stub-decision-gateway.ts  # 脚本化网关替身：open() 不挂起、按脚本过门槛即 resolve
│     ├─ scenario-builder.ts
│     └─ rule-cases/               # 刺客 vs 士兵、镇长代死等经典判例
│
└─ test/
   ├─ night-pipeline.test.ts
   ├─ game-setup.test.ts          # 严格配比 / 剧本依赖 / 配置叠加 / 特殊模式 / 阵营与邻座 / 输入不变
   ├─ setup-contract.test.ts      # 设置声明形状、候选增减与规则枚举
   ├─ setup-integration.test.ts   # 远端 API 与本地内核整合：已有名额/循环授权/零下限/预览/错误字段
   ├─ day-bus.test.ts
   ├─ nomination.test.ts          # 提名校验 / 事件先于投票 / 记录与待处决项 / 平票作废
   ├─ voting.test.ts              # 指针顺序、结算汇总落账、死人票消耗、门槛与平票、稳定决策 id
   ├─ execution.test.ts           # 处决走死亡管道、阻止、连锁死亡宣布、无待处决项
   ├─ public-claim.test.ts        # 真假声明一视同仁、死者 / 坏座位拒绝
   ├─ death-resolver.test.ts       # 五阶段 / 阶段 4 事件顺序 / DeathEvent 的夜晚与白天 phase / 连锁死亡与来源继承
   ├─ revival.test.ts             # 翻面 / 日志 / 空操作 / 二次死亡 / 夜晚复活补排
   ├─ decision-gateway.test.ts    # 挂起 / 门槛打回 / 旁路注入 / 放弃 / 封网关 / 自带 decisionId
   ├─ journal.test.ts             # 严格校验、不可变历史、大小与受众约束
   ├─ journal-view.test.ts        # 权限矩阵、揭示与 afterSeq；projection/host-regressions 补隐私与真实宿主因果
   ├─ trusted-effects.test.ts       # 真实上下文、效果身份/重叠/暂停/终态、原子更新、通知时序/循环、模拟来源及候选投影
   ├─ night-resolution.test.ts      # 同槽独立结算、压夜醒保结算、真实操作、角色/生死/incarnation 失效
   ├─ malady-enforcement.test.ts    # 宿主真实操作与角色清理责任
   ├─ testing-stubs.test.ts         # 说书人与网关测试替身的脚本消费行为
   ├─ setup.test.ts                 # 开局校验：基础表 / 设置调整 / 额外角色 / 座位与角色来源 / 配比不符
   ├─ game-options.test.ts          # 初始阵营默认值 / 显式覆盖不校验一致性 / 请求可直接过开局校验
   ├─ phase-machine.test.ts         # 昼夜时钟 / 不变量 / 非法位置与同向迁移 / 待处决项与未收尾挡住入夜 / 终局拒绝 / dayState 清空
   ├─ command.test.ts               # 命令联合 / 未知类型 / 终局拒绝 / 说书人与玩家权限 / 白天专属与收尾后拒绝 / 座位引用 / storytellerKill 死者目标 / forceEnd 载荷
   ├─ game-loop.test.ts             # 首夜与恶魔标签 / dawn 公告与 onDawn / 黎明终局仍公告 / 收尾白天→dusk→开夜跑夜 / 处决终局跳过收尾后半 / 无待处决与 dusk 终局 / 未收尾不得开夜 / 重复收尾拒绝 / 公开声明即公告 / 说书人下刀穿透 / endNominations 只发信号 / 提名接线 / forceEnd 绕过插件链 / 阶段与终局守卫 / 错误类型契约
   ├─ game-engine.test.ts           # 开局校验与首夜 / 座位排序与阵营默认值 / 发牌顺序与 onDealt 身份 / 发牌失败作废引擎 / 插件状态按座位供给（经首夜钩子） / 重复 start 与未 start / 八条命令接线 / 日志区间与检查点 / forceEnd 封网关 / 命令层先于循环校验
   └─ win-condition.test.ts
```

关键约束：`core` 使用已锁定版本的 Zod 运行依赖来定义唯一的严格 journal schema，并提供说书人问题的 schema 契约；不依赖其他 workspace 包或 I/O 设施。

醉酒/中毒共享效果运行时，但 kind 显式记录为 drunk 或 poisoned，不由来源阵营推断。每个效果具有稳定 ID、来源能力 incarnation、独立暂停原因与 ended 终态；domain/status.ts 只推导实际状态。不保留病层或按施加者阵营推断种类的替代入口（Architecture.md §7）。

## 4. `packages/characters` 与 `packages/game-scripts`

```text
packages/characters/
├─ src/
│  ├─ index.ts
│  ├─ registry.ts                  # 官方角色静态注册表（当前 23 名：洗衣妇 / 图书管理员 / 调查员 / 厨师 / 共情者 / 占卜师 / 送葬者 / 僧侣 / 守鸦人 / 贞洁者 / 猎手 / 士兵 / 镇长 / 酒鬼 / 管家 / 陌客 / 圣徒 / 男爵 / 投毒者 / 间谍 / 红唇女郎 / 小恶魔 / 普卡）
│  ├─ define-character.ts          # 角色声明入口：行动值由插件声明、定义时过契约校验、登记 id↔中文名目录
│  ├─ validation/                 # 角色侧信息答案校验（core 不定义这种信息策略）
│  │  ├─ fake-info.ts             # 假信息载荷校验
│  │  └─ pair-information.ts      # 两人/角色组合答案 schema，按表单限定候选
│  ├─ ability/                    # 角色共用的能力流程与信息策略
│  │  ├─ ability.ts              # impaired、公开 playerRef、learnInformation 的清醒/失效信息问题与策略
│  │  ├─ first-night-info.ts      # 首夜"两名玩家与一个角色"共用流程（洗衣妇 / 图书管理员 / 调查员）
│  │  ├─ register-as-role.ts      # 间谍 / 陌客按角色或阵营分别登记的共用流程
│  │  └─ living-players.ts        # 根据真实生死快照计算存活人数
│  ├─ setup-modifiers.ts           # 已写明的 14 个角色设置声明，独立于尚未实现的完整角色技能
│  ├─ townsfolk/                   # 已落地：washerwoman.ts / librarian.ts / investigator.ts / chef.ts（首夜数相邻邪恶对）/ empath.ts / fortune-teller.ts / undertaker.ts（记录处决并报登记角色）/ monk.ts（每夜护一人，只挡恶魔能力）/ ravenkeeper.ts（夜里死亡时得知一人角色）/ virgin.ts（首次被提名且提名者是镇民时立刻处决提名者）/ slayer.ts（一次性公开猜角色，猜中恶魔即杀）/ soldier.ts（恶魔能力免疫）/ mayor.ts（三人存活且当天未处决的黄昏胜利、夜间代死）
│  ├─ outsiders/                   # 已落地：drunk.ts（发牌时挑伪装镇民并送达身份；首夜施加永久醉酒；onNightSchedule 每夜按伪装角色的行动值补插行动）/ butler.ts（每夜选主人，计票结算时主人没投则自己的票记 0）/ recluse.ts（查阵营/查角色分别裁定，死后仍应答）/ saint.ts（死于处决时阵营落败）
│  ├─ minions/                     # 已落地：poisoner.ts（创建真实毒效果，onDusk / onAbilityLost 按 ID 结束）/ baron.ts（只声明 +2 外来者配比）/ spy.ts（每夜查看魔典；被当作具体镇民/外来者）/ scarlet-woman.ts（恶魔死亡且存活人数足够时接任）
│  ├─ demons/
│  │  ├─ first-night.ts             # 恶魔首夜互认与伪装知识，共用真实 inform / informPlayer 出口
│  │  ├─ imp.ts                     # 其他夜晚选人击杀；自杀接任
│  │  └─ pukka.ts                   # 首夜14补插互认，112选择施毒；其余夜158选择后结算旧毒
│  ├─ travelers/
│  └─ fabled/
├─ scripts/
│  └─ play.ts                      # 本地 CLI/REPL：交互式选人数与逐座角色（经 validateSetup 校验），说书人以命令作答、check 校验信息
└─ test/
   ├─ character-contract.test.ts   # id 唯一、钩子合法、行动值合法
   ├─ first-night-info.test.ts     # 共用流程的单元测试（候选 / 整体组合裁定 / 登记角色 / 缺席载荷）
   ├─ first-night-roles.test.ts    # 三个角色接真实夜晚管线与决策网关的集成测试
   ├─ empath.test.ts               # 共情者：存活邻居计算（跳过死者、绕过座位环）与信息形状
   ├─ fortune-teller.test.ts       # 占卜师：选人、是否含恶魔与干扰项
   ├─ pukka.test.ts                # 真实效果/死亡/夜晚集成：暂停恢复、延迟结算、压夜醒、清旧毒、重复目标与自毒
   ├─ night-roles.test.ts          # 投毒者的下毒 / 结束效果 / 失效清理与按座位状态；小恶魔的击杀动作与自杀接任
   ├─ chef.test.ts                 # 厨师：相邻邪恶对计数（含座位环回绕）、登记阵营与首夜载荷
   ├─ undertaker.test.ts           # 送葬者：只记录处决死亡、次日夜间报登记角色、无记录时告知缺席
   ├─ ravenkeeper.test.ts          # 守鸦人：只在夜死时唤醒、候选含全场、读登记角色、白天不触发
   ├─ monk.test.ts                 # 僧侣：候选排除自己、只挡目标身上的恶魔能力、黎明/能力失效清理
   ├─ baron.test.ts                # 男爵：爪牙、无行动槽位、准备期 +2 外来者与官方注册
   ├─ butler.test.ts               # 管家：每夜选主人、候选排除自己、投票结算按主人缺席记 0
   ├─ soldier.test.ts              # 士兵：只挡自己身上的恶魔能力；接真实死亡管道验证夜杀免疫、处决照常
   ├─ saint.test.ts                # 圣徒：只认处决标签；接真实引擎验证处决落败与夜杀不误判
   ├─ drunk.test.ts                # 发牌身份送达 / 永久醉酒（死亡保留、换角结束；重获酒鬼后恢复）/ ability.instanceId 拒绝旧计划，排期不写记账 / 每夜补插伪装行动 + 接真实管线的两夜与复活后假信息
   ├─ drunk-death.test.ts          # 酒鬼把 onDeath / onOtherDeath 转给伪装角色：死亡唤醒可见、信息仍是假话
   ├─ minimal-game.test.ts         # 5 人局整轮：中毒假信息 → 入夜解毒 → 夜杀 → 处决恶魔获胜；恶魔中毒击杀失效；自杀接任后善良不因恶魔全灭获胜
   ├─ setup-modifiers.test.ts      # 用真实角色设置声明接入 core，逐角色验证配置语义
   └─ character-doc.test.ts        # 行动顺序表：文档表自身合法性 + 与已实现插件声明镜像比对
```

```text
packages/game-scripts/
├─ src/
│  ├─ index.ts
│  ├─ script.ts                    # ScriptDefinition 类型
│  ├─ registry.ts
│  ├─ trouble-brewing.ts
│  ├─ bad-moon-rising.ts
│  └─ sects-and-violets.ts
└─ test/
   └─ script-validation.test.ts
```

这样引擎保持通用：新增角色只需新增插件，不需要改执行器。

`game-scripts` 只存**官方剧本**的静态定义。用户自定义剧本是运行时数据，不进这个包：结构由 `protocol` 定义（`dto/script.ts`，即角色 ID 列表 + 设置调整），经 `apps/server` 的 `scripts` 路由创建与校验（角色 ID 必须存在于 `characters` 注册表），由 `persistence` 落库。

## 5. `packages/protocol`：共享通信契约

```text
packages/protocol/
├─ src/
│  ├─ index.ts
│  ├─ version.ts
│  ├─ envelope.ts                  # request / response / event / ack 信封
│  ├─ client-messages.ts
│  ├─ server-messages.ts
│  ├─ dto/
│  │  ├─ account.ts
│  │  ├─ room.ts
│  │  ├─ game.ts
│  │  ├─ script.ts                 # 用户自定义剧本定义（角色 ID 列表 + 设置调整）
│  │  ├─ view.ts                   # PublicView / PlayerView / StorytellerView
│  │  └─ history.ts
│  ├─ rest/
│  │  ├─ auth.ts
│  │  ├─ rooms.ts
│  │  ├─ friends.ts
│  │  ├─ admin.ts                  # 管理员账号/房间管理契约
│  │  ├─ scripts.ts                # 自定义剧本 CRUD 契约
│  │  └─ history.ts
│  ├─ schemas/                     # Zod schema，按消息族拆分
│  └─ errors.ts                    # 稳定的错误码
└─ test/
   └─ schema.test.ts
```

`protocol` 运行时依赖 `core`，直接复用 core 的 canonical journal schema 和派生类型，不复制事件载荷契约。服务端仍负责将领域状态按查看者权限投影、映射为网络 DTO；共享 schema 不授予客户端访问权威状态的能力。

**账号与大厅首轮（已实现）**：`@ticktale/protocol` 依赖 Zod 与 `@ticktale/core`，schema 与推导出的请求/DTO 类型统一从主出口提供。所有网络对象使用严格字段白名单：请求不接受客户端提供的 actor/account 身份；响应拒绝密码摘要、原始令牌、内部状态、房间黑名单与角色真相。账号输入只做类型、长度与字段检查，规范化/密码强度仍由 accounts 负责；登录 JSON 只返回 profile 与 expiresAt，令牌由 HTTP 宿主写 Cookie。图形验证码契约在 `rest/auth.ts`：登录与注册都带 `captchaId` / `captcha`，挑战响应为 `{ id, image, expiresAt }`，明文只留在服务端。

大厅契约覆盖创建、列表、读取、加入/离开、入座/离座、分配/移出座位、房主/说书人转让、踢出/拉黑/解封、旁观可见性与关闭。创建请求必须携带 4–16 位可见 ASCII `roomKey`；加入请求携带六位 `roomId`，`roomKey` 可选——非成员缺钥由房间域拒绝，已是成员的重连只凭房号恢复。密钥只存在于请求体，响应、事件和房间快照都不含摘要。房号在协议层统一为 `^\d{6}$`，服务端生成值限定 100000–999999。座位容量 1–20、总成员上限 2–64；房间状态为 `lobby | playing | finished | closed`；已解散房间不保留记录，`closed` 只作为关闭/离开/强制解散响应的投影状态（允许已清空成员）。公开快照校验成员与座位唯一、座位范围、容量、时间顺序，以及仓库中房间的房主/说书人必须在场且说书人未入座。成员可携带可选的 Data URL 头像 `avatar`，沿用账号头像格式与 2.8M 字符上限。`packages/room` 领域已覆盖 `lobby | playing | finished | closed`，配置、开局与对局会话已落地（见 §6）。

消息信封版本为 PROTOCOL_VERSION = 7，使用统一账号、房间、准备和游戏契约。session.get/session.updated 发布已授权状态及 journalHead/journalEpoch；session.journal 请求 {roomId,afterOffset,epoch}，返回共享 JournalEntry 页面，固定最多 500 条、262144 字节。epoch 不同时返回当前权限第一页；客户端清空旧流，不跨权限代次合并。decision.answer/decision.abandon 按 decisionId 旁路处理。协议细节见 [通信指南](../../reference/platform/CommunicationAndStorytellerDevelopment.md)，完整日志规则见 [Logging.md](../../reference/platform/Logging.md)。

## 6. `packages/room`：房间管理器

```text
packages/room/
├─ src/
│  ├─ index.ts
│  ├─ room.ts                      # Room 聚合根、状态与准备快照
│  ├─ room-state.ts                # 房间状态机（已落地）：start / finish / close / rollback / reclaim 迁移与 lobby / game / read / close 操作门禁
│  ├─ room-manager.ts              # 大厅事务、配置、开局与对局命令转发
│  ├─ administration.ts            # 后台房间视图与强制解散（删除记录，不含密钥摘要）
│  ├─ lobby.ts                     # 座位、职务、凭证与 id 校验
│  ├─ preparation.ts               # 剧本、预设、准备进度、随机分发、开局检查
│  ├─ game-session.ts              # 持有单个 GameEngine、DecisionGateway 与身份快照
│  ├─ game-command.ts              # 房间命令 → core Command（操作者由房间层绑定）
│  ├─ game-errors.ts               # core 命令/决策错误 → protocol 房间错误码
│  ├─ command-queue.ts             # 全系统唯一的串行命令队列（单写者），await engine.dispatch() 完成后再取下一条
│  ├─ ports.ts                     # RoomRepository、RoomKeyHasher、JoinThrottle
│  ├─ memory/
│  │  ├─ in-memory-room-repository.ts
│  │  └─ in-memory-join-throttle.ts
│  └─ errors.ts
└─ test/
   ├─ room-manager.test.ts
   ├─ room-state.test.ts            # 迁移矩阵、操作门禁、草稿改写
   ├─ game-session.test.ts          # 未开局拒绝命令、发牌身份快照与 onSetup 覆盖、认知身份投影、close 封网关
   ├─ game-start.test.ts
   ├─ command-queue.test.ts
   ├─ repository.test.ts
   ├─ join-throttle.test.ts
   └─ test-kit.ts
```

房主负责房间管理，真人说书人负责裁决，玩家由成员的座位表示。所有建房入口先进入 storyteller.pending，再由房主选择真人或 AI 主持；AI 主持时房主可自行入座，也可留在场外管理房间。AI 由服务端代表房间主持，不创建账号或占用座位。

开局前的大厅阶段：玩家可自主离座、在空座位坐下；说书人可给未坐下的成员分配座位、强制玩家离座；房主可将玩家踢出房间并拉黑（拉黑在该房间内生效，阻止其再次加入）。旁观者可见性由说书人在开局前设置：仅公开信息（公聊；白天公开声明、说书人宣布的夜晚死亡、白天的死亡；提名与投票同为白天公共信息）或全部真相（即说书人视图）。该设置随开局进入 `game-options`，由 `core/view` 投影层执行。

对局开始瞬间，大厅座位表快照进 `GameState`，此后座位、剧本与角色预设一起冻结（见 §15 约束 9）。`RoomManager` 负责大厅与房间事务、准备配置与开局编排；`GameSession` 持有进行中的 `GameEngine`、`DecisionGateway` 与 `seat → PlayerKnownIdentity` 快照，并在投影时统一注入。房间模块不包含游戏规则。

### 准备、开局与对局（已实现）

`@ticktale/room` 只复用 core 的身份类型；运行时不依赖 protocol，测试通过 protocol schema 核对公开投影。房间状态已覆盖 `lobby | playing | finished | closed`，其中 `closed` 只作为解散响应的投影、不落仓库；`GameSession`、剧本/座位/角色预设、随机分发与开局校验已落地，宿主 HTTP/WS 接线已落地；待决策持久化与断线宽限仍属于后续阶段（终局房间的按时间回收已在房间层落地）。

- **状态机**：`room-state.ts` 固化 `lobby → playing → finished → closed`，外加首夜失败时的 `playing → lobby` 回滚与会话丢失时的 `playing → closed` 回收；`start` / `finish` / `close` / `rollback` / `reclaim` 的每次迁移写入都经 `transitionRoom`，并在存储边界校验 `status`。读、大厅写与对局命令先过 `assertRoomAction`；关闭入口由 `closableTransition` 同源给出 `close` / `reclaim`，非进行中房间复用 `assertRoomAction('close')`。非法迁移沿用房号域已有错误码（`room-started` / `game-ended` / `game-not-started`，脏状态为 `invalid-configuration`；`room-closed` 只保留给纯状态机对已关闭草稿的防御性拒绝，管理器入口已不可达）。**`closed` 是解散响应的投影状态，不进入仓库**：`close`、最后一人 `leave` 与后台 `forceClose` 先在草稿上迁移到 `closed`、清空成员，再以同版本 CAS 删除记录；`finished` 房间到期回收直接以同版本 CAS 删除记录并丢弃会话；解散后任何读取、加入与对局命令都返回 `room-not-found`。`playing` 不能直接关闭，唯一例外是对局无法继续的房间（本地会话缺失，或会话网关已封——首夜回滚或终局落库失败），由房主 `reclaim` 关闭，避免房间卡死无法回收。`finish` 只能从 `playing` 发起，重复 `finish` 由状态机以 `game-ended` 拒绝。
- **准备视图**：getSetup 返回公共剧本、人数与入座就绪状态，不含逐座角色。getConfiguration 仅真人说书人可读。真人角色草稿保存在前端，正式开局前服务器不保存分步预设；AI 房就绪状态只检查公开剧本、人数与入座。RoomView 的 storyteller 为必填的 pending / human + accountId / ai 联合，账号头像可选，私有模型配置归属不进入网络投影。
- **剧本与预设**：真人在 features/game/preparation 本地草稿编辑剧本、角色和 choices，复用 core 的纯规则校验；开局一次提交完整 configuration。服务器只在最终开局时验证并提交角色预设，分步预设、清空、准备期选择和随机分配管理器方法均已删除。AI 房公开剧本由当前房主管理。
- **座位增减**：addSeat / removeSeat / setSeatCount 由真人说书人或 AI 房主管理。移除中间座位会把其后成员前移一位，被移除座位的成员退回旁观；setSeatCount 缩小时不得裁掉已入座成员。稳定 seatIds 同步到真人本地草稿，由草稿重新计算预设和 choices，服务器不维护第二份编辑状态。
- **随机分发**：AI 房 startGame 内调用纯函数 randomRolePresets，按 core 配比和角色声明生成并验证完整角色及 choices；真人的随机预设在本地草稿完成。两者最终复用 startSeats 校验，旅行者与传奇不进开局座位，不产出不可开局的预设。
- **开局**：`startGame` 要求真人提交完整 configuration，AI 省略 configuration 并由服务器随机生成；在房间队列内完成最终检查（未选剧本/人数越界/空座位/缺预设/配比不合法分别返回可区分错误码），先生成并校验对局 id，创建 `GameSession`，再把房间 CAS 提交为 `playing` 后发牌。发牌阶段由 core 按座位跑 `onSetup` 并经 `onDealt` 把认知身份交给 `GameSession` 的快照——酒鬼从发牌起就是伪装身份，房间层不再自行预写真实角色。首夜可能挂起等待决策；期间 `answerDecision` / `abandonDecision` 旁路注入，不占用房间队列。启动失败时关闭会话并把房间回滚到 `lobby`，可修正后重开；成功则座位、剧本与预设冻结。返回值只含房间投影与 `gameId`，可写会话句柄留在房间层。
- **对局命令与投影**：`dispatch` 只接受不含操作者的 `RoomGameCommand`，由房间层按已认证账号与职务绑定 `storyteller` / `player(seat)` 后转成 core 命令；未入座成员不能发玩家命令。`getGameView` 按说书人/入座玩家/旁观者构造查看者；`pendingDecisions` 让说书人看全部、玩家只看 `ownerSeat` 匹配的决策；应答归属上玩家只能操作自己的决策，说书人是例外——玩家掉线且暂时无法重连时代为回答或放弃，事后告知由通信层负责（2026-11-01 拍板），其他成员越界返回 `decision-not-owner`。决策挂起期间 `dispatch` 在入队前预检待决策，其他写命令以 `decision-pending` 拒绝（首夜挂起同样适用），应答与放弃仍走旁路。引擎终局或 `forceEnd` 后房间提交为 `finished`。core 抛出的 `CommandError` / `NominationError` / `PublicClaimError` / `PhaseTransitionError` 由 `game-errors.ts` 统一映射为 protocol 已预留的错误码（如 `wrong-phase`、`day-ended`、`invalid-nomination`、`already-nominated`、`nominator-dead`、`command-not-allowed`）；无法归类的命令失败落 `invalid-game-command`，未知异常原样上抛给宿主当内部错误。决策答案未过 `parse` 门槛返回 `invalid-decision-answer` 且决策保持挂起，网关已封后作答返回 `decision-closed`；`abandonDecision` 对已了结或不存在的决策幂等成功。
- **生命周期边界**：`playing / finished` 房间拒绝一切大厅写操作（`room-started` / `game-ended`），读取、成员重连与投影仍可用；进行中的对局默认不能关闭（`room-started`），唯一例外是对局无法继续的 `playing` 房间（本地会话缺失，或会话网关已封），由房主 `reclaim` 关闭；`finished` 房间只允许房主 `close` —— 清空成员、从仓库删除记录并丢弃进程内会话，最后一名成员离开同样删除记录。终局回收不依赖客户端动作：`finished` 房间从终局起保留 `finishedRoomTtlMs`（默认 30 分钟），到期由宿主按低于对局 tick 的频率调用 `reclaimFinishedRooms` 清扫（当前 15 分钟一次），删除记录并丢弃会话；每个 manager 首次调用先与仓库对齐一次（持久化仓储可能带着进程重启前终局的房间），此后没有到期房间时只做一次时刻比较，不读取仓库。解散后读取、加入与对局入口统一返回 `room-not-found`，房号释放并可被后续建房重新分配；不存在落库的已关闭房间。同一房间不能重复开局。会话当前只存在进程内 `Map<RoomId, GameSession>`，房间/会话持久化、决策持久化与跨节点路由由宿主补齐。

大厅事务仍按以下边界执行：

- **成员与职务**：创建者初始兼任房主和说书人，所有成员加入时未入座。房主负责关闭、踢出、房间内拉黑/解封和房主转让；说书人负责分配/移出座位、说书人转让与旁观可见性。两种职务独立，房主转出说书人身份后可以入座。
- **座位与离开**：成员可以自行入座、移座或离座，但不能抢占已占座位；说书人不能入座，受让说书人职务前必须离座。房间还有其他成员时，房主/说书人离开前必须先转让职务；最后一人离开会解散房间并删除记录。踢出/拉黑也不能绕过职务转让，可拉黑当前不在房内的账号。
- **容量与查询**：默认 15 个座位、32 名成员，范围分别为 1–20 与 2–64，成员总数含说书人和旁观者。列表只提供 `lobby` 且未封禁查看者的公开摘要，默认每页 20、最多 100；完整房间快照要求成员身份，且不包含黑名单、密钥摘要或角色真相。
- **加入凭证**：创建时必须提供 4–16 位可见 ASCII 密钥（`\x21–\x7e`，不修剪），服务端只保存宿主注入的 Argon2id 摘要；创建者随建房入房，不需要再次输入。非成员加入必须同时提供六位房号与密钥；已是成员的重连式加入只需房号，保持幂等、不校验密钥、不占冷却额度，成员身份以房间队列内的读取为准，期间被 `leave` 撤销则退回密钥路径。房号由宿主生成 100000–999999，插入冲突最多重试 8 次。`join` 先做与密钥无关的存在性检查：非法房号返回 `invalid-room`，房号不存在或已解散返回 `room-not-found`；房号存在与否属于大厅公开信息，不做混淆或耗时对齐。随后才进入密钥路径：缺少或错误密钥统一返回 `wrong-room-key` 并计一次失败；自己是否被拉黑、房间是否满员只在密钥匹配后披露（`banned` / `room-full`），避免靠暴力枚举免费获得黑名单关系。同一账号 + 同一房间连续 5 次密钥失败即锁定 60 秒；并发请求先预留额度（预留带 30 秒租约，超时未结算视为调用方中断并回收），额度占满时直接 `join-cooldown` 且不执行散列，建议等待不短于 1 秒。连续失败在 60 秒无新尝试后重置，内存表按 60 秒间隔惰性清扫过期条目。`RoomError.retryAfterMs` 交给宿主写 `Retry-After`；验证成功或散列故障中止都会释放额度。当前只提供内存冷却表，pglite / Redis 适配随房间持久化一起接入。
- **写入边界**：同一房间命令串行，不同房间独立，失败不阻塞后续命令；在独立草稿上完成校验后，以预期版本 CAS 提交；解散路径使用同版本 CAS 删除（`RoomRepository.delete`），版本不符或记录已消失都返回 `false`，不会覆盖新状态。重复加入、原座位入座等无变化操作不推进版本；跨 manager 冲突明确返回 `version-conflict`，宿主仅在成功提交后广播结果。

首轮 `createInMemoryRoomRepository` 与 `createInMemoryJoinThrottle` 只服务单进程大厅，读写都复制快照，写入与删除都按预期版本 CAS，不提供重启恢复；`GameSession` 同样只保存在进程内。它们不替代数据库房间持久化、共享失败计数或多节点租约；宿主必须注入 Argon2id 密钥摘要实现（可直接复用 accounts 的 `createPasswordHasher`）。宿主必须先认证再提供 `RoomActor`，不能从客户端 payload 信任操作者身份；HTTP/WS 接线、房间/会话与待决策持久化、断线宽限与自动回收尚未实现。

## 7. `packages/accounts`：账号管理器

```text
packages/accounts/
├─ src/
│  ├─ index.ts
│  ├─ account.ts
│  ├─ profile.ts
│  ├─ account-service.ts
│  ├─ auth/
│  │  ├─ password.ts                # Argon2id
│  │  ├─ oauth.ts                   # 规划：第三方身份接入
│  │  └─ token.ts                   # 已实现：不透明会话令牌及 SHA-256 摘要
│  ├─ invitations/
│  │  ├─ invitation-code-service.ts # 处理邀请码
│  │  ├─ invitation-code.ts         # 定义和规范化邀请码
│  │  ├─ ports.ts
│  ├─ session/
│  │  ├─ session.ts                 # SessionRecord / SessionGrant
│  │  └─ session-service.ts
│  ├─ policies/
│  │  ├─ registration.ts
│  │  ├─ email.ts                   # 邮箱格式、转小写与主流域名白名单
│  │  ├─ display-name.ts
│  │  ├─ avatar.ts                  # 头像 Data URL 类型、2MB 上限与文件头校验
│  │  └─ account-status.ts          # 规划：更细的状态策略；当前 active / disabled
│  ├─ stats/
│  │  └─ game-stats.ts              # 终局战绩端口、引用保留、累计计数与对局视图
│  ├─ ports.ts                      # AccountRepository、SessionStore 等
│  ├─ time.ts                       # 注入时钟的毫秒值校验
│  └─ errors.ts
└─ test/
   ├─ auth.test.ts
   ├─ session.test.ts
   ├─ policies.test.ts
   ├─ avatar.test.ts
   └─ crypto.test.ts
```

账号模块不依赖房间和对局，认证是前置能力，不是游戏逻辑。

### 首轮运行时（已实现）

`@ticktale/accounts` 仅从 `src/index.ts` 暴露公共接口，复用 `@ticktale/core` 的 `AccountId` **类型**，不引入游戏运行时；AI 模型配置的数量/长度上限复用 `@ticktale/core` 导出的常量，避免两侧各写一份。`Account` 是服务端记录，`AccountProfile` 只投影 id、用户名、邮箱、昵称、头像、隐私开关与角色（`role`）；密码摘要、账号状态和会话存储记录不能当作协议响应直接发出，管理投影 `AdminAccountProfile` 额外包含 `status`，仍不含密码摘要。

- **注册与登录**：`createAccountService` 提供 `register` / `login` / `getProfile` / `updateDisplayName` / `updateAvatar`。注册后返回资料，不自动登录；登录才创建新会话。用户名修剪、转小写，限 3–32 位 ASCII 字母/数字/下划线且首位为字母；先校验字符集再转小写，拒绝 Unicode 近形字。邮箱修剪、转小写，限 254 字符且本地部分不超过 64 字符；先按原文匹配 ASCII 地址格式再转小写，域名白名单只放行国内外主流服务商（gmail、outlook/hotmail/live、icloud/me、yahoo、proton.me、qq/foxmail、163/126/yeah.net、sina、sohu、139、189.cn、aliyun）。邮箱唯一但暂不参与登录。昵称支持中文，NFC 规范化后限 1–24 个码点，拒绝控制字符。头像只接受 JPG / PNG / GIF / WebP 的标准 base64 Data URL，解码后不超过 2MB，声明类型必须与文件头一致，存储规范化后的字符串。密码原文保留（包括空格），注册限 8–128 个码点；已有账号登录不重新套用注册的最小长度。
- **密码**：`createPasswordHasher` 使用 Argon2id（v19、19 MiB、2 次迭代、并行度 1），随机盐交给库生成。查无用户名仍做一次密码散列；未知用户名、错误密码、账号停用统一为 `invalid-credentials`。损坏摘要、数据库不可用等基础设施错误原样上抛，不当作用户输错密码。
- **会话**：`createSessionService` 提供 `create` / `resolve` / `revoke`。令牌用 32 字节密码学随机数生成，存储只持有 SHA-256 摘要；默认七天绝对过期，宿主可配置，读取不续期。到达过期时间即失效；读取存储结束后再检查时钟，I/O 跨过到期边界也不放行。退出只撤销当前令牌且幂等。每次解析都重读账号，账号停用/删除则当前会话失效并清理。
- **管理**：`createAccountAdministrationService` 提供 `disable(accountId)` / `disableByUsername` / `enable` / `setRoleByUsername` / `list` / `updateEmail` / `resetPassword`，先把账号置为 disabled 时还会删除其收发双向的待处理好友申请；重复调用幂等，账号不存在抛 `account-not-found`。角色为 `user | admin`，注册默认 `user`，只能由运维命令 `pnpm account:role` 修改；`SessionService.resolve` 每次重读账号，角色变更在下一次请求生效。账号列表按 `createdAt DESC, id ASC` 分页，支持用户名/邮箱前缀与昵称包含筛选。`disable` 由 `pnpm account:disable` 与管理员 HTTP 接口共同调用；好友关系保留，仍按 `FriendList` 的既有口径计入 `total`。计数端点 `countIncomingRequests` 与申请列表共用同一可见性判断，停用账号不再产生红点。管理员可创建用于注册的邀请码。
- **战绩**：`createGameStatsService` 提供 `recordGame` / `getStats` / `getHistory` / `getDetail` / `setFavorite`。`GameStatsRepository` 按 `(accountId, gameId)` 幂等写入每名入座玩家的真实角色、终局阵营与胜负，并在共享记录下保存按座位排列的参与者快照（昵称、角色、阵营、胜负、存活）；每个账号只保留最近 20 条引用，收藏可额外留在窗口外；收藏最多 20 条（满额由服务层映射为 `favorite-limit-reached`），引用归零的共享对局记录连同参与者快照由仓库删除。`detail` 先校验账号仍持有该局引用，再读取快照，避免借公开主页枚举任意对局。累计统计与对局引用分离：`account_stats` / `account_role_stats` 保存不会因窗口裁剪而回退的场次与胜场，服务层负责空维度补 0 与 `byRole` 排序，对外只返回 `games` / `wins` 计数。`AccountService.getPublicProfile` 按账号 id 返回主页视图，统计与对局列表接口共用可见性判断。
- **原子写入契约**：`AccountRepository.insert` 必须原子保证规范化用户名与邮箱唯一，冲突返回 `'username-taken'` / `'email-taken'`（两者同时冲突优先报用户名）、撞 id 或存储失败抛错；不能用先查再写代替唯一约束。`updateDisplayName` / `updateAvatar` / `updateRecordsVisibility` 只更新 active 账号的对应字段，`disable` 只改状态且幂等；都不能整条覆盖，以免抹掉并发的资料或状态变更。`FriendRepository.deleteRequestsFor` 必须在同一次写入中删除该账号收发的全部待处理申请。`SessionStore.insert` 原子判重摘要，重复不得覆盖旧会话。读写值均是快照，具体数据库/Redis 实现在 `persistence`。

宿主组装示例（`repository` / `store` 由 persistence 适配器提供）：

```ts
import { randomUUID } from 'node:crypto';
import type { AccountId } from '@ticktale/core';
import {
  createAccountService, createPasswordHasher, createSessionService, createSessionTokens,
} from '@ticktale/accounts';
import type { AccountRepository, SessionStore } from '@ticktale/accounts';

function createAccounts(repository: AccountRepository, store: SessionStore) {
  const sessions = createSessionService({
    accounts: repository, store, tokens: createSessionTokens(), now: Date.now,
  });
  const accounts = createAccountService({
    repository, sessions, passwords: createPasswordHasher(), now: Date.now,
    accountId: () => randomUUID() as AccountId,
  });
  return { accounts, sessions };
}
```

`sessions.create(accountId)` 与按 id 修改资料的接口只供**可信服务端**调用，不可直接映射成允许客户端指定任意账号的路由。HTTP 组合根接线时负责请求体上限、登录/注册限流、HTTPS、安全 Cookie（HttpOnly / Secure / SameSite）、CSRF 与访问授权。后台清理过期会话由存储适配器执行；当前解析路径也会惰性删除失效记录。

HTTP 宿主已落在 `apps/server`（见 §11）：通过 `TICKTALE_STORAGE=memory|pglite|database` 选择内存、进程内 PGlite 或外部数据库适配器，提供注册、登录、登出、当前账号、修改昵称、上传头像与健康检查。前端接入、OAuth、密码重置和会话续期仍属后续；本轮不先造 Access/Refresh Token 双令牌流程。实现与测试记录见 [`2026-10-26.md`](../../records/development/2026-10-26.md) 与 [`2026-10-30.md`](../../records/development/2026-10-30.md)。

## 8. `packages/history`：对局历史管理器

```text
packages/history/
├─ src/
│  ├─ index.ts
│  ├─ history-manager.ts           # 记录、列表、加载、封存
│  ├─ game-record.ts               # 参与者、设置、结果、时间戳
│  ├─ recorder.ts                  # 订阅领域事件并落盘
│  ├─ timeline/
│  │  ├─ event-store.ts            # 追加式有序事件流
│  │  ├─ snapshot.ts               # 周期性状态快照
│  │  └─ timeline-query.ts
│  ├─ replay/
│  │  ├─ replay-session.ts
│  │  ├─ event-replay.ts           # 顺序重放事件流并折叠出各时刻真相状态，不重跑 GameEngine
│  │  └─ fog-of-war.ts             # 用 core 的 projector 按玩家 / 说书人视角重建投影
│  ├─ stats/
│  │  └─ aggregator.ts
│  ├─ retention.ts
│  ├─ ports.ts                     # HistoryRepository、BlobStore、Clock
│  └─ errors.ts
└─ test/
   ├─ recorder.test.ts
   ├─ replay-determinism.test.ts
   └─ fog-of-war.test.ts
```

保存**真相时间线**和**知识快照**。复盘采用**事件流回放**：顺序重放已存储的领域事件重建真相状态，再经 `core` 的 `projector` 投影出各视角画面，而不是重新模拟对局。说书人决策与 RNG 结果在对局进行时已固化为事件，因此回放天然确定，既不需要重新询问说书人 AI，也不需要重跑 `GameEngine`。

## 9. `packages/communication`：通信层

```text
packages/communication/
├─ src/
│  ├─ index.ts
│  ├─ gateway/
│  │  ├─ connection.ts
│  │  ├─ connection-hub.ts         # 本地与 Redis 支持的在线连接表
│  │  ├─ ws-adapter.ts             # `ws` 升级与连接生命周期
│  │  └─ heartbeat.ts
│  ├─ router/
│  │  ├─ message-router.ts         # 校验信封并按类型分发
│  │  ├─ command-dispatcher.ts     # 转发到注入的应用服务端口
│  │  └─ subscription-router.ts    # 房间 / 对局主题订阅
│  ├─ channels/
│  │  ├─ room-channel.ts
│  │  ├─ game-channel.ts
│  │  └─ storyteller-channel.ts
│  ├─ presence/
│  │  └─ presence-service.ts
│  ├─ reliability/
│  │  ├─ ack.ts
│  │  ├─ resume.ts                 # 从最后序号恢复
│  │  ├─ idempotency.ts
│  │  └─ rate-limit.ts
│  ├─ ports.ts                     # Auth、Room、Game、History 接口
│  └─ errors.ts
└─ test/
   ├─ message-router.test.ts
   ├─ resume.test.ts
   └─ channel-isolation.test.ts
```

通信层负责传输与扇出，不承担规则。WS 升级、消息路由、命令分发全部在本包内完成；`apps/server` 不再设 WS handler，只在组合根把应用服务（commands / queries）绑定到 `ports.ts` 的接口上。隐藏信息绝不进入公共频道，服务端按查看者分别发送消息。

## 10. `packages/llm`、`persistence`、`ui`、`config`、`testing`

`apps/server/src/application/storyteller/storyteller-bridge.ts` 将待裁决问题交给实现 `Storyteller.decide()` 的适配器。`packages/room/src/storyteller-control.ts` 管理控制权，原 `DecisionGateway` 校验答案并恢复对局。服务端测试用 `apps/server/test/support/scripted-storyteller.ts` 提供预设答案。

```text
packages/llm/
├─ src/
│  ├─ client/                     # 模型请求与连通性检测
│  └─ storyteller/
│     ├─ provider.ts              # 实现 core 的 Storyteller 接口
│     └─ prompts/                 # 题目投影、提示词、答案格式
└─ test/
```

接口在 `packages/core/src/ports/storyteller.ts`，问题和答案类型在 `packages/core/src/storyteller/`。

```text
packages/persistence/
├─ src/
│  ├─ config.ts
│  ├─ postgres/
│  │  ├─ client.ts
│  │  ├─ schema/                   # accounts、friends、game-results；rooms、games、scripts、events、snapshots 为规划
│  │  ├─ repositories/
│  │  │  ├─ account-repository.ts
│  │  │  ├─ friend-repository.ts
│  │  │  ├─ game-stats-repository.ts
│  │  │  ├─ room-repository.ts     # 规划：房间持久化尚未接入
│  │  │  └─ history-repository.ts  # 规划：对局历史尚未接入
│  │  └─ unit-of-work.ts
│  ├─ redis/
│  │  ├─ client.ts
│  │  ├─ presence-store.ts
│  │  ├─ room-lease.ts             # 每个活跃房间的单写者租约
│  │  ├─ pubsub.ts                 # 跨节点事件扇出
│  │  └─ session-store.ts
│  └─ testing/
│     ├─ pglite.ts
│     └─ memory-redis.ts
└─ migrations/                     # Drizzle 生成的迁移 SQL，迁移文件的唯一位置
```

**账号持久化首轮（已实现）**：`@ticktale/persistence` 实现 accounts 的两个端口。`createPostgresAccountRepository` 使用 Drizzle/node-postgres；用户名或邮箱唯一冲突且 id 未占用时返回 `'username-taken'` / `'email-taken'`，主键冲突与连接错误上抛。昵称与头像更新各在一条 `UPDATE ... WHERE status = 'active' RETURNING ...` 中完成，不覆盖其他字段。SQL 迁移与 Drizzle 元数据位于 `migrations/`，`migratePostgresDatabase` 是显式部署步骤，不在请求期间偷偷迁移；邮箱列由 `0001_account_email` 引入，头像列由 `0002_account_avatar` 引入并由检查约束兜底 Data URL 形状与长度。

**终局战绩（已实现）**：迁移 `0007_curious_pepper_potts` 把战绩拆成共享对局记录与账号引用：`game_records` 按 `game_id` 存胜方与结束时间，`account_game_results` 以 `(account_id, game_id)` 为引用并携带本人角色、阵营、胜负与 `favorited`；迁移 `0008_late_mastermind` 删除按账号重复的 `played_at`。每个账号按结束时间只保留最近 20 条引用，收藏最多 20 条并可以落在最近窗口之外；引用删除后，同一事务按 `NOT EXISTS` 删除不再被任何账号引用的 `game_records`。胜率统计不再从会被裁剪的记录反推，而是由 `account_stats`（总场次/胜场、按阵营）与 `account_role_stats`（按角色）累计；后续 MVP 局数等按账号累计的指标也加在这组表里。`createPostgresGameStatsRepository` 在事务内完成共享记录写入、账号引用与计数、窗口裁剪；重复 `(account_id, game_id)` 不重复计数。`createInMemoryGameStatsRepository` 保持同一共享记录、引用计数与累计语义。接口只返回原始计数与对局条目，胜率仍由前端按 `wins / games` 换算。账号停用不清除战绩，只是无法再通过公开主页读取；`recordsVisibility`（`public` / `friends` / `private`）只影响他人查看统计与对局列表，迁移 `0009_records_visibility` 把旧的 `profile_hidden` 改名并把 `true` 映射为 `private`。

内存适配器 `createInMemoryAccountRepository` / `createInMemorySessionStore` 与数据库适配器遵守同一端口契约：读写复制快照、用户名、邮箱与令牌摘要原子判重、撞 id 抛错。它们只服务单进程开发与测试，重启即丢数据，不提供多节点一致性。

`@ticktale/persistence/pglite` 提供进程内 WASM PostgreSQL 工厂：`createPgliteDatabase({ dataDir })` 不设置目录时用内存实例，设置后写入本地目录并在重启后保留；`migratePgliteDatabase` 复用生产同一份迁移。它不需要外部服务，SQL 方言与生产 PostgreSQL 一致，用于本机测试与单机演示；宿主仍按单进程使用。

`createRedisSessionStore` 使用 Redis >= 6.2 的 `SET ... NX PXAT` 一次完成会话唯一写入与绝对到期设置；GET 不续期，DEL 幂等。按账号批量删除（重置密码后撤销旧会话）没有账号索引，只在本会话键前缀内 `SCAN` 并比对记录中的 `accountId`，仅在低频管理操作时执行。存储内容只有令牌摘要与会话元数据；损坏 JSON、摘要不匹配、非法时间或意外响应会抛错，不能伪装成查无会话。默认键前缀为 `ticktale:session:`，宿主可按环境隔离。

客户端入口为 `PostgresPool` / `createRedisClient`；连接配置、Redis error 监听、connect/close 与连接池关闭由宿主负责。`createPostgresDatabase(pool)` 只包装现有池，不读取环境变量。`db:generate` 生成迁移无需连接数据库；迁移 SQL 和元数据须与包一起交付。

`@ticktale/persistence/testing` 提供独立内存 PGlite 实例，执行与生产相同的迁移和查询；默认测试不要求外部服务。Redis 命令边界测试验证参数、错误传播与存储格式；真实 Redis 集成测试仅在设置 `TICKTALE_TEST_REDIS_URL` 时运行，使用随机测试键前缀，不清空数据库。PostgreSQL 网络/TLS 与 Redis 实例连接仍需部署环境验收。

```text
packages/ui/src/{tokens,primitives,layout,feedback,icons}
packages/config/{tsconfig,eslint,vitest}
packages/testing/src/{harness,fixtures,test-containers}
```

## 11. `apps/server`：组合根

当前工作目录如下。

```text
apps/server/
├─ src/
│  ├─ main.ts、server.ts、logger.ts
│  ├─ config/env.ts
│  ├─ composition/          # 存储连接与账号服务装配
│  ├─ http/
│  │  ├─ handler.ts         # 公共响应头、跨域策略、路由分发和错误映射
│  │  ├─ dependencies.ts、context.ts、body.ts、cookies.ts、errors.ts、rate-limit.ts
│  │  └─ routes/            # system、auth、accounts、ai-settings、friends、rooms、admin、single-player
│  ├─ application/
│  │  ├─ create-application.ts、view-mapper.ts、roles.ts、random.ts
│  │  └─ services/          # 好友邀请、说书人适配、单人模拟
│  ├─ captcha/
│  └─ cli/                  # account:create、account:disable、account:role 及共用操作
└─ test/
```

以下目录树记录长期规划。

```text
apps/server/
├─ src/
│  ├─ main.ts
│  ├─ app.ts
│  ├─ config/
│  │  ├─ env.ts
│  │  └─ constants.ts
│  │
│  ├─ composition/
│  │  ├─ container.ts              # 把所有端口绑定到具体适配器
│  │  ├─ game-factory.ts           # 引擎 + 角色 + 剧本 + RNG
│  │  └─ storyteller-factory.ts    # 人类 / AI / 教程模式选择
│  │
│  ├─ http/
│  │  ├─ server.ts
│  │  ├─ middleware/
│  │  │  ├─ auth.ts
│  │  │  ├─ error-handler.ts
│  │  │  ├─ request-id.ts
│  │  │  └─ rate-limit.ts
│  │  └─ routes/
│  │     ├─ auth.ts
│  │     ├─ accounts.ts
│  │     ├─ rooms.ts
│  │     ├─ scripts.ts              # 用户自定义剧本 CRUD 与校验
│  │     ├─ game.ts
│  │     ├─ history.ts
│  │     └─ health.ts
│  │
│  ├─ ws/
│  │  └─ mount.ts                  # 把 communication 的 ws-adapter 挂到 HTTP server；自身不含任何消息处理逻辑
│  │
│  ├─ application/
│  │  ├─ commands/
│  │  │  ├─ create-room.ts
│  │  │  ├─ join-room.ts
│  │  │  ├─ start-game.ts
│  │  │  ├─ submit-night-action.ts
│  │  │  ├─ nominate.ts
│  │  │  ├─ vote.ts
│  │  │  └─ resolve-storyteller-decision.ts
│  │  ├─ queries/
│  │  │  ├─ get-room.ts
│  │  │  ├─ get-game-view.ts
│  │  │  ├─ list-history.ts
│  │  │  └─ get-replay.ts
│  │  └─ services/
│  │     ├─ game-coordinator.ts    # 把命令路由到房间的持有节点
│  │     ├─ storyteller-bridge.ts  # 人类说书人的 WS 决策桥
│  │     └─ session-registry.ts
│  │
│  ├─ bridge/
│  │  ├─ event-to-message.ts       # 领域事件 → 协议消息
│  │  ├─ view-mapper.ts            # core 视图 → 协议 DTO
│  │  └─ projection-broadcaster.ts # 按查看者扇出
│  │
│  ├─ jobs/
│  │  ├─ room-sweeper.ts
│  │  ├─ history-flusher.ts
│  │  └─ token-cleaner.ts
│  │
│  └─ observability/
│     ├─ logger.ts
│     ├─ metrics.ts
│     └─ tracing.ts
└─ test/
   ├─ integration/                 # 引擎 + 房间 + 持久化
   └─ contract/                    # 协议 schema 兼容性
```

**统一组合根（已实现）**：`apps/server` 装配现有领域能力，不重新实现账号规则。默认 `TICKTALE_STORAGE=pglite` 使用仓库 `.data/ticktale` 持久账号目录；不设置或留空目录仍使用该默认值，会话在内存，启动自动迁移。显式 `memory` 为临时账号/会话适配器；`database` 使用 PostgreSQL 账号仓库与 Redis 会话存储，并要求 `DATABASE_URL` 和 `REDIS_URL`，仅在 `TICKTALE_MIGRATE_ON_START=true` 时启动迁移。所有选择都由同一 HTTP/WS 服务使用；房间、准备、进行中对局、待决策和日志均不跨服务进程重启保留，已结束对局的胜率战绩随账号存储持久化。账号 CLI、环境变量加载和本地数据库独占要求见 Runtime。

- **路由**：`GET /api/config` 返回注册开关；`GET /api/auth/captcha`（返回 `{ id, image, expiresAt }`，`image` 为服务端生成的 SVG Data URL）、`POST /api/auth/register`（字段为 username / email / displayName / password / captchaId / captcha）、`POST /api/auth/login`（username / password / captchaId / captcha）、`POST /api/auth/logout`、`GET /api/auth/me`、`PATCH /api/accounts/me`、`POST /api/accounts/me/avatar`、`PATCH /api/accounts/me/records-visibility`（请求体 `{ recordsVisibility: 'public' | 'friends' | 'private' }`）、`GET /api/accounts/:accountId/stats`（按账号 id 返回累计战绩计数，需登录；按目标的可见范围判定，`friends` 需双方好友关系，`private` 对他人返回 `403`，本人始终可读）、`GET /api/accounts/:accountId/games`（最近 20 条与收藏，沿用同一可见性门禁）、`PUT` / `DELETE /api/accounts/me/games/:gameId/favorite`（收藏切换，第 21 条收藏返回 `409 favorite-limit-reached`）、`GET /api/ai-presets`（返回管理员维护且未禁用的 `{ id, name, baseUrl }` 列表）、`GET` / `PUT` / `DELETE /api/accounts/me/ai-settings`（账号级 AI 模型配置，最多 5 条，条目只引用 `presetId`，响应永不回显 key；按账号限流 `TICKTALE_AI_SETTINGS_RATE_LIMIT`，默认 20/分钟；未配置 `TICKTALE_AI_CREDENTIAL_KEY` 时读取/保存返回 `503 ai-settings-unavailable`（`DELETE` 仍可清空），旧密文无法解密时返回 `409 ai-settings-unreadable`；请求体使用独立的 `TICKTALE_AI_SETTINGS_BODY_LIMIT_BYTES`（默认 32 KB）；省略或留空的 `apiKey` 仅在 `presetId` 未变时沿用旧 key，换预设后该条 `hasKey=false`；预设被禁用、删除或地址失效时该条 `available=false`、`baseUrl=null`，整份配置仍可读）、`GET /api/health`；好友使用 `/api/friends` 与子路径（搜索、申请列表、与列表同口径的计数、邀请），契约见[通信指南](../../reference/platform/CommunicationAndStorytellerDevelopment.md#好友接口与账号级事件)。管理员接口为 `GET /api/admin/status`（返回进程运行时长、CPU、内存、磁盘剩余空间、网络接口与存储后端，仅在打开后台页面或手动刷新时读取）、`GET /api/admin/accounts`、`PATCH /api/admin/accounts/:id/status`、`GET` / `POST /api/admin/ai-presets`、`PATCH` / `DELETE /api/admin/ai-presets/:id`（物理删除记录，引用条目立即不可用且不可恢复）、`POST /api/admin/ai-presets/:id/disable`（禁用，引用条目暂时不可用）、`POST /api/admin/ai-presets/:id/enable`（重新启用）、`POST /api/admin/ai-presets/:id/cleanup`（地址不变，仅递增 `revision` 以清理账号侧旧 key）；地址变化递增 `revision`，既有账号条目保留但 `hasKey=false`；`GET /api/admin/rooms`、`POST /api/admin/rooms/:id/close`，要求会话账号 `role=admin`，按账号限流（`TICKTALE_ADMIN_RATE_LIMIT`，默认 60/分钟）；`GET /api/admin/rooms` 只列出仓库中仍存在的房间（已解散房间不再出现），`POST .../close` 为跳过房主与会话检查的强制解散：按版本 CAS 删除记录、放弃未决决策，成功响应返回一份 `closed` 投影，重复关闭或房号不存在返回 404 `room-not-found`。操作者身份只来自会话，管理投影不含密码摘要或房间密钥摘要；此外，管理员可修改密码和邮箱。请求体走 `@ticktale/protocol` 的严格 schema，成功响应同样按协议 schema 校验；非白名单字段直接拒绝。头像接口接收 `{ avatar: Data URL }`，使用独立的 `TICKTALE_AVATAR_BODY_LIMIT_BYTES`（默认 3MB）并在认证后限流；解码后的 2MB 上限由 accounts 裁定。
- **会话**：登录令牌只写 HttpOnly / SameSite=Lax Cookie（`TICKTALE_SECURE_COOKIES=true` 时加 Secure），JSON 只返回 profile 与 expiresAt；登出按当前令牌撤销并清 Cookie，重复登出幂等。账号 id 只来自会话解析，不接受客户端传入。
- **后台管理页**：`features/admin/AdminPage.tsx` 提供「账号管理」「房间管理」「邀请注册」「AI 预设」四个页签。AI 预设页签由 `AiPresets.tsx` 实现，支持列表、新增、编辑名称/地址、禁用/启用与物理删除；地址修订号在列表中展示，`cleanup` 仅保留接口入口。账号侧的 AI 模型条目配置界面尚未实现。
- **验证码**：`src/captcha/captcha-service.ts` 在进程内存签发 5 位、不区分大小写、5 分钟有效的一次性挑战，错误答案同样消耗挑战；`captcha-image.ts` 把明文渲染成 SVG Data URL，响应只返回挑战 id、图片与过期时间。登录/注册在校验账号之前消费挑战，失败返回 `captcha-invalid` / `captcha-expired`。挑战不落库，多实例部署需改为共享存储。
- **宿主边界**：JSON 请求体上限、验证码签发与登录/注册的每 IP 固定窗口限流（单进程内存计数，多实例需网关或 Redis 全局限流）、精确 Origin 白名单 CORS（允许携带 Cookie），以及 `nosniff` / `no-referrer` / `no-store` 响应头。领域错误按 `AccountError.code` 映射为协议稳定错误码；未知异常只回 `internal-error`，不泄漏 SQL、堆栈或凭据。
- **运行**：根目录 `pnpm dev` 启动 Web 和唯一后端；`pnpm dev:server` 或 `pnpm --filter @ticktale/server start` 使用同一 `main.ts`。首次运行先按 Runtime 创建账号。默认后端 8787；脚本不自动读取 `.env`。

## 12. `apps/web`：前端

当前实现以功能目录组织。

```text
apps/web/
├─ src/
│  ├─ main.tsx
│  ├─ app/                 # App.tsx 与 shell/ 下的大厅、顶栏
│  ├─ features/
│  │  ├─ account/、lobby/、friends/、admin/、wiki/、single-player/
│  │  └─ game/             # 多人与单人共用的 GameRoom.tsx、model.ts
│  │     ├─ adapter/、room/、seats/、selection/
│  │     └─ preparation/、night/、day/、journal/、panels/
│  ├─ shared/              # ui/、roles/、会话和网络
│  └─ styles/              # 全局主题与 layouts/{desktop,mobile}
└─ test/                   # 按功能归组，fixtures/ 存放共享样本
```

Vite 从仓库根目录的 `public/` 加载静态资源。以下目录树记录长期规划。


```text
apps/web/
├─ public/                         # 从根目录 public/ 迁入
├─ src/
│  ├─ main.tsx
│  ├─ app/
│  │  ├─ app.tsx
│  │  ├─ router.tsx
│  │  ├─ providers.tsx             # Query Client、WS Client、主题、i18n
│  │  └─ guards.tsx                # 登录 / 房间 / 说书人权限守卫
│  │
│  ├─ pages/
│  │  ├─ login/
│  │  ├─ lobby/
│  │  ├─ room/
│  │  ├─ game/
│  │  ├─ storyteller/
│  │  ├─ history/
│  │  ├─ replay/
│  │  └─ settings/
│  │
│  ├─ features/
│  │  ├─ auth/                     # api/ hooks/ components/
│  │  ├─ room/                     # 创建、加入、座位、准备
│  │  ├─ game/
│  │  │  ├─ model/                 # 仅客户端视图模型
│  │  │  ├─ api/
│  │  │  ├─ hooks/
│  │  │  └─ components/
│  │  │     ├─ board/
│  │  │     ├─ players/
│  │  │     ├─ night/
│  │  │     ├─ day/
│  │  │     ├─ vote/
│  │  │     └─ event-log/
│  │  ├─ storyteller/              # 决策队列与裁定工具
│  │  ├─ history/
│  │  └─ replay/
│  │
│  ├─ entities/
│  │  ├─ account/
│  │  ├─ room/
│  │  ├─ player/
│  │  ├─ role/
│  │  └─ game/
│  │
│  ├─ shared/
│  │  ├─ api/
│  │  │  ├─ http.ts
│  │  │  ├─ ws-client.ts           # 重连 + ack + 断点恢复
│  │  │  └─ query-client.ts
│  │  ├─ ui/                       # 重新导出 @ticktale/ui
│  │  ├─ lib/
│  │  ├─ i18n/
│  │  │  ├─ zh-CN/
│  │  │  └─ en-US/
│  │  └─ assets/
│  │
│  └─ styles/
└─ test/
```

重要约束：前端可导入 `@ticktale/protocol`、`@ticktale/ui` 与 `@ticktale/core` 的公开 journal 共享契约，不得导入 `core`、`characters`、`room` 或 `history` 的内部实现。

## 13. 依赖方向

```text
web ───────────────→ protocol, core（journal 共享契约）, ui

server ────────────→ 所有包（仅组合根可以依赖全部）

communication ─────→ protocol
room ──────────────→ core
history ───────────→ core
llm ───────────────→ core
characters ────────→ core
game-scripts ──────→ characters, core

persistence ───────→ accounts, room, history, core
                         ↑
                    实现各领域端口

accounts ──────────→ core
protocol ──────────→ core

core ──────────────→ （不依赖任何 workspace 包）
```

箭头指向被依赖方。领域包定义 `ports.ts`，`persistence` 实现这些端口，只有 `apps/server` 负责组装。AI 配置的数量/长度上限放在 `core`，由 `protocol` 与 `accounts` 共同复用；`accounts` 不依赖 `protocol`，也不复用网络 schema。

## 14. 运行时数据流

```text
HTTP：登录 / 房间 CRUD / 历史查询

WS：命令信封
  → protocol 校验
  → 认证与房间成员校验
  → 路由到房间持有节点 / 命令队列
  → core GameEngine
  → 领域事件
  → 历史记录器
  → 按查看者裁剪投影
  → 只发送该查看者可见的数据

说书人决策：
core 在 dispatch() 内挂起，等待 DecisionGateway
  → 人类说书人 WS 客户端，或 AI 适配器
  → 校验后的答案按 decisionId 旁路注入（不重入命令队列）
  → 唤醒 dispatch()，引擎继续推进

断线重连：
  → 认证
  → 从最后序号恢复
  → snapshot(viewer) + 缺失事件
```

## 15. 工程约束

1. `packages/core` 禁止引入任何 I/O 依赖；用 ESLint `no-restricted-imports` 固化。
2. 每个包只暴露一个 `src/index.ts`；通过 package `exports` 禁止外部深层导入。唯一例外：跨包复用的测试工具通过显式子路径导出（如 `@ticktale/core/testing`、`@ticktale/persistence/testing`），必须在 package.json 的 `exports` 中逐条声明，不得开放通配深层导入。
3. 一个房间 = 一个串行命令队列 = 一个引擎写入者；队列只实现在 `packages/room`，`core` 的 `dispatch()` 返回 Promise、内部不排队，串行性与单写者由房间队列保证。`start()` 不在命令面，但同样由房间队列作为首个操作串行执行，不能与后续命令并发。多节点部署时使用 Redis 租约确定房间归属。
4. 真相状态与假信息都要记录，但只有投影可以离开服务端。
5. `dist/` 应从版本库移除并加入 `.gitignore`。
6. 测试与源码同包放置；规则判例放在 `core/src/testing/rule-cases`。
7. 角色文件是独立插件，行动值（order / firstNightOrder）由插件自己声明；`CharacterSkills.md`「行动顺序」表是跨角色的全局参照，与插件声明的一致性由 `characters` 包的镜像测试强制（名称、槽位数值逐项比对），而不是写死在执行器里。
8. 人类说书人的决策可跨越数分钟，在当前进程内按 decisionId 旁路注入并唤醒原 dispatch。当前待决策、房间、对局和 journal 都在内存，不具备重启重放。命令边界控制公开状态，实际收件与已接受选择可临时送达，详见 Logging.md；稳定 ID 不能替代持久化。
9. 座位序是能力语义的一部分（共情者数邻居、`choose` 候选按座位序）：对局开始后座位冻结，调整座位只发生在大厅；房主 / 说书人 / 旁观者是房间角色，不进入 `core`——引擎只接收座位表与开局设置（含旁观者可见性）。座位号即局内身份：开局后**永不重排**，事件 / 决策 / 跨层引用一律以座位号为键；中途的人事变化（顶替、离开）只体现为房间层 account↔seat 绑定的变更，core 不感知；将来若旅行者需在圈中入座，以新增座位号 + 圈序结构表达邻接，绝不重排既有座位号。

## 16. CI 与质量门禁

以 GitHub Actions 为例。工程约束（第 15 节）中凡是能机器验证的，都由 CI 兜底，而不是靠 review 记忆。

```text
PR（合并前必须全绿）：
  lint → typecheck → test → contract

main 推送（合并后）：
  build → e2e（冒烟集）

定时（每晚）：
  e2e（全量）
```

| 作业 | 内容 | 固化的约束 |
|---|---|---|
| lint | ESLint + Prettier；含 `no-restricted-imports`（禁止 `core` 引入 I/O 依赖）与包 `exports` 边界检查（禁止深层导入，子路径导出白名单除外） | 约束 1、2 |
| typecheck | `pnpm typecheck`，全 workspace 并行 `tsc` | — |
| test | Vitest 单元 + 集成测试；存储用 `pglite` / `memory-redis` 替身，不依赖外部服务 | 约束 6 |
| contract | 协议 schema 兼容性测试（`apps/server/test/contract`）；DTO / 信封的破坏性变更必须伴随 `protocol` 版本号提升，否则失败 | — |
| build | 各包构建产物 + `apps/web` bundle；`dist/` 只出现在 CI 工件中，不进版本库 | 约束 5 |
| e2e | Playwright 驱动真实 server + web：登录 → 建房 → 完整昼夜循环 | — |

规则：

1. PR 阶段四个作业任一失败即禁止合并；e2e 在合并后的 main 上跑，失败则阻断后续合并直到修复。
2. contract 作业是协议演进的守门人：消息结构不兼容变更必须带版本号提升与迁移说明。
3. `characters` 包的行动顺序镜像测试让"改了 `CharacterSkills.md` 或插件行动值只动了其中一边"这类错误在 test 作业就暴露，而不是等到运行时行动顺序错乱。

## 17. 与 `Architecture.md` 的对应关系

### 2026-10-30 五人联机 demo 落地补充

> 历史迁移记录：当时曾保留正式与联机两个宿主。2026-11-06 已合并为 `server.ts` / `main.ts`、唯一 RoomManager / GameSession 与协议 v3；原独立宿主、网络别名、业务模拟器和演示启动脚本均已删除。以下旧实现细节及待办仅表示当时状态，现行路径与限制见 Runtime 和通信指南。

`apps/server` 现已成为组合根：HTTP 账号与房间接口、内存 persistence 适配器、角色目录、会话注册和 DTO 映射；`packages/communication` 承担 WS 升级、认证、信封校验、requestId 去重、逐查看者推送和全量快照恢复。`packages/room/src/game-session.ts` 是引擎和决策网关的拥有者，复用唯一房间队列；房间状态扩展为 `lobby | starting | in-game | finished | closed`。新网络 DTO 位于 `protocol/src/dto/live.ts`，Web 在线入口位于 `features/live`，不导入领域实现。

已送达的 `information.received` 及已接受的 `choice.made/choice.passed` 可在同一夜后续决策挂起时送达收件人；会话只把这些明确的 seat 受众事实叠加到最近提交的投影中，临时死亡、醉毒和其他真相不会随之发布。投票手势、指针与期限属于会话旁路；引擎只接收指针经过时的赞成或放弃。处决由新 `execute` 命令单独结算，入夜另行下达。

该次交付为单进程内存联机原型，支持浏览器重连，没有服务进程重启恢复、领域事件持久化或多节点租约。原实施指南已合并至 [当前运行指南](../../guides/operations/Runtime.md)；后续统一存储保存账号，不改变对局仍为进程内状态的限制。

### 2026-11-05 联机房间成员管理与收场

**改动**

- **职务分离**：房主使用 `hostId`，说书人统一使用必填的 `storyteller`（pending / human + accountId / ai），领域、协议、管理投影和前端共用该模型。所有建房入口先待选，由房主选择真人或 AI 主持。真人房按说书人账号鉴权；AI 房主为玩家，仅管理公开准备与失败重试，不能读取说书人真相。`memberRoleLabels` 同时给出「房主」「说书人」「N号玩家」「旁观者」四类标签。
- **成员面板**：直播间新增完整成员列表。房主可移出非房主、非说书人成员（二次确认）；说书人可将未落座成员设为说书人，已落座者提示先离座。权限仍由服务端 `requireHost` / `requireStoryteller` / `requireRemovable` 校验，UI 只是入口。
- **房间成员 tab**：在线工作台左侧静态面板新增「房间成员」页签，所有查看者都能看到完整成员列表及「房主 / 说书人 / 座位」标记；操作入口只在准备阶段渲染并二次确认——说书人可安排未落座成员入座（从成员页签跳到「对局状态」点击空座位，`room.assignSeat`）或把已落座成员移出座位（`room.removeFromSeat`），房主可移出成员（`room.kick`）。`roomMembers` 统一投影给所有查看者，替代原先仅说书人可见的 `unseatedPlayers`；座位管理弹窗复用同一份成员数据。
- **终局后解散**：对局结束（`lifecycle === 'ended'`）后房间保持 `finished`，房主可发起 `room.close`。应用层在 `games` 仍持有已结束会话时特判该请求，关闭后删除并 `dispose` 会话；`syncStatus` 增加 `closed` 守卫，避免异步状态回写把已关闭房间改回 `finished`。
- **成员资格终止通知**：WS 刷新快照失败且错误码为 `not-member` / `room-not-found` / `room-closed` 时，先解除该连接的房间订阅，再推送 `room.removed`（无载荷）；订阅恢复失败同样按成员资格终止处理。客户端收到后回在线大厅，覆盖被踢、主动离开、房间解散与服务端已无该房间四种情况，避免停留在陈旧房间。
- **协议与客户端**：新增 `removalEventSchema`（`room.removed`）并纳入 `liveServerMessageSchema`；WebSocket 请求失败改用携带 `code` 的 `LiveRequestError`，成员资格判定不再依赖错误文案。

**已知缺陷 / 待办**

- **进行中解散没有胜负语义**：`room.close` 在 `starting` / `running` 时仍被拒绝（当前复用 `room-closed` 错误码，语义上应为 `room-started`）。胜负只能来自引擎终局或说书人 `forceEnd`（必须显式给出胜方与原因）；解散只清场，不判定也不记录胜负。唯一“无胜负关闭”是 `lifecycle === 'failed'` 的异常对局：它被投影为 `finished`，允许解散，但 `verdict` 为 `null`。
- **live 模式不落战绩**：`recordDemoMatch` 只被本地 `GameRoom` 调用，联机对局无论正常结束还是解散都不会写入比赛记录；胜负仅存在于本局投影与日志，房间关闭后随进程内状态丢弃。（2026-11-08 起终局战绩已落账号存储，见文末「2026-11-08 终局战绩与胜率统计」；解散与异常失败局仍不记录。）
- **`room.removed` 不带原因**：被踢、主动离开与房间解散无法区分，前端统一静默回到大厅。
- **服务端新行为缺测试**：`application.ts` 的终局后解散分支、`ws.ts` 的 `room.removed` 广播均无用例；协议层也缺 `removalEventSchema` 的往返测试。现有测试只覆盖前端消费与 `not-member` 恢复。
- **`PROTOCOL_VERSION` 为 7**：旧缓存前端无法解析新增事件，会提示“消息格式不兼容”；联机前后端必须同版本发布。
- **`onLobby` 闭包**：`LiveRoom` 的连接效应捕获了 `onLobby` 但未列入依赖；当前父组件回调只修改 `location.hash`，暂不构成缺陷，后续若回调依赖渲染态需改用 ref。
- **房主转让无前端入口**：服务端 `room.transferHost` 已实现，但前端未提供；房主在有其他成员时无法直接离开，只能先转让（无入口）或解散房间。

| `Architecture.md` 概念 | 落地位置 |
|---|---|
| 角色插件层 | `core/plugin` + `characters` |
| 夜晚中间件管线 | `core/night` |
| 白天事件总线 | `core/day` |
| 死亡结算管道 | `core/death` |
| 真实状态效果、原子更新与通知；角色自行实现醉毒 | `core/status` + `characters` |
| 显式游戏登记 | `core/registration` + 说书人决策；真值直接读 self / players |
| 说书人决策点 | `packages/core/src/storyteller` + `packages/llm/src/storyteller` |
| 行动顺序表 | [角色能力与行动顺序](../../reference/rules/CharacterSkills.md)「行动顺序」表 ↔ 插件声明（`characters` 镜像测试） |
| 角色设置调整 | 插件 `setup` 元数据 + `core/rules/setup.ts` |
| 复盘与真相时间线 | `packages/history` |
| 网络同步与信息隔离 | `core/view` + `communication` |
| 账号与身份 | `packages/accounts` |
| 房间与座位 | `packages/room` |
| 持久化 | `packages/persistence` |
| 前端 | `apps/web` |
| 服务端组合根 | `apps/server` |

### 2026-11-05 联机个人主页与账号资料编辑

**改动**

- **资料契约**：`packages/protocol/src/dto/live-account.ts` 的联机资料新增 `email` 与 `avatar`（可空）；`packages/protocol/src/rest/live-auth.ts` 新增 `updateDisplayNameRequestSchema` / `updateAvatarRequestSchema`，继续以 `live*` 前缀导出，不影响正式账号契约。
- **联机接口**：`apps/server/src/http.ts` 增加 `PATCH /api/accounts/me` 与 `POST /api/accounts/me/avatar`，分别复用 `AccountService.updateDisplayName` / `updateAvatar` 的规范化与文件头校验；头像请求体上限单独放宽到 3MB，稳定错误码 `invalid-display-name` / `invalid-avatar` 已补中文文案。
- **个人主页**：`apps/web/src/features/account/ProfilePage.tsx` 同时服务本地与联机资料。联机模式通过 `remoteTransport.updateProfile` 写回昵称与裁剪后的头像，并刷新会话缓存；邮箱脱敏展示。对局回顾与胜率统计在联机模式显示明确的占位 UI，本地演示保持原有记录、筛选和统计。
- **测试**：协议层覆盖新请求 schema 与非法头像；服务端集成测试覆盖改名、头像上传、白昵称、损坏 PNG 和未登录拒绝；Web 覆盖远端资料页渲染、昵称保存与两个占位页签。

**已知限制**

- 联机服务已提供 `GET /api/accounts/:accountId/games`（最近 20 条与收藏）和收藏切换接口，但个人主页前端仍未接入，占位 UI 不伪造数据；完整历史分页与复盘仍没有服务。
- 联机 demo 的昵称和头像写入进程内存账号仓库，服务重启后回归种子资料。正式账号服务（`apps/server/src/main.ts`）可用 `TICKTALE_STORAGE=pglite` 与 `TICKTALE_PGLITE_DATA_DIR` 持久化资料；该配置不作用于 `pnpm dev:demo` 的 live 宿主。

### 2026-11-08 终局战绩与胜率统计

**改动**

- **终局回调**：`RoomManagerDeps.onGameFinished` 在房间提交 `finished`、发出通知之后触发，携带 `gameId`、胜方、原因、结束时间与每名入座玩家的 `(accountId, seat, role, alignment, won)`。角色与阵营取 `session.state.players` 的真实值（酒鬼的伪装身份不进入统计），胜负按终局阵营判定；座位只用于把引擎玩家关联回房间成员，不进入统计。配置了回调时，`status = 'ended'` 却没有 `verdict` 的终局抛 `invalid-game`。宿主在 `apps/server/src/application/create-application.ts` 把回调组装为账号战绩写入。
- **账号域**：`packages/accounts/src/stats/game-stats.ts` 新增 `GameStatsService` / `GameStatsRepository` 端口；仓库只负责存取与分组，空维度补 0 与 `byRole` 排序归服务层，接口只返回原始计数（`games` / `wins`），胜率由前端换算。`AccountService.getPublicProfile` 按账号 id 返回主页视图。
- **持久化**：迁移 `0006_amusing_shadow_king` 新增 `account_game_results`，主键 `(account_id, game_id)`；PostgreSQL 实现以 `ON CONFLICT DO NOTHING` 幂等写入，内存实现按同一键去重。跨局聚合、重复写、空账号补 0 由同一组断言同时覆盖两种实现。
- **协议与接口**：`packages/protocol/src/dto/stats.ts` 新增 `accountStatsSchema`（严格对象，只有 `games` / `wins` 计数）；`GET /api/accounts/:accountId/stats` 需登录，目标账号的可见范围决定他人能否读取（`friends` 需好友关系，`private` 仅本人），查无账号返回 `404`。前端接入列为 [当时的前端待办](../../records/plans/FrontendTodoList.md) 的待办。
- **测试**：服务端 HTTP 测试覆盖空统计、按账号 id 读取、本人/他人可见性、隐藏与未登录；集成测试在真实终局后读取到正确的总场次、阵营与角色计数。

**已知限制**

- 战绩写入在房间写者内同步等待，但宿主把它当作终局提交后的副作用：写入失败只记录 `game stats write failed (game <id>)` 日志，不再让已结束的对局命令报错。房间此时已是 `finished`，没有自动补写或对账入口；幂等键只保证重复写入不重复计数。
- 通知先于战绩写入，客户端看到 `finished` 快照时统计可能尚未可读（最终一致）。
- 只统计自然终局与 `forceEnd`；解散、异常失败局与历史遗留对局没有战绩。

### 2026-11-09 对局引用、保留窗口与收藏

**改动**

- **表结构**：迁移 `0007_curious_pepper_potts` 新增共享 `game_records`（`game_id`、胜方、结束时间）与累计统计 `account_stats`、`account_role_stats`；`account_game_results` 增加 `favorited` 与外键。迁移在加外键前回填共享记录和全量累计计数，再按每账号最近 20 条裁剪历史引用并清理孤儿；迁移 `0008_late_mastermind` 删除按账号重复的 `played_at`。
- **仓库**：`record` 在事务内写入共享记录与账号引用，只对真正新插入的引用累加计数，然后按结束时间保留最近 20 条非收藏引用；收藏单独上限 20，满额返回 `limit-reached`；引用删除后按 `NOT EXISTS` 删除孤儿 `game_records`。内存与 PostgreSQL 实现共享同一组行为断言。
- **接口**：`GET /api/accounts/:accountId/games` 返回 `{ recent, favorites }`，沿用统计接口的三档可见性门禁；`PUT` / `DELETE /api/accounts/me/games/:gameId/favorite` 切换收藏，目标引用不存在返回 `404 game-record-not-found`，第 21 条收藏返回 `409 favorite-limit-reached`。
- **迁移验证**：新增测试直接应用 0000–0008，校验共享记录回填、累计统计保留被裁剪的历史、每账号裁剪到 20 条以及 `played_at` 删除。

**拍板**

- 共享记录只存所有账号一致的信息（胜方、结束时间）；角色、阵营、胜负属于账号视角，留在引用行。
- “引用量”不落计数器列，删除时用 `NOT EXISTS` 现算，避免计数漂移。
- 最近 20 条按结束时间取全部引用（含收藏）；收藏可以滑出窗口继续保留，但收藏本身最多 20 条。
- 胜率统计与后续 MVP 局数等按账号累计的指标放在累计计数中，不从保留窗口反推。

**已知限制**

- 记录被窗口裁剪后，若同一 `gameId` 再次调用 `record`，引用与累计计数会重新写入；正常终局只回调一次，当前接受这一边界。
- 收藏只能作用于账号仍保留的引用；记录已滑出窗口且未被收藏时无法再收藏。
- 个人主页前端仍未接入最近对局与收藏按钮；完整历史分页、详情与复盘不在当前能力内。

### 2026-11-12 可信角色与跨夜效果

core 不再对插件上下文施加醉毒拦截。self/players 提供实时真实快照，registration 显式请求登记语义，玩家候选和信息仍须按出口重建。effects 记录稳定 ID、显式 drunk/poisoned、来源能力 incarnation、独立暂停原因与 ended 终态；ctx.update 同步编辑私有 state 与效果，效果事务提交后有序通知 onStatusChanged；这不是生死通用事件，死亡/能力失效仍走 onDeath / onAbilityLost。嵌套反应事务立即提交、通知等当前钩子返回，最外层 update 等待反应排空。

night.suppressWake 保留同槽 onNightResolve，夜醒之后重读生死、角色与 incarnation；插入动作保持插入者身份。ctx.simulate(role, statePath) 绑定模拟角色的元数据、效果来源与独立嵌套记账；酒鬼显式运行 simulated 能力，普卡以真实毒效果实现跨夜暂停、恢复与结算，详见 Architecture.md §4 / §7。

角色目录由 apps/server/src/application/rooms/roles.ts 合并 troubleBrewingCatalogue 与已注册的镇民、外来者、爪牙和恶魔角色；非 TB 注册角色（如普卡）通过 characterName 获得显示名，未登记中文名时退回 id。目录启用状态取 registry.has，不把未实现的官方角色自动标为可用。

### 2026-11-19 对局详情

**改动**

- **表结构**：迁移 `0016_thin_hawkeye` 新增 `game_participants`，主键 `(game_id, seat)`，保存终局昵称、角色、阵营、胜负与存活快照；外键随 `game_records` `ON DELETE CASCADE`。
- **房间层**：`FinishedGamePlayer` 增加 `displayName` 与 `alive`，终局回调随座位一并上报。
- **仓库与服务**：`GameStatsRepository.detail(accountId, gameId)` 先校验账号仍持有该局引用，再按座位升序返回快照；服务层 `getDetail` 在缺失时映射为 `game-record-not-found`。
- **接口**：`GET /api/accounts/:accountId/games/:gameId` 返回 `{ gameId, winner, endedAt, players }`，沿用统计/列表的三档可见性门禁；账号不存在返回 404，非参与者或引用已裁剪同样返回 404。

**拍板**

- 参与者快照独立于账号引用：某个账号的引用被最近窗口裁掉时，其他玩家看到的名单仍然完整。
- 昵称存房间成员的快照（入房时的名字，终局写入）而不是读取时回查账号：历史对局反映当时的名字，账号改名或停用不影响详情。

**已知限制**

- 公开事件时间线目前只存在于进程内对局日志，终局房间回收后即丢失；详情暂不包含时间线，如需复盘需另行落库。
- 详情不返回账号 id，前端只能按昵称与座位展示。
