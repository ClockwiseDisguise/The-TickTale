# 可信插件架构

角色插件是运行在服务端的第一方规则代码。它可以读真实身份，负责解释角色文本、决定需要的裁量及允许告知的内容。宿主负责实例绑定、提交修改、调度和记录，房间负责外部授权与交付。**能够读真相的上下文不得被序列化为玩家视图。**

按时间追踪一次规则执行可读[对局引擎](../../design/engine/Architecture.md)。新增角色按[开发指南](../../guides/development/character-development.md)操作。跨角色例外查[相克契约](../rules/interactions.md)，事件和可见范围查[日志契约](Logging.md)。

## 一、从声明到绑定

[CharacterPlugin](../../../packages/core/src/plugin/character-plugin.ts)描述稳定的 `id`、`team`、`hooks` 和可选的排期、设置与各项能力契约。[defineCharacter](../../../packages/characters/src/define-character.ts)单独登记中文名，校验单份声明。[官方注册表](../../../packages/characters/src/registry.ts)聚合角色、系统能力及相克。声明对象由各局共享，不能把某局的座号、次数或裁决缓存在模块变量中。

| 契约 | 读写边界 |
| --- | --- |
| `setup`、`firstNightOrder`、`order`、`actsWhileDead` | 声明设置条件、固定夜序和死后资格。`onNightSchedule` 只返回计划。选择、记账和状态变更留在运行时 |
| `providedAbilities` | 只读地声明还可以提供哪些能力。用于查找来源和响应触发，不会自动建立一份独立授予 |
| `registrationTeams`、登记钩子 | 表达允许的额外登记类型和本次查询的合法结果。不能改变真实阵营 |
| `dayAbilities` | 分离公开声明、已知身份可用入口和真实执行资格。日间窗口、打断和额度由白天流程消费 |
| `recognition`、`grimoire` | 在特定系统消息或临时魔典中改变展示。必须明确接收者、观察者与允许显示的字段 |
| `informationReception`、`concealedInformationSource` | 分别决定能否接收和显示哪个来源。收件限制与显示名分开判断 |
| `winConditionWhileInactive` | 在失能等情况下仍允许特定的胜负约束参与。不会一并恢复夜间、保护或独立胜因能力 |

[上下文工厂](../../../packages/core/src/engine/context.ts)为本体、获授、模拟和夜间行动构造 [PluginContext](../../../packages/core/src/plugin/plugin-context.ts)。同一插件可以在多个座位或同一座位的多份实例上运行。上下文内有只读快照，也有读取当前状态的访问器。一次 `await` 后，需要继续产生后果时，应重新核对规则依赖的事实和实例。

### 选择正确的读取入口

| 角色文本要问的事 | 读取方式 | 使用限制 |
| --- | --- | --- |
| 谁是实际角色或某阵营 | `ctx.self`、`ctx.players`、`ctx.character(id)` | 返回受信数据。规则存活与 `actualAlive` 可能不同。`ctx.publiclyAlive` 从已公开生死重建 |
| 当事人相信自己是谁 | `ctx.knownIdentityFor(target)` | 没有正式通知时可能没有值。不能自行用真实身份补全 |
| 谁是恶魔或持有代币 | `ctx.demons()`、`ctx.demonHolder()` | 区分实际恶魔、持有者及外部登记。查验仍按所需登记维度处理 |
| 谁提供某能力 | `abilityProviders(role)`、`abilityIsEffective(target, role, rootId?)` | 前者列潜在玩家来源，后者核对当前存在、真实模式与干扰。需要限定来源时传根实例 |
| 当时发生了什么 | `ctx.history`、`ctx.clock`、`nightAwakened`、`nightExpectedAwakened` | [历史服务](../../../packages/core/src/engine/plugin-history.ts)按身份变更回推事发角色，提供攻击、提名、投票、处决、死亡、声明和结算等记录。预期唤醒不能代替实际唤醒 |
| 能给玩家哪些选择 | `ctx.scriptRoles`、`ctx.setup.choices` 与插件筛选 | 剧本角色为只读的 `id` 和 `team`。候选要另按能力的存活、排除、自选、在场与公开知识条件构造 |

传给玩家选择器时使用只含 `seat`、`alive` 的 `PlayerRef`，只需要座号的信息使用 `informationRef`。先选择正确的生死口径，再构造字段。展开一个 `PluginPlayer` 会把真角色、阵营和状态一并带出去。

## 二、能力实例与授予链

### 本体、获授和模拟

