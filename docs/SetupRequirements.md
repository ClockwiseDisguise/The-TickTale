# 准备期角色配置契约（已落地）

> 本文保留游戏开局要求与当时实现分析；旧浏览器适配器的文件名、行号和缓存迁移建议属于历史记录，当前实现已改为服务端 RoomManager 的通用准备配置，见 [Runtime.md](Runtime.md)。本文件不是服务启动指南。

> 状态：**已落地（2026-11-01）**。core / characters / room 按 §4 实施，验证见 §10 与 [`TaskLog/2026-11-01.md`](TaskLog/2026-11-01.md)。`packages/protocol`、`apps/server`、CLI 与 `apps/web` demo 未改，分别见 §4.4 与 §5.3。
> 相关文档：[`SetupRules.md`](SetupRules.md)（开局设置校验现状）、[`DemandDesign/03-房间准备阶段.md`](DemandDesign/03-房间准备阶段.md)（准备阶段需求）、[`Architecture.md`](Architecture.md)。

## 1. 目标

把角色在准备阶段需要的**值选择**（酒鬼伪装等）前移到房间大厅，让开局成为确定性的：

1. 说书人在准备阶段显式选择，或由随机分发自动补齐；
2. 开局请求携带选择，引擎不再在发牌时向说书人追问；
3. 结构性约束（如提线木偶与恶魔邻座）继续在完整座位表上判定；
4. 不把房间写操作改造成异步决策，不新增 lobby 的 pending 决策通道。

## 2. 现状（已核对）

| 环节 | 当前行为 | 位置 |
|---|---|---|
| 创建 / 加入房间 | 不校验角色配置 | `packages/room/src/room-manager.ts:254`、`:298` |
| 准备期写操作 | 每次写即时校验：剧本、座位范围、注册表、重复角色；单座 `presetRole` **不跑完整配比/邻座校验** | `packages/room/src/room-manager.ts:428-502` |
| 只读清单 | `roomReadiness` 调 `validateSetup`，只用于展示 | `packages/room/src/preparation.ts:79-102` |
| 随机分发 | 抽角色后洗牌，末尾 `validateSetup`；不满足约束直接抛错，无重试 | `packages/room/src/preparation.ts:128-176` |
| 开局门禁 | `startSeats` 检查未选剧本、人数、空座、缺预设、配比/规则 | `packages/room/src/preparation.ts:182-211` |
| 引擎二次校验 | `engine.start → createInitialState → assertValidSetup` | `packages/core/src/engine/game-engine.ts:315` |
| 酒鬼伪装 | 发牌阶段 `onSetup` 内由说书人 `chooseRole` 现场决定；房间层不认识 | `packages/characters/src/outsiders/drunk.ts:66-100` |
| 提线木偶邻座 | `demon-neighbor` 已是插件声明式规则，由内核在完整座位表上按环形相邻判定 | `packages/core/src/rules/setup-character-rules.ts:139-149` |
| 写操作事务 | `change → queue.run → repository.save`，同步返回 `RoomView`，无挂起通道 | `packages/room/src/room-manager.ts:166-180` |

结论：准备期只在“每次写操作”和“开局瞬间”校验；值选择发生在发牌过程中，晚于房间提交 `playing`。

## 3. 方案

### 3.1 两类契约

**结构性约束（已有）**：`setup.rules`，如 `demon-neighbor`、`one-evil-townsfolk`、`replace-minions-with-self`。纯谓词，只在完整座位表上判。

**值选择（新增）**：`setup.requirements`。角色声明自己需要哪些准备期选择，候选由插件给出。

```ts
export interface SetupCandidateView {
  readonly scriptRoles: readonly RoleId[];
  /** 当前座位预设；允许不完整，供候选函数处理中间态。 */
  readonly seats: readonly { readonly seat: number; readonly role: RoleId }[];
  readonly registry: CharacterRegistry;
}

export interface SetupRequirement {
  /** 稳定键，存进 preset.choices，例如酒鬼的 'disguise'。 */
  readonly id: string;
  readonly kind: 'role';
  readonly prompt: string;
  /** 同步纯函数：不读 PluginContext、不产生决策、不修改状态。 */
  readonly candidates: (view: SetupCandidateView) => readonly RoleId[];
}

export interface SetupModifier {
  readonly outsiderDelta?: number | readonly number[] | 'any';
  readonly minionDelta?: number;
  readonly extraRoles?: readonly RoleId[];
  readonly rules?: readonly SetupRule[];
  readonly requirements?: readonly SetupRequirement[];
}
```

