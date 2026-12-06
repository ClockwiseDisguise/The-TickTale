# 自定义剧本库实现计划

**日期：** 2026-12-04
**状态：** M1 完成，M2 进行中（`scriptFeasibility` 已实现，前端未开始）

**目标：** 账号可以创建、编辑和分享自己编排的剧本。分享采用指针引用并通过剧本 id 进行：导入他人剧本时引用量 +1，删除时 -1；编辑时若剧本的引用量大于 1，就复制出一份新剧本、把原剧本的引用量 -1，否则直接修改原剧本。剧本不区分公开/私密，公开列表与搜索后续再单独考虑。房间准备阶段既能选内置三剧本，也能选剧本库里的任意剧本开局。

## 已定决策

1. **账号级保存与分享**，不做只存在于单次房间的临时剧本。分享以指针引用实现：导入方引用同一行内容，不复制数据。内置「暗流涌动 / 黯月初升 / 梦殒春宵」仍由代码定义，不写入数据库。
2. **保存时尽量不校验。** 只做结构约束（名称、角色 id 形状、角色去重、人数范围），不校验配比是否成立、角色自带准备期需求是否有候选、角色当前是否可用。不可开局的剧本允许保存、允许选用（角色不可用除外，见第 6 条），由编辑器提示和开局前的 `canStart` 拦截，用户自行调整。
3. **分享模型：指针引用 + 写时复制。** 剧本内容只存一份，账号通过 `custom_script_refs` 持有指针：创建时引用量为 1，导入他人剧本时 +1，删除时 -1，归零才物理删除。分享只通过剧本 id：任何登录账号都可以用 id 查找并导入，不设可见性；公开列表、按名称搜索等发现入口后续再单独考虑。任何持有引用的账号都可编辑；编辑时引用量为 1 就地修改，大于 1 则复制出新剧本、把原剧本引用量 -1（见第 7 条）。房间持有的是剧本快照，修改或删除剧本不影响已选用的房间与进行中的对局。
4. **角色范围**为基础四类阵营（镇民 / 外来者 / 爪牙 / 恶魔）。重复角色、旅行者、传奇不在本期范围。
5. **人数范围**限定 5–15，与基础配比表一致；不扩展配比表。
6. **角色可用性只可能因改代码而变化。** 剧本里出现当前构建未注册的角色时，编辑器保留并标记「当前不可用」，但该剧本在房间中不可选中，编辑移除后才能选用；不为此新增服务端开局校验。已开局房间持有快照，不受影响。
7. **引用决定生命周期与写时复制。** 创建剧本写入创建者的引用；导入他人剧本写入一条新引用；删除只移除自己的引用。引用总数降为 0 时物理删除 `custom_scripts` 行。编辑在事务内锁定剧本行并统计引用量：等于 1 时就地修改；大于 1 时按修改后的内容插入一条新剧本行（`derived_from_id` 记录来源），给编辑者新建引用，并移除编辑者对原剧本的引用（原剧本引用量 -1），其他引用者继续指向原内容、不受影响。对外展示的「被引用次数」直接取引用总量 `refCount`。

## 一、现状：引擎和服务端已经通用

- 房间剧本本来就是任意 `{ id, name, roles, minPlayers, maxPlayers }`：`packages/room/src/room.ts:16`、`packages/room/src/preparation.ts:33`。
- 开局校验按任意 `scriptRoles` 计算配比、依赖和必带角色：`packages/core/src/rules/game-setup.ts:79`、`:135`、`:149`。
- 随机分发已支持任意剧本：`packages/core/src/rules/random-setup.ts:68`。
- 73 个可注册角色（三剧本 72 + 气球驾驶员）全部有插件、公开描述和 AI 策略，全角色剧本不会撞到未实现角色。
- 服务端 `room.setScript` 已接受任意剧本并清空旧预设：`packages/room/src/room-manager.ts:1046`。

真正需要新增的是「账号级剧本存储与分享」，以及前端的剧本库、编辑器和房间选择入口；引擎规则不改。

硬编码只有三处，是房间接入的改动点：