[实例绑定](../../../packages/core/src/engine/context/ability.ts)区分执行能力与承载它的人。`ctx.self.role` 是真实载体角色，`ctx.ability.role` 是本次执行角色。`mode` 是 `actual` 或 `simulated`。`active` 用于检查资格，`impaired` 用于判断干扰，`disabledBy` 和 `impairments` 提供相应来源。失去资格、受干扰、只压住一次唤醒各走不同判断。

- 本体以席位、角色和实例代数构造 `ability:<seat>:<role>:<incarnation>`。A 换成 B 再换回 A 已经换代。`abilityInstanceIdFor(target)` 取得该席本体 ID，不能用它替代附加能力的 ID。
- 获授能力以 `grant.id` 作为实例 ID，按 `granter.instanceId` 追溯上一层。是否还在当前授予列表、授予链是否有效、持有者是否符合生死与失能条件分开检查。
- `ctx.simulate(role, relativePath)` 把子路径接到当前记账路径。模拟身份含父实例、模拟角色和完整路径，沿用根实例并扩展能力来源链。选择、裁决、效果来源与日志随模拟实例归属。模拟不会把 `self` 改为被模拟角色。

[酒鬼](../../../packages/characters/src/outsiders/drunk.ts)用 `['drunk', 'simulatedState']` 隔开伪装角色的记账。排期捕获实例，执行时再核对。模拟仍可选人、获信息、写自身记账。`impaired` 在模拟时恒为真，角色实现仍要明确阻止不应生效的击杀、转阵营或授予。宿主不会为任意副作用自动制造一份“假结果”。

### GrantedAbility 的创建和默认值

[类型定义](../../../packages/core/src/plugin/granted-ability.ts)区分调用输入 `GrantAbilityInput` 和运行记录 `GrantedAbility`。[授予实现](../../../packages/core/src/engine/context/grants.ts)生成 ID，核对目标、注册角色、集体角色资格、禁授规则与祖先链。祖先已有同名能力或出现重复实例时拒绝递归授予。

| 字段 | 规则 |
| --- | --- |
| `id`、`seat`、`role` | 每次创建生成独立 ID。`seat` 默认本席，显式指定时须为已有玩家或 0。`role` 是取得的能力 |
| `sourceRole`、`granter` | 记录发起能力角色。省略 `granter` 时从当前 grant 或本体等绑定推导，输入 `null` 表示无授予者链接。显式链接包含席位、角色和实例 |
| `mode`、`statePath` | 默认继承发起能力模式。默认路径为 `['__granted', id]`。自定义路径必须自行保证不会覆盖另一实例 |
| `impairmentMode` | 普通席默认 `owner`，0 号默认 `none`。决定受哪方干扰，仍要另查来源有效性 |
| `persistAfterOwnerDeath`、`persistAfterGranterDeath` | 分别决定持有者、授予者死亡后是否允许保留。两者独立，不能由一项推出另一项 |
| `hiddenFromOwner` | 避免初始化时直接向本人发放所得能力身份，选择展示优先使用已知角色。真实绑定仍存在。还需检查题干、回执和日志 |
| `allowStorytellerOverrideChoice` | 允许特定授予能力在选人流程中应用主持核定的选择。不能据此绕过其他题目的作答权限 |
| `firstNightCompleted` | 运行时记录附加实例是否已经走过首次行动。新获能的首次行动可以发生在全局首夜以后 |

创建后先登记实例。夜间有授予调度入口且角色按 `firstNight` 初始化时，把该次初始化留给夜表。其他情况按钩子执行 `onSetup`。若实例仍在，向允许接收的普通持有者送达返回的身份，执行 `interactions.onAbilityAcquired`，接入动态计划和常规排期。不能在授予者里再手动调用同一次首夜能力。

### 干扰策略

[存在性和干扰计算](../../../packages/core/src/plugin/ability-presence.ts)先防止授予链递归。模式为模拟时直接受干扰。以下表格讨论真实授予，表中“专属效果”指持有者身上当前活跃且 `abilityScope === grant.id` 的效果。

| `impairmentMode` | 哪些情况使本实例受干扰 |
| --- | --- |
| `owner` | 持有者醉毒或本实例专属效果 |
| `granter` | 授予来源受干扰或本实例专属效果 |
| `both` | 持有者、授予来源任一受干扰，或本实例专属效果 |
| `none` | 不从这些醉毒来源取值。仍受模式、当前行动被拦截及独立资格判断约束 |