约束：

- 同一个角色内 `requirements[].id` 唯一；
- `candidates` 返回空数组表示该 requirement 无解；
- 选择值只允许该座位角色声明的 requirement 键，过期键在房间层清理、在 core 校验时拒绝。

### 3.2 存储与数据流

```text
说书人 presetRole(seat, role)
        │
        ├─ 写入 rolePresets（单座校验）
        └─ pruneRoleChoices()：清掉已失效的 choices

说书人 setRoleChoice(seat, requirementId, value)
        │
        └─ 校验 role 的 requirement、candidates 含 value → 写入 preset.choices

randomizeRoles()
        │
        └─ 抽角色 → 多次洗牌 → 自动填 choices → validateSetup → 成功即返回

roomReadiness / startSeats
        │
        └─ validateSetup({ script, seats, setupChoices })

startGame
        │
        └─ StartGameRequest.setupChoices
                │
                ├─ GameSetup.setupChoices（开局快照）
                └─ PluginContext.setup.choices（按座位，仅本座）

酒鬼 onSetup
        ├─ 有预选 → 复查候选 → 使用并记日志
        └─ 无预选（CLI）→ 回退 storyteller.decide
```

存储形状：

```ts
export interface RoomRolePreset {
  readonly seat: number;
  readonly role: RoleId;
  readonly choices?: Readonly<Record<string, RoleId>>;
}

// 开局请求与校验共用
type SetupChoices = ReadonlyMap<number, Readonly<Record<string, RoleId>>>;
```

### 3.3 校验时机与严格性

| 时机 | 校验内容 |
|---|---|
| `presetRole` / `setRoleChoice` | 单座：座位范围、剧本归属、注册表、跨座重复、requirement 归属、值在候选内 |
| 换角色 / 清预设 / 随机分发后 | `pruneRoleChoices`：清理失效选择；不静默改值 |
| 换剧本 | 清空全部角色预设（不保留任何 choices）；换剧本会使所有座位配置失效 |
| 增减座位 | 保留仍存在座位上的预设；删座只丢弃被删座位的预设并前移其后预设，随后 pruning |
| `randomizeRoles` | 完整座位表 + 自动补齐 choices + 结构规则；带重试 |
| `roomReadiness` | 完整清单：数量、坐满、预设、choices、配比、结构规则；只展示 |
| `startSeats` | 同上，作为开局硬门禁 |
| `engine.start` | `assertValidSetup` 再校验一次，防越层调用 |

**严格性开关**：`setupChoices` 作为可选 Map。提供时（房间层始终提供，哪怕为空 Map）强制检查缺值；不提供时（CLI 手玩）跳过，由 `onSetup` 现场提问。这样保持现有 CLI 行为。

**不把相邻性放进写操作门禁**：部分配置判相邻只会误报；`demon-neighbor` 继续只在完整座位表上判。

### 3.4 随机分发

`randomRolePresets` 改为：

1. 按配比抽取角色组合（一次）；
2. 座位分配最多重试 N 次（建议 64）；
3. 每次尝试自动为所有 requirement 随机选择一个候选，再 `validateSetup`；
4. 返回第一个通过的结果；全部失败抛 `invalid-game-setup`，消息带最后一次 issues。

这样 `demon-neighbor` 这类座位约束不再表现为“随机分发偶发失败”。重试消耗注入的 `RandomSource`，不使用全局随机。

### 3.5 视图与错误面

说书人配置视图需要能渲染选择器，不能只有布尔值：

```ts
export interface RoomSetupRequirementView {
  readonly id: string;
  readonly prompt: string;
  readonly candidates: readonly RoleId[];
  readonly value?: RoleId;
}

export interface RoomRolePresetView {
  readonly seat: number;
  readonly role: RoleId;
  readonly choices?: Readonly<Record<string, RoleId>>;
  readonly requirements: readonly RoomSetupRequirementView[];
}
```

逐项待办只说书人可见，放在配置视图而不是公开的 readiness——requirement 的提示词会点名角色（如酒鬼），公开会泄露在场角色，甚至让酒鬼本人得知真相：