- `apps/web/src/shared/roles/catalog.ts:15`（内置剧本列表）
- `apps/web/src/features/game/adapter/createRemoteAdapter.ts:207`（`script` 命令只认内置 id）
- `apps/web/src/features/game/preparation/SetupControls.tsx:79`（剧本选择器只渲染内置剧本）

## 二、数据模型

### `custom_scripts` 表

新增迁移 `packages/persistence/migrations/0029_custom_scripts.sql`，并同步 Drizzle schema 与 `meta`。

| 列 | 类型 | 约束 |
| --- | --- | --- |
| `id` | text | 主键，服务端生成 UUID |
| `creator_account_id` | text | 非空，建索引；仅用于展示与统计，不授予权限 |
| `name` | text | 1–64 可见字符 |
| `roles` | jsonb | 非空数组，长度 1–100；元素为后端 RoleId，1–64 个字符 |
| `min_players` | integer | 5–15 |
| `max_players` | integer | 5–15，且 `min_players <= max_players` |
| `derived_from_id` | text | 可空，外键 `custom_scripts.id`，`ON DELETE SET NULL`；写时复制生成的新行记录来源 |
| `created_at` | bigint | 非负 |
| `updated_at` | bigint | `>= created_at` |

索引：`creator_account_id` 建普通索引用于展示与统计；「我的剧本库」查询走 `custom_script_refs(account_id, created_at)`。

### `custom_script_refs` 表

| 列 | 类型 | 约束 |
| --- | --- | --- |
| `script_id` | text | 非空，外键 `custom_scripts.id`，`ON DELETE CASCADE` |
| `account_id` | text | 非空 |
| `created_at` | bigint | 非负 |

主键 `(script_id, account_id)` 保证同一账号对同一剧本只有一条指针，重复导入幂等；`(account_id, created_at)` 索引用作「我的剧本库」的账号侧查询。创建剧本时写入创建者引用，导入他人剧本时写入新引用，删除时移除引用。所有引用等价，没有所有者/持有者之分；创建者身份只记录在 `custom_scripts.creator_account_id` 上，供展示与统计。本期以剧本 id 作为分享入口：任何登录账号可用 id 查找并导入；分享链接/短码后续复用同一张引用表。`account_id` 不设外键，沿用 `account_game_results` 的做法；账号删除不在本期范围。

结构仿照对局记录的「共享记录 + 账号引用」（`game_records` + `account_game_results`），但删除规则不同：引用总数归零即物理删除，而不是永久保留。

### 引用、删除与写时复制

- 剧本不设可见性；任何登录账号只要知道 id 就能查看和导入。行只会在引用量归零时被物理删除。
- 创建：同一事务插入 `custom_scripts` 行和创建者引用，引用量 = 1。
- 导入：`POST /api/scripts/:id/import` 对 `(script_id, account_id)` 幂等插入引用，引用量 +1；不复制内容，导入方与创建者引用同一行。
- 删除：`DELETE /api/scripts/:id` 只移除自己的引用，引用量 -1；归零时在同一事务内删除 `custom_scripts` 行，引用级联删除。不建 `derived_from_id` 自引用外键，副本保留悬空 id，由展示层按「原剧本已被删除」处理，与内存实现语义一致。没有自己的引用时按幂等 204 处理。
- 编辑：事务内先对剧本行加锁（`SELECT ... FOR UPDATE`）并统计引用量。等于 1 时直接 `UPDATE` 原行；大于 1 时按修改后的名称、角色、人数插入一条新行（`derived_from_id` 指向原行），给编辑者插入对新行的引用，再删除编辑者对原行的引用，原剧本引用量 -1。其他引用者继续指向原行，内容不受影响；他们下次编辑时同样按写时复制分叉。
- 导入、删除与写时复制都在事务内锁行，避免两个并发删除都读到「还剩 1 条」而漏删、并发导入被误删，或并发编辑生成互相覆盖的副本。
- 计数不单独落列：列表查询按引用行聚合，事务内重新统计，避免计数器与引用行漂移；若后续列表性能需要，再加由同一事务维护的 `ref_count` 缓存列。对外直接返回聚合出的 `refCount`，不返回派生的「被添加次数」。
- 房间选用的是快照，不进入引用计数；开局、换剧本、终局回收都不需要回写剧本库。
- 单账号最多持有 50 条剧本引用（创建与导入都计入）；写时复制只是把编辑者的引用从原剧本转移到副本，净引用数不变，不额外占用额度；删除引用后释放额度。