授予者也是附加实例时递归计算其干扰。允许跨越授予者死亡的关系，来源已死时不继续照搬死者醉毒。`granter` 模式的附加能力给自己所在席施加效果时，[运行时](../../../packages/core/src/engine/context/runtime.ts)把效果限定到该 grant，避免同席本体或另一能力一起失效。读取 `ctx.self.status` 无法替代以上计算。

### 丧失、保留与撤销

| 情形 | 生命周期处理 |
| --- | --- |
| 本体死亡 | 普通死亡反应按死亡事件执行。没有保留时，通知本体及不跨持有者死亡的附加能力 `onAbilityLost`。源自死者本体、未声明跨授予者死亡的 grant 会被撤销 |
| 死后保留 | `retainAbility` 校验来源角色、实例和目标类型。`untilDusk` 到黄昏清算，`persistAfterSourceDeath` 管来源死亡。一般保留还看来源是否清醒。`releaseRetainedAbility` 后重新判断死者是否失去能力 |
| 失能 | `silenceAbility` 可限制类型、持续到来源离场或永久生效。常规记录依赖有效来源。`releaseSilencedAbilities` 及效果重算处理恢复。仅压住唤醒另用 `night.suppressWake` |
| 主动撤销 | `revokeAbility(id, reason)` 默认 `roleChange`，找不到实例直接返回。先移除父项，再递归回收子项。死亡时允许跨越授予者死亡的子项可解除与已撤父项的链接。执行旧能力收尾，释放来源效果、清理非永久失能和待执行项 |
| 真实换角 | 旧能力在原身份下收尾，撤销依赖旧实例的授予、释放其效果，更新代数。常规清理删除本体 `usesRemaining`，特有状态由角色收尾。预设置阶段被丢弃的临时身份另清整席临时数据 |
| 普通复活 | 递归移除该席私有记账中的 `usesRemaining`，再调用本体 `onRevived`，按剩余夜表补排。秘密死亡后复活走独立分支 |

[哲学家](../../../packages/characters/src/townsfolk/philosopher.ts)区分自己取得能力与自己也是附加能力时的来源策略。[食人族](../../../packages/characters/src/townsfolk/cannibal.ts)替换所得能力前撤销旧 grant。新实例应使用独立路径，复用固定路径的插件须自行清理或初始化，不能依赖换角清空所有角色字段。

## 三、受控修改与事务边界

`ctx.state` 是递归只读的分离快照。读不存在的子路径不会在权威状态中建对象。写入时路径的各级必须容纳对象，路径段拒绝空串、`__proto__`、`constructor` 与 `prototype`。`usesRemaining` 的键必须为非空且首尾无空白的能力名，值为非负安全整数。

下面的片段假定当前能力已通过资格检查，目标已经合法选定。本次只负责一起记下目标和效果 ID。

```ts
await ctx.update(draft => {
  const effectId = draft.effects.create({
    target: target.seat,
    kind: 'poisoned',
    key: 'night-poison',
  });
  draft.state.poison = { target: target.seat, effectId };
});
```

1. **取得输入。** 在回调外完成选人、登记或主持裁决。回到当前实例，检查仍可执行。`update` 本身要 `await`，传给它的编辑函数必须同步，不能嵌套编辑、等待外部输入或把草稿留给稍后的代码。
2. **准备。** [效果运行时](../../../packages/core/src/status/effect-runtime.ts)复制记账和效果，校验子路径及根状态，构造变更。校验目标、病种、效果键、暂停原因与 ID。为检查失能和免疫临时投影拟提交状态，检查后恢复原值。
3. **提交前裁量。** 新激活效果可经 `onBeforeStatus` 阻止。裁量过程中版本改变会拒绝过期提交。被免疫或阻止的效果可以有 ID 和已结束的审计记录，不能仅凭拿到 ID 断言已经中毒。
4. **提交。** 准备日志后一起替换记账、效果与版本。`effect.changed` 追踪具体来源，汇总醉毒变化另写 `status.changed`。编辑抛错、回调返回 Promise 或状态校验失败不会提交这份草稿。
5. **通知。** 按目标座号从小到大派发，合并同目标的变化 ID。`onStatusChanged` 观察者可发起下一次修改，内层提交后由外层继续排空通知。单次排空超过 128 次派发会失败。通知抛错会清待发队列，已提交数据仍在。