```ts
export interface RoomConfigurationView extends RoomSetupView {
  readonly rolePresets: readonly RoomRolePresetView[];
  readonly pendingChoices: readonly {
    readonly seat: number;
    readonly requirementId: string;
    readonly prompt: string;
  }[];
}

// 公开 readiness 只保留既有布尔聚合与 canStart
```

公开布尔仍会暴露“还有准备项没完成”（结构布尔全为 true 而 `canStart` 为 false），但不点名角色；这是保留公开 `canStart` 的既定代价。`assignmentValid` 只判座位表与结构规则，选择齐全只进 `canStart`，避免一个布尔字段混成两类语义。

错误面：

- core 复用 `setup-choice-required`、`invalid-setup-choice`，新增 `unsatisfiable-setup-requirement`；路径统一 `setup[<seat>].choices.<id>`，便于 `validateSetup` 把座位/角色带回。
- 插件候选函数抛错或返回非数组时，core 统一报 `invalid-character-contract`，不把异常打穿校验；房间层的准备清单与说书人面板按空候选渲染，读接口仍然可用。
- room 继续复用 `invalid-role-assignment`（缺值/非法）与 `invalid-game-setup`（配比/规则），不新增协议错误码。

## 4. 代码改动清单

### 4.1 core

- `src/plugin/character-plugin.ts`：新增 `SetupRequirement`、`SetupCandidateView`；`SetupModifier` 加 `requirements`。
- `src/plugin/contract.ts`：`SETUP_FIELDS` 加 `requirements`；校验 id 唯一非空、`kind === 'role'`、`prompt` 非空、`candidates` 为函数、requirement 内无未知字段；新增契约错误码 `invalid-setup-requirement`。
- `src/rules/game-setup.ts`：`GameSetupInput` 加 `setupChoices`；内核在完整 participants 上校验缺值、越界、未声明键、空候选；候选函数抛错或返回非数组报 `invalid-character-contract`。
- `src/rules/setup.ts`：`SetupRequest` 加 `setupChoices` 并透传；补充新 issue code 的映射。
- `src/engine/game-options.ts`：`StartGameRequest` 加 `setupChoices`。
- `src/engine/game-engine.ts`：`createInitialState` 把 choices 交给 `assertValidSetup`，并写入 `GameSetup` 快照。
- `src/domain/game-state.ts`：`GameSetup` 加 `setupChoices`。
- `src/plugin/plugin-context.ts`：`PluginContext` 加 `setup: { choices }`。
- `src/engine/context.ts`：`buildContextFor` 按座位注入本座 choices。
- `src/index.ts`：导出新类型。

### 4.2 room

- `src/room.ts`：`RoomRolePreset.choices`；`RoomConfigurationView.pendingChoices`（说书人专用）；新增 requirement 视图类型；`cloneRoom` 深拷贝 choices。
- `src/preparation.ts`：
  - `roomReadiness` 用待办是否为空与带 choices 的校验参与 `canStart`，公开 `assignmentValid` 只判座位表与结构规则；
  - `roomConfigurationView` 输出 `pendingChoices`；
  - `startSeats` 返回 `{ script, seats, setupChoices }`；
  - `randomRolePresets` 加自动补齐与有上限重试；
  - 新增 `pruneRoleChoices(room, registry)`；
  - 读取 requirements 与调用 `candidates` 都加运行时护栏：坏声明不崩读接口，候选抛错按空候选处理。
- `src/room-manager.ts`：
  - `presetRole` 换角色时丢弃该座旧 choices；
  - 新增 `setRoleChoice(id, actorId, seat, requirementId, value)`；
  - 换角色 / 清预设 / 随机分发后调用 pruning；换剧本清空全部预设；增减座位保留仍存在座位上的预设，删座丢弃被删座位的预设并前移其后预设；
  - `startGame` 把 `setupChoices` 透传给 `session.start`；
  - `getConfiguration` 返回带 requirement 描述与 `pendingChoices` 的预设视图。
- `src/game-session.ts`：无需改接口，`start(request)` 已透传。

### 4.3 characters