Drizzle schema 放在 `packages/persistence/src/postgres/schema/custom-scripts.ts`，从 `schema/index.ts` 导出；迁移用 `pnpm --filter @ticktale/persistence db:generate` 生成，不手写 `meta/_journal.json`。

### 结构校验边界

保存路径只做以下检查，其余一律放行：

- 名称非空、去首尾空白、按码点 1–64，且不含控制/格式/孤立代理/行段分隔字符（与房间 `normalizeScript` 的可见字符规则一致，保证保存成功的剧本能被房间选用）。
- `roles` 非空、元素匹配 `^[A-Za-z0-9_-]{1,64}$`、去重后数量不变；保存后端 RoleId（如 `fortuneteller`，对应内容目录 id `Fortuneteller`）。通用 `identifierSchema` 仍保持 1–128（房间、账号等 id 共用），只在剧本库保存边界使用 64 位的专用 schema。编辑器用 `packages/content/src/role-catalogue.ts` 的 `allRoleDescriptions` 与 `canonicalRoleIds` 做内容 id ↔ 后端 RoleId 互转，展示用 `publicRoleDescription`。
- `5 <= minPlayers <= maxPlayers <= 15`。

明确不检查：配比是否可达、酒鬼是否有镇民伪装、疯子是否有恶魔、角色是否仍在注册表。配比与需求问题留给编辑器提示和开局校验；角色可用性由房间选择器判断（见第 6 条）。

每个账号最多持有 50 条剧本引用（`MAX_CUSTOM_SCRIPTS`，常量集中定义，后续可调）；创建和导入在事务内按账号串行计数，删除引用后释放额度。写时复制不改变引用总量，不触发额度检查。

## 三、接口

新增 `packages/protocol/src/dto/script.ts` 与 `packages/protocol/src/rest/scripts.ts`，从 `packages/protocol/src/index.ts` 导出。剧本库的 `roles` 元素使用 1–64 的专用 schema；房间现有的 `scriptSchema` 不改。服务端新增 `apps/server/src/interfaces/http/routes/scripts.ts`，在 `handler.ts` 中注册。

| 方法与路径 | 说明 |
| --- | --- |
| `GET /api/scripts?offset&limit` | 我的剧本库：当前账号持有引用的剧本（创建或导入），按更新时间倒序 |
| `POST /api/scripts` | 新建，同时写创建者引用 |
| `GET /api/scripts/:id` | 任意登录账号可按 id 查看 |
| `PATCH /api/scripts/:id` | 持有引用者修改名称/角色/人数；引用量 > 1 时写时复制 |
| `DELETE /api/scripts/:id` | 删除自己的一条引用；归零才物理删除；无引用时幂等 204 |
| `POST /api/scripts/:id/import` | 按 id 导入剧本，引用量 +1；重复导入幂等 |

分页：`offset >= 0`、`limit` 默认 20、最大 50；重复 query 参数按 400 拒绝。本期不提供列表搜索，查找只按 id。

响应 DTO 字段：`id`、`name`、`roles`、`minPlayers`、`maxPlayers`、`creatorId`、`creatorDisplayName`、`refCount`、`derivedFromId`、`createdAt`、`updatedAt`、`held`。`held` 表示当前账号是否持有引用；持有即拥有编辑、删除与房间选用权。`refCount` 直接返回引用总量（含创建者与当前账号），前端展示为「被 N 人引用」。未持有时可查看并通过 id 导入。

错误码沿用 `AccountError` 风格，新增 `invalid-script`、`script-not-found`、`script-forbidden`、`script-limit-reached`，并同时补齐四处：