`effects.suspend` 与 `resume` 按 `by` 和 `reason` 成对操作。最后一个暂停原因撤销后还要检查免疫。`end` 结束指定效果，`purify(target, kind?)` 结束匹配目标的效果，包括暂停中的效果。释放一个来源时同时清理其子路径效果和它施加的暂停原因，不能误删其他来源的毒。[普卡](../../../packages/characters/src/demons/pukka.ts)的选新目标、旧毒暂停恢复与延迟击杀体现了这些区别。

事务保证只覆盖这次编辑。`gameFlags` 的共享规则事实、已完成的裁决、消息送达、死亡和换角各有独立提交点。批量换角先在隔离副本上检查整批结果，生命周期开始后的错误不能按校验前状态重试。进程重启也不能靠插件事务恢复对局，详见[运行约束](../../guides/operations/Runtime.md)。

## 四、登记、选择与信息裁决

### 查真值、单次登记或生成完整计划

- 小恶魔接任查真实存活爪牙。间谍对外登记为镇民仍有真实爪牙身份。陌客登记成爪牙也不会因此取得接任资格。
- [登记服务](../../../packages/core/src/engine/context/registration.ts)为 `identity` 绑定询问者、能力角色与实例、模式、行动和目标。`reading` 在 `role`、`team`、`alignment` 中选择，`purpose` 说明读数用途，如 `demonAmongTwo`、`slayerShot`、`nominationTrigger`。`candidates` 可按类型、阵营、角色、排除席与是否包含死者筛选。筛选后读取同一目标时应保持原查询语义。
- 单项身份应答先核对席位和注册角色。带外部登记选项时，同次行动对同一目标的联动选择应保持一致。无应答者及外部变化时可直接取当前真值。`status` 独立处理状态登记，不把一次登记写成全局身份或状态。
- 需要主持同时确认数条登记和信息时，使用 `prepare` 与 `commit`。插件的 `onIdentityRegistrationOptions` 描述可枚举的合法变化。计划绑定来源和版本，提交时所有查询都要有合法且一致的选择。不能在主持作答后另开一次独立登记来猜他刚才用了哪个结果。
- `preview.identityMayRegister`、`preview.effect`、`preview.death` 帮助构造预览。预览不保留行动资格，也不会替代正式登记、施加或致死。涉及选择后的变更仍要走正常结算。

### 从选择到实际告知

1. **建立因果。** `ctx.action.run(key, operation)` 关联选择、裁决、规则反应和结果。`resolve` 记录本次结论，`rule` 记录规则事实，`state` 记录有解释意义的变化。真实攻击可通过 `attack.record` 保留攻击声明。避免用一段自由文本代替结构化结果。
2. **确定作答人。** [选择端口](../../../packages/core/src/engine/context/choices.ts)提供 `choose.player`、`players`、`role` 及可选组合题。另一席有权决定时用 `chooseFor`，群体题用 `collectChoices`。主持裁决走 `storyteller.decide`，带可传输题型和服务端解析约束。候选与可跳过条件在服务端再次核对。
3. **保留原选。** 原选、重定向后的实效目标、受拦截的效果分开记录。需要回指本人操作时用 `choose.original` 或[角色助手](../../../packages/characters/src/ability/ability.ts)中的 `originalChoice`。避免用真实生效目标回填玩家回执。`onChosenWhen` 等条件要按角色语义设置。
4. **确定答案域。** [客观信息计划](../../../packages/characters/src/ability/information-plan.ts)将登记变体与合法消息对应。醉毒可允许真或假，强制错误另判。有效涡流的镇民判定看真实镇民载体或真实镇民能力。酒鬼模拟镇民不会仅凭模拟身份取得该条件。主观裁量参考[主观信息](../../../packages/characters/src/ability/subjective-information.ts)。保留参考结果与实发结果，供数学家等机制核对失常。
5. **交付。** [交付端口](../../../packages/core/src/engine/context/delivery.ts)按 `GameInformation` 校验，并检查收件人与信息接收规则。`inform` 给自己发送能力信息，`informAbilityPlayer` 给指定席发送能力信息，`informPlayer` 走 `setup` 通道。来源展示遵循认知与显式披露，`actualMessage` 只保存实际发出的内容。`announce`、`announceLife` 会公开发布，调用时即须满足公开条件。

### 真实后果

`kill` 接收标签、来源、可选的原行动、替换和隐匿参数。攻击可能在选择或效果阶段被拦截，即使返回空的 `actuallyDied` 也不能直接认定存在某项保护。追踪死亡限制、保护、穿透、替死及连锁须查[死亡裁判](../../../packages/core/src/death/death-resolver.ts)。复活使用 `revive`。`changeRole`、`changeRoles`、`changeAlignment` 分别处理单席、整批及仅变阵营。涉及多段结算的角色按规则调用 `checkWin`，发现已结束就停止后续步骤。模拟模式下该检查返回 `false`。