- `src/outsiders/drunk.ts`：
  - 抽出 `drunkDisguiseCandidates(view)`，供 `setup.requirements` 与 `onSetup` 共用；
  - 声明 `requirements: [{ id: 'disguise', kind: 'role', prompt, candidates }]`；
  - `onSetup` 优先读 `ctx.setup.choices.disguise`，不存在时回退现有 `storyteller.decide`；
  - 候选语义保持现状：优先不在场已实现镇民，池空退回全部。
- `src/registry.ts`：无需新增角色。

### 4.4 协议与宿主

- 本期不改 `packages/protocol` 与 `apps/server`：房间配置消息尚未接线，等路由落地时再把 `choices` 与 requirement 描述加入 configuration DTO。
- 不改 CLI：`scripts/play.ts` 不传 `setupChoices`，继续现场提问。

### 4.5 文档

- 本文落地后同步更新 `SetupRules.md` 的「初始化和运行时边界」：值选择进入准备期校验，不再只归发牌阶段。
- 更新 `Architecture.md` 的已拍板条目：准备期值选择 + 引擎回退提问；结构规则只在完整座位表上判。
- 在 `TaskLog` 追加实现记录与验证结果。

## 5. 前端演示 apps/web

### 5.1 它已经验证的 UX

`apps/web` 是独立本地实现，不导入 core（`apps/web/src/features/game/IMPLEMENTATION.md:3`），但准备期语义与本方案一致：

- 角色预设与附加选择是两次写入：`preset` 之后 `presetDrunkRole`（`demoAdapter.ts:443-444`）。
- 候选只说书人可见：`StorytellerSnapshot.drunkRoleChoices`（`model.ts:29`）由 `demoAdapter.ts:362` 生成；选择器在 `GameRoom.tsx:136-140`。
- 逐座清单项：`${number}号酒鬼已设置认知角色`（`demoAdapter.ts:75`），分发前由 checklist 门禁拦住（`:98-99`）。
- 失效即清理：`preset` 后调用 `clearInvalidPerceptions`（`:54-57`、`:443`）；换剧本/删座位清空全部预设（`:435`、`:437`）。
- 随机分发自动补齐：`:95` 取候选首位填入。
- 玩家投影只拿认知角色（`:103-105`）。

### 5.2 已知分叉

1. **候选池回退**：demo 永远排除在场镇民，全员镇民在场时返回空数组，清单会卡住；core 在“不在场池为空”时退回全部。后端以 core 为准。
2. **候选全集**：demo 用剧本里全部镇民（含未实现），core 只用已实现镇民。后端以插件声明为准；demo 接真实服务后会出现“界面可选、后端拒绝”。
3. **随机分发**：demo 用 `Math.random`、不重试，并把男爵/教父/方古/亡骨魔的比例硬编码在 `counts`（`demoAdapter.ts:58-67`）。这些不阻塞本批。
4. **酒鬼伪装是否限制在剧本内**：demo 限制在剧本镇民；core 当前不检查剧本归属。见第 9 节待拍板。

### 5.3 前端跟随改动（建议单独一批）

- `model.ts:9`：`SecretSeat.presetPerceivedRole` → `presetChoices?: Record<string, string>`；`:29` `drunkRoleChoices` → 泛化为逐座 requirement 描述。
- `demoAdapter.ts`：候选/清理泛化（`:53-57`）、清单按 requirement 生成（`:68-78`）、随机补齐（`:83-97`）、投影（`:331`、`:362`）、命令改为通用 `setRoleChoice`（`:435-444`）。
- `GameRoom.tsx:136-140` 选择器读 requirement；`:175` 分发确认显示全部选择；`StaticPanels.tsx:106` 从 `presetChoices` 取认知角色。
- `demoAdapter.ts:37`、`:41` 的 sessionStorage 版本从 v3 升到 v4，或写迁移把 `presetPerceivedRole` 映射到 `presetChoices.disguise`。
- `IMPLEMENTATION.md:46` 同步更新。

## 6. 与需求文档的对应

- `DemandDesign/03` §4.5.2：随机分发需满足座位约束；本方案用自动补齐 + 有上限重试落实。
- §4.5.3：随机分发时“额外随机抽取一个镇民作为酒鬼伪装”；手动预设时由说书人选择（demo 已有交互），两者共用同一 requirement。
- §6.1 分发前校验清单：在第 4 项“所有座位已预设角色”之后插入“所有必需准备期选择已完成”；结构约束仍保留现有第 6 项。
- §6.2：认知覆盖角色仍由 `onDealt` 交付；准备期 choices 只决定输入，不改变交付通道。