- `packages/accounts/src/errors.ts` 的 `AccountErrorCode` 联合。
- `packages/protocol/src/errors.ts` 的 `apiErrorCodeSchema`（`invalid-script` 已存在，另三个新增）。
- `packages/communication/src/errors.ts` 的 `messages` 文案。
- `apps/server/src/interfaces/http/handler.ts` 的 `fail()` 状态数组。

| 码 | HTTP | 触发与文案 |
| --- | --- | --- |
| `invalid-script` | 400 | 名称/角色/人数结构不合法；`剧本格式无效` |
| `script-not-found` | 404 | 剧本不存在或已删除；`剧本不存在或已删除` |
| `script-forbidden` | 403 | 未持有引用却修改剧本；`没有权限操作该剧本` |
| `script-limit-reached` | 409 | 持有的剧本引用达到 50 条；`剧本数量已达上限` |

`script-not-found` 只表示剧本不存在或已删除；未持有引用却调用 `PATCH` 时返回 `script-forbidden`。`DELETE` 在没有自己的引用时按幂等 204 处理；剧本不存在才返回 404，不新增错误码。`fail()` 中：403 数组加 `script-forbidden`，404 数组加 `script-not-found`，409 数组加 `script-limit-reached`；`invalid-script` 落到默认 400。

限流：`BaseServerConfig` 新增 `scriptsRateLimit`，默认 60 次 / 60 秒，环境变量 `TICKTALE_SCRIPTS_RATE_LIMIT` 与 `TICKTALE_SCRIPTS_RATE_WINDOW_MS`（范围沿用现有 1–10 000、1 000–3 600 000）。`HttpConfig` 加入该字段；`handler.ts` 创建 `scriptsLimiter` 并传给 `handleScriptsRoutes`。`/api/scripts*` 全部先 `authenticate`，再按 `scripts:${actor.id}` 计数；读取与写入共用一个桶，避免按 id 读取绕过限流。命中时沿用 `rate-limited` / 429，`Retry-After` 由现有 `fail()` 从 `retryAfterMs` 生成。单进程固定窗口，多实例部署仍需网关或 Redis 全局限流。

## 四、服务与适配器

- `packages/accounts/src/scripts.ts`：`CustomScriptService`，提供 `listMine`、`get`、`create`、`update`（含写时复制）、`importRef`、`removeRef`；结构校验、权限和 50 上限判断在服务层，引用增删、写时复制与归零删除在仓储事务内。
- `packages/accounts/src/ports.ts`：新增 `CustomScriptRecord`（含 `creatorId`、`derivedFromId`）、`CustomScriptRef`、`CustomScriptRepository`；仓储负责列表联表、引用计数、事务加锁、写时复制和归零删除。
- `packages/accounts/src/errors.ts`：扩展错误码联合类型。
- `packages/persistence/src/memory/custom-script-repository.ts`：内存实现，供 `TICKTALE_STORAGE=memory`。
- `packages/persistence/src/postgres/repositories/custom-script-repository.ts`：PostgreSQL / PGlite 共用实现；创建/导入用 `pg_advisory_xact_lock(hashtext(account_id))` 串行化账号额度，编辑/删除用 `SELECT ... FOR UPDATE` 锁剧本行，写时复制在同一事务内完成。
- 装配：`apps/server/src/application/accounts/services.ts` 的 `AccountServiceOptions` 新增必填 `customScriptRepository`，`AccountServices` 暴露 `customScripts`；`apps/server/src/infrastructure/account-container.ts` 为 memory / pglite / database 三种存储分别构造实现；直接调用 `createAccountServices` 的测试 fixture 一并补齐。

删除只移除自己的引用；其他引用还在时内容保留给其他引用者，剧本没有所有者身份，能否编辑只看是否持有引用。编辑在引用量大于 1 时生成副本，其他引用者内容不变；引用总数归零时物理删除。已选用的房间持有快照，进行中的对局不受影响，不需要回写。

## 五、前端

新增 `apps/web/src/features/scripts/`：