## 五、0 号载体、系统互认和临时魔典

### 0 号的三种使用场景

`STORYTELLER_SEAT = 0` 表示非玩家载体。它没有玩家席、邻座和真实身份牌，不得参与人数、阵营人数、提名、普通票、死亡人数和个人胜负统计。虚拟插件上下文提供可运行的 `self`，其类型来自正在执行的角色，不能据此在 `players` 中补造一人。

| 场景 | 执行方式 |
| --- | --- |
| 开局虚拟角色 | 引擎把校验出的 `virtualRoles` 建成 0 号的真实 grant，记账位于 `['setupVirtual', role]`，`impairmentMode = none`。在发牌前执行初始化及获能相克 |
| 局中获能 | [瘟疫医生](../../../packages/characters/src/outsiders/plague-doctor.ts)可把合格爪牙能力授予说书人，允许跨授予者死亡。[小怪宝](../../../packages/characters/src/demons/lil-monsta.ts)的虚拟能力与实际照看席另存。换照看者不等于换了所有爪牙的角色 |
| 说书人作为答题方 | 允许的密封对抗可以把 0 号作为对手。主持在自己答案未定时不能先看到另一方答案。给 0 号的能力信息记为真相裁决，不建立一份普通玩家私信 |

### 系统互认

[互认契约](../../../packages/core/src/system/recognition.ts)把 `audience`、`recipientSeats`、展示的恶魔与爪牙列表、是否隐藏爪牙角色分开。[系统能力](../../../packages/characters/src/system/evil-information.ts)负责启动互认和伪装。角色可以通过 `recognition.project` 改变展示或压住交付，宿主保留原收件人控制。`bluffs: false` 控制伪装，`concealsTeam` 提醒公开剧本不得泄露固定真实邪恶名单。

需要重新请求系统行动时，`systems.request(systemId, key, night)` 检查实际模式、当前载体、已注册系统、非空键与不早于当前夜的安全整数夜数。相同能力实例、系统、键和夜次的请求去重。角色应维护触发条件，不能直接复制系统互认私信或从显示名单推算真实收件人。

### 临时魔典

[查看魔典](../../../packages/characters/src/ability/view-grimoire.ts)先做请求阶段的相克投影。主持接收魔典表单，受干扰时可按规则编辑。房间补充认知身份与死票信息，交付阶段必须再次校验。

- `grimoire.access` 声明取得查看能力的资格。运行时还要求实例有效且模式为 `actual`。`grimoire.perception` 给出合法认知选项，不能把任意剧本角色都塞入认知候选。
- 临时能力对象保留在受信网关内。实际投影依次应用当前合资格角色的 `grimoire.project` 和相克投影。中途返回 `undefined` 可以取消展示。授权失效时不得复用请求时的完整玩家列表。
- 观察者只看获准版本。隐藏角色牌、掩盖来源、展示错误信息及禁止查看是不同效果。检查等待、交付、失去能力、关闭和重连各时点，避免把临时魔典变成常驻真相视图。

## 六、维护时如何定位问题

| 症状 | 优先核对 |
| --- | --- |
| 换回旧角色又执行了一次旧行动 | 入队时捕获的根实例、执行时的 `active`、授予是否已撤销、延迟结算是否重建上下文 |
| 两份能力共用次数 | `grant.id`、自定义 `statePath`、`usesRemaining`、换角时的 `carryUsesFrom`、复活和旧能力清理 |
| 暂停解除后另一份毒消失 | 效果 ID、作用域、暂停来源与原因、`purify` 的范围以及来源释放顺序 |
| 两次读数互相矛盾 | 询问人、读取维度、用途、能力实例、计划版本、联动选项和两次读取之间是否发生权威变更 |
| 主持看对了，玩家却收到不同内容 | 原选和实效目标、信息计划变体、实际收件人、`displayRole`、`actualMessage` 与送达时间 |
| 私密机制经旁路公开 | 题干、候选数、草稿、公开待办、投票余额、魔典存活期、日志受众以及重连投影 |

旧讨论中的 `QueryContext`、`truePerceive`、可写 `ctx.state` 和按来源阵营推导醉毒的做法都不适用于当前接口。查真实快照、显式登记、事务修改和按受众交付分别有独立入口。