## 7. 测试计划

| 包 | 用例 |
|---|---|
| core / contract | 接受合法 `requirements`；拒绝重复 id、非函数 `candidates`、requirement 内未知字段 |
| core / game-setup | 缺值、越界值、未声明键、空候选四类 issue；提供空 Map 时强制、不提供时跳过；候选抛错报 `invalid-character-contract` |
| core / game-engine | `setupChoices` 进入 `ctx.setup`；非法选择在 `createInitialState` 前被拒；`GameView` 不泄露 choices |
| characters / drunk | 有预选时不问说书人；无预选时仍问；预选非法抛错；候选池与旧逻辑一致 |
| room | `setRoleChoice` 校验；换角色清 choices；prune；`pendingChoices`/`canStart`；`assignmentValid` 只判座位表；`startSeats` 拒绝缺失/非法；开局后投影为伪装；随机分发在 `demon-neighbor` 夹具下不抛错、耗尽重试时报错；仓储克隆包含 choices；坏声明与候选抛错不崩读接口 |
| CLI | 不传 choices 的开局路径回归 |

## 8. 实施顺序

1. core 契约 + 内核校验 + 引擎透传（行为不变）
2. 酒鬼迁移 + `onSetup` 回退
3. room 存取 / `setRoleChoice` / pruning / readiness / 开局透传
4. `randomRolePresets` 重试 + `demon-neighbor` 测试夹具
5. 文档更新
6. （另批）apps/web demo 泛化与 v4 迁移

每一阶段要求本包 typecheck 与测试全绿后再进入下一阶段。

## 9. 待拍板与风险

1. **严格性开关**：建议“提供 `setupChoices` 即严格，不提供即回退”。CLI 因此不受影响。
2. **随机重试上限**：建议 64 次；耗尽后以 `invalid-game-setup` 报出最后一次 issues。
3. **酒鬼伪装是否必须来自当前剧本**：demo 是，core 当前不是。需要用户拍板；若限制在剧本内，还需定义“剧本内没有已实现镇民”时的回退。
4. **`GameSetup.setupChoices` 的持久化编码**：当前会话只在内存；若将来持久化对局状态，需要把 Map 定义成可序列化形状。
5. **木偶落地**：`demon-neighbor` 已有规则与测试；提线木偶本身仍只是 `setup-modifiers.ts` 的一行，不是插件。实现木偶是独立任务；若需要“认知角色”选择，再声明一条 requirement，机制不变。
6. **陈旧 choices**：core 拒绝未声明键，房间层负责清理；两者都要有测试，避免只做一边。

## 10. 验收标准

- 说书人手动预设酒鬼后，清单出现“该座酒鬼未设伪装”，开局被拒绝；设置伪装后可开局。
- 随机分发在含 `demon-neighbor` 的测试剧本上稳定产出合法座位表；失败时给出可读错误。
- 开局后玩家收到的认知身份是伪装角色，说书人视图仍显示真实角色；说书人不再在发牌阶段收到 `chooseRole`。
- 不提供 `setupChoices` 的 CLI 开局仍会在发牌阶段询问伪装，行为不变。
- 提供的 choices 不会出现在 `GameView`。
- 玩家通过 `getSetup` 只能读到 readiness 布尔聚合，读不到 `pendingChoices` 及其提示词；逐项待办只在说书人的 `getConfiguration` 中返回。
- 待办未清时空缺选择不让开局，但公开 `assignmentValid` 仍只反映座位表；选择是否齐全只体现在 `canStart`。
- 插件声明的 `requirements` 坏掉（非数组、候选抛错）时，`getSetup` / `getConfiguration` 仍可读，开局被 `invalid-game-setup` 拒绝。

## 11. 不做

- 不在 lobby 引入异步 pending 决策或“每次写操作都追问”的钩子。
- 不把 `demon-neighbor` 变成单座写操作门禁。
- 不实现提线木偶角色本身，不新增剧本/协议路由。
- 不改变玩家/说书人信息边界：choices 仍只说书人可见，玩家只收认知身份。