- **API 客户端**：封装上面的 REST 接口，沿用现有账号请求的鉴权和错误处理。
- **剧本库视图**：单页「我的剧本库」，展示当前账号持有引用的全部剧本（创建与导入），都可编辑、删除和选用；卡片显示名称、角色数、人数范围、创建者和 `refCount`（被 N 人引用），并提供「复制 id」作为分享入口。顶部提供「通过 id 导入」输入框，校验 id 后调用导入接口，重复导入提示已在库中。删除时提示「该剧本仍被 N 人引用，只会从你的库中移除」；`refCount > 1` 的剧本在进入编辑时提示保存会生成副本。
- **剧本编辑器**：
  - 按四个阵营分组的多选角色网格，支持名称搜索；默认展示当前构建注册表（`officialCharacters`）里的角色，剧本里存在但已不在注册表中的角色单独标记「当前不可用」并保留，便于移除或替换。
  - 名称输入、人数上下限（5–15）。
  - 保存、另存为、删除；保存不因可行性问题而禁用。
  - 保存时若 `refCount > 1`，先确认「编辑将复制出新剧本，并把原剧本引用量 -1」，确认后提交 `PATCH`，由服务端完成写时复制。
  - 副本来源 `derivedFromId` 指向的剧本已被物理删除时显示「原剧本已被删除」；存储层不回收来源指针，内存与 PostgreSQL 实现都保留悬空 id。
  - 保存时把内容目录 id 转成后端 RoleId（`canonicalRoleIds`），加载时用 `publicRoleDescription` 转回；角色 id 长度按 1–64 校验。
  - 角色总数与各阵营计数随选择实时更新。
- **提示区**：基于下面的可行性函数展示每个 5–15 人数的可开局状态、不可达原因和角色级需求缺口；只提示、不拦截保存，能否选用由角色可用性决定。含不可用角色的剧本直接显示「暂不可选用」并跳过配比提示。

房间接入：

- 在 `SetupControls.tsx:79` 的剧本选择器里增加「从剧本库选择」入口，内置剧本与库内剧本并列展示；当前账号持有引用的剧本都可选用，`held` 同时决定能否选用、编辑和删除。
- 库内剧本仅当每个角色都出现在 `snapshot.roles` 中且 `enabled` 时才可选中（按后端 RoleId 与 `snapshot.roles[].id` 比对）；否则卡片标记「当前不可用」并禁用。人类主持与 AI 主持同一规则。
- 选中高亮改用 `snapshot.script?.id`（或选择时保留的完整剧本对象），不能再用 `scriptById(snapshot.scriptId)`，否则库内 id 不会命中内置列表。
- `script` 命令需要携带完整 `ScriptDto`（`apps/web/src/features/game/model.ts:67`、`apps/web/src/features/game/adapter/createRemoteAdapter.ts:207`），adapter 不再只按 id 查内置 `SCRIPTS`。
- 人类主持：把选中的库内剧本写入本地准备草稿（`apps/web/src/features/game/preparation/draft.ts:62`）。
- AI 主持：通过现有 `room.setScript` 提交完整剧本字段；服务端已支持任意剧本。
- 房间快照里的 `script.id` 使用库内剧本 id，保证 React key 稳定；`ScriptInfo.tsx:25` 对未知 id 已有通用图标回退，只需正常显示名称和人数。引用归零导致剧本被物理删除时，已选用的房间继续使用快照。

沿用现有剧本切换的提交与清空语义，不新增规则。

## 六、可行性提示（只提示，不拦截）

在 `packages/core/src/rules/setup.ts` 新增纯查询：

```ts
export interface ScriptFeasibility {
  readonly players: readonly {
    players: number;
    playable: boolean;
    reason?: string;
    roles: readonly RoleId[];
  }[];
  readonly requirementGaps: readonly {
    role: RoleId;
    requirement: string;
    prompt: string;
  }[];
}

export function scriptFeasibility(script: SetupScript, registry: CharacterRegistry): ScriptFeasibility;
```

实现复用现有 `poolPlans` / `feasibleSetupRoles` / `setupDistributions`，不复制规则：

- 对 5–15 每个可开人数给出是否存在合法配比，以及该人数下可落座的角色集合；不可开时给出可读原因（超出剧本人数范围、某阵营角色不足且写明需要/可分配数量、角色设置无法得到合法配比或名额为负）。
- `requirementGaps` 汇总角色级需求缺口：酒鬼缺少镇民伪装候选、疯子缺少恶魔候选；只在该剧本完全无候选时报告，不按具体座位猜测。
- 编辑器用它渲染提示；`canStart` 和随机分发仍以现有 `validateSetup` / `randomSetupPresets` 为准。

## 七、分阶段实施

### M1 存储与接口

- [x] 新增 `custom_scripts`、`custom_script_refs` 两张表、Drizzle schema 与同一份迁移。
- [x] 新增账号服务、仓储端口、内存与 PostgreSQL/PGlite 适配器；实现引用增删、写时复制、归零删除与事务加锁。
- [x] 新增协议 DTO/REST schema 并在 `index.ts` 导出；角色 id 使用 1–64 专用 schema。
- [x] 新增 HTTP 路由、注册到 `handler.ts`、补依赖与装配。
- [x] 错误码补齐 `AccountErrorCode`、`apiErrorCodeSchema`、`publicError` 文案和 `fail()` 状态数组。
- [x] 限流：`scriptsRateLimit` 配置、`HttpConfig`、`handler.ts` 装配，按 `scripts:${actor.id}` 计数。
- [x] 列表分页、重复 query 参数拒绝。
- [x] 测试：结构校验与权限、50 引用上限、导入/删除的 ±1 与幂等、并发归零删除、写时复制（引用量 > 1 生成新行、编辑者引用转移、原剧本 -1、其他引用者内容不变）、引用量 1 就地修改、错误码与限流、角色 id 64 边界。

### M2 剧本库与编辑器

- [x] 新增 `scriptFeasibility` 及核心测试。
- [ ] 新增 web API 客户端与剧本库视图：单页我的剧本库、按 id 导入、复制 id、删除引用、`refCount`、写时复制提示。
- [ ] 新增角色多选编辑器（分组、搜索、计数、另存为）；内容 id 与后端 RoleId 互转，角色 id 1–64。
- [ ] 保存流程明确区分「保存不校验」与「开局才校验」。
- [ ] 测试：编辑器选择/保存/另存为、导入剧本可编辑且保存触发写时复制、导入/删除后列表与 `refCount` 更新、提示区在不可达人数与需求缺口下的展示。

### M3 房间接入

- [x] 剧本选择器增加「从剧本库选择」，覆盖自己持有引用的剧本（创建与导入）、人类主持与 AI 主持两条路径。
- [x] 选中高亮改用 `snapshot.script?.id`；`script` 命令携带完整 `ScriptDto`，adapter 不再只查内置 `SCRIPTS`。
- [x] 自定义剧本 id、名称、人数与图标回退在房间和脚本页正确展示。
- [x] 测试：选用持有引用的剧本后预设清空、可正常分发开局；选用不可开局剧本时开始按钮被现有校验拦住；含不可用角色的剧本在选择器中禁用；引用归零删除后已开局房间不受影响。

### M4 打磨

- [ ] 我的剧本库分页与空状态；按 id 导入的错误提示。
- [ ] 角色数量较多时的编辑器性能（分组渲染、搜索过滤）。
- [ ] 文档补验收记录。

## 八、验收

- 账号可创建、编辑、删除和导入剧本；导入使引用量 +1，删除使 -1，没有引用不能编辑。
- 结构不合法（空名称、重复角色、人数越界、角色 id 超过 64 字符）会被拒绝；配比或需求不成立仍可保存和选用。
- 任何登录账号可通过 id 查看并导入剧本；`refCount` 随导入/删除变化，导入后可在房间中选用。
- 删除只移除自己的引用：其他账号仍持有时可继续查看、使用和编辑；最后一个引用移除后 `custom_scripts` 行被物理删除。
- 引用量 > 1 时编辑会写时复制：编辑者的引用转移到新剧本，原剧本引用量 -1，其他引用者内容不变；引用量为 1 时就地修改。
- 删除或修改剧本不影响已选它的房间与进行中对局。
- 人类主持与 AI 主持都能用持有引用的自定义剧本完成分发和开局；不可开局时由现有检查给出可读错误。
- 错误码按 400/403/404/409 映射，`publicError` 给出对应中文文案；超过 `scriptsRateLimit` 返回 429 并带 `Retry-After`。
- 所有 73 个可注册角色都能在编辑器中选中；不在当前构建注册表中的角色仍保留在剧本里并标记不可用，且该剧本在房间中不可选。

## 九、风险与边界

- **允许保存不可用剧本**是有意为之，代价是用户需要看懂提示；不可达原因必须说清楚，否则只会变成「保存了但开不了」。
- **角色可用性只随代码变化**。剧本保存的是 id 快照；某角色从注册表移除后，编辑器保留并标记「当前不可用」，该剧本在房间中不可选中，编辑移除该角色后才能选用。若绕过选择器提交（例如部署后已选中的房间），现有 `validateSetup` 仍允许未注册的剧本角色，随机分发会忽略它；这是既有行为，不在本期新增拦截。
- **按 id 访问**：剧本不设可见性，任何登录账号拿到 id 就能查看和导入；剧本只包含名称、角色和人数，角色信息本来就是公开的，没有额外敏感数据。分享内容不包含房间、成员或对局信息；创建者显示名会随剧本展示。
- **分享依赖 id 传递**：本期没有公开列表和搜索，用户必须自行复制并传递 id；后续再单独设计公开发现入口。
- **导入是引用，不是复制**：导入方与创建者引用同一行内容；但引用量大于 1 后，任何账号的编辑都会写时复制，原内容对其他引用者保持不变。共享内容因此不会跨账号更新，修改只体现在编辑者自己的副本上。
- **编辑共享剧本会分叉，可能超出用户预期**：用户以为在修改共享版本，实际得到独立副本并从原剧本移除自己的引用；保存前必须明确提示，编辑器也要展示副本的来源。
- **不再有所有者权限**：创建者只是第一个引用者，删除引用后与其他引用者等价；其他引用者继续使用、编辑和导入，创建者显示名只作记录。剧本在创建者退出后仍可通过 id 查看和重新导入。
- **归零删除与写时复制依赖事务锁**：并发导入、删除和编辑必须对同一剧本行串行化，否则可能出现重复复制、最后一个引用移除后行还在，或刚导入的引用被误删。仓储实现和测试都要覆盖。
- **随机分布在带设置角色超过 10 个时会返回空**（`packages/core/src/rules/random-setup.ts:41`）。当前只有 5 个，但剧本分享可能促使角色扩充，届时需要扩展搜索或给出明确提示。
- **人数上限错位**：协议与房间允许 20 座，但基础配比只有 5–15；剧本库在保存和房间选用时都限定 5–15，避免开局才报错。
- **列表体积**：我的剧本库按更新时间分页；单账号最多持有 50 条引用（创建与导入都计入），删除后释放，靠分页和账号级限流控制增长。
- **限流是单进程固定窗口**：多实例部署时每个实例各自计数，不能替代网关或 Redis 全局限流；公开部署需要在外层再加一层。

## 十、后续可选

- 公开列表、按名称搜索与可见性控制；本期只支持按 id 分享。
- 分享链接与短码；沿用 `custom_script_refs`，不改变引用模型。
- JSON 文件导入/导出，便于离线分享。
- 剧本标签、使用次数统计。
- 剧本版本历史与分享变更通知。
- 批量导入/移除引用与引用迁移工具。

## 执行记录

- 2026-12-04：建立计划。确认为账号级保存与分享；保存只做结构校验；内置剧本不落库。
- 2026-12-04：明确角色不可用语义：只可能因改代码出现；含不可用角色的剧本在房间中不可选，编辑器保留并标记，不新增服务端校验。
- 2026-12-04：角色 id 保存上限改为 1–64；补充错误码、`scriptsRateLimit` 与 `handler` 装配；仿照对局记录新增账号引用表，删除引用归零时物理删除。
- 2026-12-04：分享模型改为指针引用 + 写时复制：导入引用量 +1、删除 -1；编辑时引用量 > 1 复制新剧本并把原剧本引用量 -1，否则就地修改；取消所有者/持有者权限区分与独立 fork 接口。
- 2026-12-04：去掉 `visibility`；剧本只支持按 id 分享和查找，公开列表/搜索后续再单独设计。
- 2026-12-04：完成数据存储层：`0029_custom_scripts` 迁移与 Drizzle schema、`CustomScriptRepository` 端口、内存与 PostgreSQL/PGlite 适配器（引用 ±1、幂等导入、账号额度 advisory lock、行锁写时复制、归零物理删除）；仓储测试覆盖生命周期与写时复制。服务层、协议与 HTTP、装配与前端尚未开始。
- 2026-12-04：副本来源 `derivedFromId` 指向的剧本被删除时按「原剧本已被删除」展示；不要求存储层在删除时回收来源指针，内存实现保留悬空 id、PostgreSQL 外键置 null 均可。
- 2026-12-04：去掉 `custom_scripts_derived_from_fk` 自引用外键（0029 迁移未应用过，直接改写原文件），PostgreSQL 与内存统一保留悬空 `derived_from_id`；仓储测试改为断言原剧本删除后副本来源 id 不变。
- 2026-12-04：完成服务层与 HTTP 接口：协议 DTO/REST、`CustomScriptService`（结构校验、权限、50 引用上限、写时复制）、`/api/scripts` 路由与账号级限流 `scriptsRateLimit`、错误码与文案、memory / pglite / database 三种存储装配；路由测试覆盖按 id 分享、重复导入幂等、写时复制、就地修改、归零删除、结构校验、额度与分页。前端尚未开始。
- 2026-12-05：名称上限在协议层改为按码点校验 1–64（与服务层 `MAX_CUSTOM_SCRIPT_NAME_CODE_POINTS` 对齐，避免 65–128 字符请求越过 DTO）；分页上限 50/20 收敛为协议内常量并注明与 `MAX_CUSTOM_SCRIPTS` 同源；空 PATCH 由服务层统一报 `invalid-script`，去掉路由 schema 的重复 refine；补限流 429（含 `Retry-After` 与按账号隔离）与 65 码点名称测试；M1 勾选完成。
- 2026-12-05：修正名称校验口径不一致：服务层与协议 DTO 补上 `\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}` 可见字符检查，与房间 `normalizeScript` 对齐；此前带控制/格式/分隔字符的名称可保存成功、却在 `room.setScript` 选用时被拒。
- 2026-12-05：实现 `scriptFeasibility`：返回 5–15 每人数的 `playable` / `reason` / `roles` 与脚本级 `requirementGaps`（改为对象返回，§6 签名同步调整）；`poolPlans` / `feasibleSetupRoles` 从 `random-setup.ts` 迁入 `setup.ts` 以避免 `setup ↔ random-setup` 循环导入，包出口不变；核心测试覆盖可达人数与角色集合、阵营缺口原因、剧本人数范围、需求缺口与未注册角色过滤。
- 2026-12-06：完成 M3 房间接入。剧本选择器并列渲染内置剧本与剧本库中 `held` 的剧本（`scriptsApi.list()`，仅在仍可换剧本时请求——本局锁定后、AI 主持下的非房主都不再请求，读取失败只提示不拦截内置剧本）；选中高亮改用 `snapshot.script?.id`（内置 id 仍走 `scriptById` 别名）；`script` 命令改为携带完整 `ScriptDto`，adapter 不再查内置 `SCRIPTS`，只校验角色全部在 `latest.roles` 中且 `enabled`（并去重，服务端 `normalizeScript` 拒绝重复角色），AI 主持走 `room.setScript`、真人主持写入本地准备草稿；自定义剧本图标取 `resources/custom_script.png`（该目录已 gitignore），转成 webp 后放到 `public/compact/script-icon/custom-script.webp` 与内置图标同目录，由 `CUSTOM_SCRIPT_ICON` 统一引用，房间选择器与剧本信息页共用。测试覆盖选择器并列展示与整份剧本提交、含未注册/未启用角色的剧本禁用、选中态、AI 主持提交、本地草稿清空预设后随配置提交、adapter 拒绝不可用角色。
