# 注册准入插件与完整学号验证实现计划

**日期：** 2026-12-10
**状态：** M1（契约与破坏性改造）、M2（后台启停）、M3（USTC 插件与 subject 占用）、M4（文档与验收）、M5（注册准入面板内的插件管理页）已实现

**目标：** 把「谁能注册」整体做成可插拔的准入插件：邀请码、公开注册、USTC 学号验证各自是一个插件，由环境变量白名单装配；**不启用任何插件即禁止注册**。其中 USTC 插件让用户凭 QQ 号证明站的证明码、通过「完整学号」验证后注册。管理员可在后台对白名单内已装配的插件单独启用或禁用，状态落库、重启后保留（memory 存储除外）。

## 零、外部站点事实（2026-12-10 实测）

以下为 `curl https://qq.ustc.life/p/{证明码}/` 的实测结果，作为 USTC 插件实现的依据：

- **有效证明码**：返回 `HTTP 200` 与 `text/html`，页面固定包含三行——`证明码：`、`学号（或教工号）：`、`QQ 号：`。2026-12-11 复测确认三行位于 `<div style="font-size: 1.5em">` 内的三个 `<p>`，标签用全角冒号，取值紧跟标签、到 `</p>` 结束。
- **学号可能被掩码**：实测样本为 `PB2515173*`，末尾用 `*` 遮盖。站点说明「选择展示几位学号」，展示位数少时生成 6 位证明码，展示更详细时生成 10 位证明码。站点 FAQ 原文为「6 位数字或 10 位数字（为了保护隐私，选择展示较详细的学号信息会生成 10 位的证明码）」，未明说「展示完整学号一定 10 位」；**该点无法在无科大账号的情况下实测**，按产品决策只接受 10 位码（见 M3）。
- **不存在或已过期的证明码**：返回 `HTTP 302`，`location: /`，并通过 `set-cookie: messages=...` 带回 flash 文案「证明码不存在或已过期」。**不是 404**，判定有效性必须看状态码是 200 还是 302。2026-12-11 复测形态一致。
- **站点自述的约束**：只验证学号/教工号，**不验证用户填写的 QQ 号**；证明码有效期 7 天，到期后信息删除；允许脚本批量检查，但要求**每个请求间隔至少 1 秒**；检查他人身份时务必核对 QQ 号，否则证明码可被盗用。

由此得出两条硬约束：

1. 「完整学号」= 证明页展示的学号**不含任何掩码字符**。被掩码的证明一律拒绝。
2. 证明码是 bearer 凭据，且站点不校验 QQ，**无法防止证明码被转发或盗用**。本方案只能提高随手冒用的成本并留下审计线索，不能提供强身份保证（详见「十一、风险与边界」）。

## 一、现状：准入判定分散在三处

- **用例层**：`packages/accounts/src/account-service.ts:98-142` 的 `register` 先做用户名/邮箱/昵称/密码校验与密码散列，再在 `:105-107` 消耗邀请码，随后 `:127-133` 走 `AccountRepository.insert` 原子判重；插入失败或重名时用 `releaseQuietly`（`:276-281`）回滚邀请码。`RegistrationInput`（`:21-28`）只有 `invitationCode?` 一个准入字段，`AccountServiceDeps`（`:37-48`）把 `InvitationCodeService` 作为硬依赖。
- **传输层**：`apps/server/src/interfaces/http/routes/auth.ts:29-46` 单独判一次 `registrationMode`——`disabled` 且无邀请码抛 403 `registration-disabled`，`invite` 且无邀请码抛 400 `invitation-required`。注意 `disabled` 下只要请求带邀请码就会继续消耗并可能注册成功（`.env.example` 也写明「有效管理员邀请码和邀请链接可在三种模式下使用」），这是新方案迁移时必须覆盖的隐含行为。
- **配置**：`apps/server/src/infrastructure/env.ts:150-156` 从 `TICKTALE_REGISTRATION_MODE` 读取静态值（默认 `disabled`），经 `HttpConfig`（`apps/server/src/interfaces/http/dependencies.ts:11-16`）注入。
- **对外配置**：`apps/server/src/interfaces/http/routes/system.ts:9-14` 的 `GET /api/config` 只返回 `registrationMode`。
- **后台管理**：`apps/server/src/interfaces/http/routes/admin.ts:73` 集中所有 `/api/admin/*` 路由，统一走 `requireAdmin`（`context.ts:30-34`）、按 `admin:${actor.id}` 限流与 `logAction` 审计；管理协议在 `packages/protocol/src/rest/admin.ts`，前端在 `apps/web/src/features/admin/`（`AdminNavigation.tsx:4-9` 定义标签页，`AdminPage.tsx:190` 渲染各标签页，`remoteTransport.ts` 封装请求）。启停接口接在这条链路上。
- **协议**：`packages/protocol/src/rest/auth.ts:15-19` 的 `registerRequestSchema` 是 `z.strictObject`（未知字段直接拒绝），`:113-116` 是 `registrationModeSchema` 与 `publicConfigSchema`。
- **错误码**：`packages/accounts/src/errors.ts:1-50`（`AccountErrorCode`）、`packages/protocol/src/errors.ts:4-30`（`apiErrorCodeSchema`）、`packages/communication/src/errors.ts:3-56`（中文文案）与 `apps/server/src/interfaces/http/handler.ts:70-92`（状态码映射）四处需同步。
- **注册表单**：`apps/web/src/features/account/AuthForms.tsx` 的 `registrationOpen` / `invitationRequired` / `registrationAllowed` / `valid`（`:46-49`）与邀请码输入框（`:81`）；邀请链接 `#register?code=` 由 `apps/web/src/app/shell/AccountLobby.tsx:44` 的 `hashInvitationCode()` 解析。
- **持久层**：`packages/persistence` 用 Drizzle，schema 在 `src/postgres/schema/`，迁移在 `migrations/`，**当前最新为 `0030_absent_diamondback.sql`**；新增迁移 = 改 schema 后跑 `db:generate`，SQL 与 `meta/` 一起提交。测试用 `src/testing/index.ts` 的 PGlite 工具与 `test/migration-test-kit.ts`。
- **已有注册表先例**：`packages/core/src/plugin/plugin-registry.ts` 定义接口、`packages/characters/src/registry.ts:139` 的 `createCharacterRegistry` 提供实现。
- **测试夹具**：`apps/server/test/support/account-http-test-kit.ts` 的 `startServer(overrides: Partial<HttpConfig>)` 目前写死 `registrationMode: 'disabled'`，需要改为插件白名单。

> **命名陷阱**：`packages/core/src/registration/*` 是血染钟楼的**角色登记**（identity/status registration），与账号注册无关。本计划的代码一律放 `packages/accounts/src/admission/` 与 `apps/server/src/infrastructure/admission/`，不要碰 core。

## 二、已定决策

1. **注册准入全部插件化**。邀请码、公开注册、USTC 学号验证都是准入插件；`TICKTALE_REGISTRATION_MODE` 与 `registrationMode` 字段整体移除，改为 `TICKTALE_REGISTRATION_PLUGINS` 白名单。**白名单为空即禁止注册**（403 `registration-disabled`）。
2. **一次注册只走一个插件**。请求体用 `admission: { pluginId, credentials }` 表达，`invitationCode` 字段移除；不存在「同时交邀请码和证明码」的组合。
3. **插件负责自己的资源生命周期**。准入通过时返回 `grant`，账号写入前 `bind(accountId)` 绑定、写入成功 `confirm()` 转长期占用、写入失败 `release()` 回收。邀请码的消耗/回滚、subject 的占用/释放都收进各自插件，`register` 不再知道邀请码。
4. **绑定先于账号写入**。`accountId` 在 accounts 边界预先生成（现有 `deps.accountId()` 已是如此），`bind` 在 `repository.insert` 之前完成，因此不存在「账号已建但资源没绑上」的孤儿状态，也不需要给账号仓库加删除端口。
5. **只接受完整学号**。证明页学号含掩码字符即拒绝（`admission-incomplete`）。
6. **一学号一账号**。验证通过后按「插件 id + 学号」的 HMAC 摘要占用唯一键（**不含插件版本**），防止同一学号或同一证明码重复注册。插件版本只是审计元数据，不参与身份；若让它参与唯一键，递增版本会静默重置占用。
7. **证明码、QQ 号、学号三者必填且必须一致**。用户必须填写 QQ 号与学号，且都与证明页展示值一致；站点 FAQ 明确建议核对 QQ，三项都要复述能挡住随手转发。
8. **不落库任何明文身份信息**。证明码、学号、QQ 号都不入库，只存 HMAC 摘要。来源 IP 不在插件契约内；需要时由 `auth.ts` 在 HTTP 层单独记录。
9. **契约在 accounts，实现在 server**。`packages/accounts` 定义契约、注册表、内置的邀请码与开放插件（不碰网络）；`apps/server/src/infrastructure` 提供需要出站请求的 USTC 插件，与 persistence 实现仓库端口的分层一致。
10. **插件随构建发布，启动时静态装配；运行期只允许启停**。不加载、不替换插件实现；管理员可在后台对 `TICKTALE_REGISTRATION_PLUGINS` 白名单内的插件单独启用/禁用，生效范围为「白名单 ∩ 已启用」，状态持久化（见第八节）。改白名单仍须重启。
11. **停用账号不释放学号占用**。当前账号只有停用没有物理删除，占用实际不会被回收；这是有意为之，防止停用后换号重注册。
12. **摘要密钥由环境变量注入且不可轮换**。摘要是单向的，轮换后无法从旧摘要反推学号重算，会让所有已注册学号的占用失效。密钥纳入部署密钥备份。

（原「待决策」五条均按推荐执行：强制比对 QQ 与学号、一学号一账号、通道由插件白名单决定、停用不释放占用、密钥 env 注入且不可轮换。）

## 三、准入插件契约

`packages/accounts/src/admission/ports.ts`（新增）：

```ts
export interface AdmissionField {
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  readonly required: boolean;
  readonly maxLength: number;
  readonly inputMode?: 'text' | 'numeric';
}

export interface AdmissionPluginDescriptor {
  /** 稳定标识，^[a-z0-9][a-z0-9-]{1,63}$ */
  readonly id: string;
  /** 插件实现版本；仅审计元数据，不参与 subject 唯一键。身份语义变化应发布新插件 id。 */
  readonly version: string;
  readonly title: string;
  /** 供前端渲染输入框；服务端仍由插件自身裁定。空数组表示无需凭据。 */
  readonly fields: readonly AdmissionField[];
  /** 邀请链接参数：#register?code=xxx 预填到指定字段。 */
  readonly linkParam?: { readonly param: string; readonly field: string };
}

export interface AdmissionRequest {
  readonly pluginId: string;
  readonly credentials: Readonly<Record<string, string>>;
}

export interface AdmissionContext {
  readonly now: () => number;
}

/** 插件可返回的对外稳定拒绝码；accounts 原样映射为 AccountError。 */
export type AdmissionRejectionCode =
  | 'invitation-invalid'      // 邀请码无效、已过期或已用完
  | 'admission-invalid'       // 凭据无效、不存在或已过期
  | 'admission-incomplete'    // 凭据不足以证明完整身份
  | 'admission-mismatch'      // 凭据与填写信息不一致
  | 'admission-rate-limited'  // 入站准入限流、出站节流或上游限流
  | 'admission-unavailable';  // 依赖不可用、超时或响应无法解析

export interface AdmissionGrant {
  /** 账号写入前调用；写入失败调用 release()。两者都必须幂等。 */
  bind(accountId: AccountId): Promise<void>;
  /** 账号写入成功后调用，把占位窗口转成长期占用；幂等，失败只记日志。 */
  confirm(): Promise<void>;
  release(): Promise<void>;
}

export type AdmissionOutcome =
  | { readonly status: 'admitted'; readonly grant: AdmissionGrant }
  | { readonly status: 'rejected'; readonly code: AdmissionRejectionCode };

export interface AdmissionPlugin {
  readonly descriptor: AdmissionPluginDescriptor;
  admit(request: AdmissionRequest, context: AdmissionContext): Promise<AdmissionOutcome>;
}
```

同目录另定义两个端口，供需要「一人一身份」的插件在构造时注入：

```ts
export interface RegistrationSubjectRepository {
  /**
   * 占用一个 subject。唯一冲突且既有行未过期时抛 AccountError('admission-already-used')；
   * 占位窗口已过的行被接管（改写为新 id、state='pending'、清空 account_id 并刷新过期时间）。
   * `pluginVersion` 只写入审计列，不参与唯一键；`digest` 由 `SubjectDigest.compute` 生成（不含版本）。
   */
  claim(
    pluginId: string,
    pluginVersion: string,
    digest: string,
    now: number,
    ttlMs: number,
  ): Promise<{ readonly id: string }>;
  bind(id: string, accountId: AccountId): Promise<void>;
  /** 清空 bound 行的占位窗口，表示长期占用。 */
  confirm(id: string): Promise<void>;
  /** 删除本 grant 的占位行；幂等，行已被接管时忽略。 */
  release(id: string): Promise<void>;
}

export interface SubjectDigest {
  /** 稳定摘要：HMAC-SHA256(key, pluginId + '\0' + subject)，不含插件版本。 */
  compute(pluginId: string, subject: string): string;
}
```

约定：

- 插件**不接收 HTTP 对象、不接收账号资料、不自行写账号表**。审计只记录插件 id、结果、时间与库中已有的 subject 摘要。
- `credentials` 的字段集合与长度由 `register` 在调用插件前按 `descriptor.fields` 校验（规则见 4.1），插件只裁定语义。
- 插件可以抛 `AccountError` 表达 outcome 之外的失败（例如 `admission-already-used`）；其他异常按 500 处理。
- 插件配置在构造时注入（来自环境变量），不读数据库。
- `claim` 必须是 `admit` 的最后一步；它之后若仍有会抛错的步骤，必须 try/catch 并 `release` 后上抛，不能留下 10 分钟占位行。

## 四、注册流程与数据模型

### 4.1 `register` 收敛

`RegistrationInput` 改为 `{ username, email, displayName, password, admission: AdmissionRequest }`；`AccountServiceDeps` 移除 `invitationCodes`，新增 `admissions: AdmissionRegistry`（`AccountServices` 也暴露同一注册表，供 `auth.ts` 判空与 `system.ts` 生成 `/api/config`）。流程：

1. 规范化用户名/邮箱/昵称、校验密码、散列密码（不变，仍在最前：散列本身的代价可接受，关键是别让无效请求先消耗邀请码、学号占位或出站请求）。
2. `const plugin = await deps.admissions.resolve(input.admission.pluginId)`；不在白名单或已被后台禁用都视为不存在，抛 `admission-plugin-not-found`。
3. 按 `plugin.descriptor.fields` 校验 `input.admission.credentials`（未知键、缺必填、超 `maxLength` 抛 `invalid-request`）。
4. `outcome = await plugin.admit(input.admission, { now })`；`rejected` 抛 `new AccountError(outcome.code, …)`。
5. `const accountId = deps.accountId()`；`await outcome.grant.bind(accountId)`；失败则 `release()` 后上抛。
6. 构造 `Account`（`id = accountId`）并 `repository.insert(account)`（不变，原子判重）。
7. 插入抛错或返回 `username-taken` / `email-taken`：`await releaseGrantQuietly(outcome.grant)` 后上抛（沿用现有 `releaseQuietly` 的吞异常做法）。
8. 插入成功：`await confirmQuietly(outcome.grant)`（吞异常并记 error 日志；账号已创建，不能再回滚）。
9. 返回 `accountProfile(account)`。

`auth.ts:29-46` 相应简化为：生效集合为空 → 403 `registration-disabled`（仍先 `parseBody(registerRequestSchema.partial(), body)` 拒绝未知字段，且不消耗验证码）；其余走 `parseBody` → `await deps.admissions.resolve(pluginId)` → 按 `${ip}:${pluginId}` 消耗准入限流 → 消耗验证码 → `accounts.register` → 201。`registrationMode` 的两个分支整体删除。

| 错误码 | HTTP |
| --- | --- |
| `invitation-invalid` | 400 |
| `admission-invalid` | 400 |
| `admission-incomplete` | 400 |
| `admission-mismatch` | 400 |
| `admission-rate-limited` | 429 |
| `admission-unavailable` | 503 |
| `admission-already-used` | 409 |
| `admission-plugin-not-found` | 400 |
| `invalid-request`（凭据字段不符合 descriptor） | 400 |
| `registration-disabled` | 403 |

### 4.2 subject 占用表 `registration_subjects`

新增迁移 `packages/persistence/migrations/0032_registration_subjects.sql`（M2 先引入 `0031_admission_plugin_states`，最终编号以 `db:generate` 实际生成顺序为准），同步 Drizzle schema 与 `meta/`。

| 列 | 类型 | 约束 |
| --- | --- | --- |
| `id` | text | 主键，服务端生成 UUID |
| `account_id` | text | 可空；唯一。**不设外键**：`bind` 早于账号写入，非延迟外键会直接违例，且账号没有物理删除、级联无收益；一致性由 bind / confirm / release 顺序与过期接管保证 |
| `plugin_id` | text | 非空 |
| `plugin_version` | text | 非空；仅审计，不参与唯一键 |
| `subject_digest` | text | 非空，64 位小写 hex |
| `state` | text | `'pending'` / `'bound'`，CHECK 限定取值 |
| `expires_at` | bigint | 可空；非空表示占位窗口（建议 `created_at + 10 分钟`），`NULL` 表示已确认的长期占用 |
| `created_at` | bigint | 0 – 9007199254740991 |

- 唯一键 `(plugin_id, subject_digest)`，**不含 `plugin_version`**。
- CHECK：`state IN ('pending', 'bound')`；`state = 'bound'` 时 `account_id` 非空；`state = 'pending'` 时 `account_id` 必须为空；时间列范围与 `invitation-codes.ts` 的写法保持一致（CHECK 在 NULL 时视为通过，各分支必须显式排除 NULL）。

**占用时序**（claim → bind → insert → confirm，失败 release）：

- `claim` 唯一冲突时，若既有行 `expires_at` 非空且 `<= now`（占位窗口已过）则接管：把该行改写为 `id = 新 id`、`plugin_version = 当前版本`、`state = 'pending'`、`account_id = NULL`、`expires_at = now + ttlMs`、`created_at = now`；否则抛 `admission-already-used`。`pending` 与未确认的 `bound` 行都按这条规则回收。
- `bind` 把 `pending` 行改为 `bound` 并写入预先生成的 `account_id`，**保留 `expires_at`**：绑定早于账号写入，此刻账号还可能不存在。
- `confirm`（账号写入成功后）把 `expires_at` 置 `NULL`（`state` 保持 `'bound'`），占位转为长期占用；失败只记 error 日志并告警，不影响已创建的账号。
- `release` 删除本 grant 的 `pending` / `bound` 行（幂等；行已被过期接管时忽略），用于 `bind` 或 `insert` 失败回收。
- 进程在 `bind` 与 `insert` 之间崩溃会留下带窗口的 `bound` 行，窗口过期后可被接管，不会永久锁死该学号。
- 残余窗口：`insert` 成功但 `confirm` 未执行（进程崩溃或 `confirm` 抛错）时，该行同样在窗口过期后可被接管，同一学号可能被重复注册一次。这是放弃外键、换取「绑定先于写入」的已知代价，靠 `confirm` 失败的 error 日志与告警暴露。

**摘要算法**：`subject_digest = HMAC-SHA256(TICKTALE_VERIFICATION_SUBJECT_KEY, pluginId + '\0' + subject)` 的 hex，不含插件版本；身份语义变化须作为新插件 id 发布并显式处理既有占用。密钥缺失时插件照常装配，`admit` 直接返回 `admission-unavailable`（503），**不降级为明文或无盐摘要**。

## 五、注册表与装配

`packages/accounts/src/admission/registry.ts`（新增），与 `createCharacterRegistry`（`packages/characters/src/registry.ts:139`）同样的静态注册表风格：

```ts
export interface AdmissionRegistry {
  get(pluginId: string): AdmissionPlugin | undefined;
  list(): readonly AdmissionPlugin[];
}

export function createAdmissionRegistry(plugins: readonly AdmissionPlugin[]): AdmissionRegistry;
```

- 构造时校验 `descriptor.id` 格式与唯一性、`version` 非空、字段名唯一、`linkParam.field` 必须指向已声明字段；重复 id 直接抛错，在组合根就暴露。注册表本身保持静态，不承载启停状态。
- 装配位置：`apps/server/src/application/accounts/services.ts` 的 `createAccountServices`（与 `accounts`、`invitationCodes` 并列），由 `apps/server/src/infrastructure/account-container.ts` 的三条存储分支（memory / pglite / database）共用同一份插件列表。
- `createAccountServices` 同时注入 `AdmissionPluginStateRepository`，用注册表与状态仓库构造 `AdmissionSettings`（第八节），`AccountServices` 暴露 `admissions: AdmissionSettings`；`HttpDependencies` 已继承 `AccountServices`，因此 `auth.ts` / `register` 用 `resolve()`、`system.ts` 用 `effective()`、后台路由用 `list()` / `setEnabled()`，不需要另开端口。
- 环境变量（`apps/server/src/infrastructure/env.ts` 按现有 `readText` / `readInteger` / `readBoolean` 读取）：
  - `TICKTALE_REGISTRATION_PLUGINS`：逗号分隔的插件 id 白名单，**默认空 = 禁止注册**。未知 id 在启动时抛 `ConfigurationError`，避免拼错后静默关闭注册。白名单是后台启停的上界，后台不能加入未列出的插件。
  - `TICKTALE_VERIFICATION_SUBJECT_KEY`：subject 摘要密钥（USTC 插件用）；缺失时插件照常装配，`admit` 返回 `admission-unavailable`（503），不降级。
  - `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS`：出站最小间隔，默认 1000（进程内串行队列）。
  - `TICKTALE_ADMISSION_RATE_LIMIT` / `TICKTALE_ADMISSION_RATE_WINDOW_MS`：按 `${ip}:${pluginId}` 的准入限流，默认 10 次/分钟，复用 `createRateLimiter`；它与既有按 `ip:path` 的 `TICKTALE_AUTH_RATE_LIMIT`（默认 20）叠加，专门压制失败尝试与枚举。
- 装配 `open` 插件时启动日志打 warning（等于公开注册）；`open` 被后台重新启用时同样告警。
- `/api/config` 返回 `admissionPlugins: [{ id, title, fields, linkParam? }]`，**只含当前生效（白名单 ∩ 已启用）的插件描述**，不含配置与版本。`system.ts` 的 handler 因此要改为异步，并在 `handler.ts:44` 的调用处加 `await`。

## 六、三个内置插件

### 6.1 `invitation-code`（`packages/accounts/src/admission/plugins/invitation-code.ts`）

- 字段：`code`（必填，maxLength 64）；`linkParam = { param: 'code', field: 'code' }`，保持 `#register?code=` 邀请链接行为。
- `admit`：`deps.invitationCodes.consume(code)`（`invitations/invitation-code-service.ts:109-114`，无效/过期/用完抛 `invitation-invalid`）→ 捕获后返回 `rejected: { code: 'invitation-invalid' }`。
- `grant`：`bind` / `confirm` 空实现；`release` 调 `invitationCodes.release(code)`（`:116-118`）。保留现有「先校验后消耗、失败回滚」的语义与 `usedCount` 行为。

### 6.2 `open`（`packages/accounts/src/admission/plugins/open.ts`）

- `fields: []`，无 `linkParam`。
- `admit` 直接 `admitted`；`grant` 的 `bind` / `confirm` / `release` 均为空实现。
- 保护只剩图形验证码与注册限流，装配时必须告警（见第十一节）。

### 6.3 `ustc-qq-proof`（`apps/server/src/infrastructure/admission/ustc-qq-proof.ts`）

- **标识**：`id = 'ustc-qq-proof'`，`version` 从 `1.0.0` 起。
- **字段**（三项全部必填）：
  - `proofCode`（必填，numeric，maxLength 10）：证明码。
  - `qq`（必填，numeric，maxLength 12）：须与证明页展示的 QQ 号一致。
  - `studentId`（必填，maxLength 32）：须与证明页展示的学号一致。
- **请求**：`GET https://qq.ustc.life/p/${proofCode}/`，`redirect: 'manual'`，超时 5 秒，响应体上限 64 KiB，只接受 `text/html`。
  - `200` → 解析三行；
  - `302` 且 `location` 为 `/`（实测的「不存在或已过期」形态，带 flash cookie）→ `admission-invalid`，不跟随重定向；站点对「不存在」与「已过期」返回同一提示，不区分；
  - 其他 `location` 的 `302`（网关、维护跳转等）与其余状态码、超时、超限、解析不到三行 → `admission-unavailable`。
- **URL 构造**：`proofCode` 先过 `^\d{10}$`，格式不符直接返回 `admission-invalid` 且不发出站请求；通过后再拼进固定模板。**不接受用户提供的完整 URL**，从根上消除 SSRF 面。6 位码空间只有 10^6，在 1 req/s 出站节流下仍可被长期枚举，因此不接受；**实施前需实测确认「展示完整学号」是否一定生成 10 位码**，若站点允许 6 位码展示完整学号，则改为接受 6 位并对失败证明码计数加罚（见 M3）。
- **完整学号判定**：解析出的学号不得含 `*` 或任何非字母数字字符，且匹配 `^[A-Za-z]{0,4}\d{6,12}$`；否则 `admission-incomplete`。规范化方式：去首尾空白、统一大写前缀，作为 `subject`。站点同时接受教工号，但本插件只认学号形态，教工号一律 `admission-incomplete`；要支持教工号须另加插件（或作为新插件 id 发布）。
- **一致性**：用户填写的 `qq` 与 `studentId`（同样规范化后）与证明页不一致 → `admission-mismatch`。三项必填，缺任一项在 descriptor 校验阶段就是 `invalid-request`。
- **解析**：结构固定，用正则提取三行并对取值做长度与字符白名单校验，不引入 HTML 解析器。站点改版会表现为 `admission-unavailable`，配合日志告警暴露。
- **占用**：`claim` 是 `admit` 的最后一步，`grant.bind` 调 `subjects.bind`、`grant.confirm` 调 `subjects.confirm`、`grant.release` 调 `subjects.release`。
- **出站节流**：站点要求请求间隔 ≥ 1 秒。插件内维护单进程串行队列，最小间隔取 `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS`（默认 1000ms），排队上限 1（即最多等一个间隔），超限直接 `admission-rate-limited`；入站另有按 `${ip}:${pluginId}` 的准入限流（见第五节），两层叠加。多实例部署时各实例各自计数，与现有 `createRateLimiter` 的局限相同，需要网关或 Redis 层再协调。
- **不缓存**证明结果：证明码是 bearer 凭据且 7 天有效，缓存只会扩大泄露面。

## 七、协议、错误码与前端

**协议**（`packages/protocol/src/rest/auth.ts`）：

- `registerRequestSchema` 去掉 `invitationCode`，改为必填的 `admission: z.strictObject({ pluginId: z.string().regex(/^[a-z0-9][a-z0-9-]{1,63}$/), credentials: z.record(z.string(), z.string().max(256)) })`。
- 抽出 `admissionPluginDescriptorSchema`（`id` / `title` / `fields` / `linkParam?`），供 `/api/config` 与后台协议复用。
- `publicConfigSchema` 去掉 `registrationMode`，改为 `admissionPlugins: z.array(admissionPluginDescriptorSchema)`。
- `registrationModeSchema` 删除。

**后台协议**（`packages/protocol/src/rest/admin.ts`）：`admissionPluginStatusSchema`（descriptor + `version` + `enabled` + `updatedAt` + `updatedBy`）、`adminAdmissionPluginListResponseSchema`、`updateAdmissionPluginRequestSchema = z.strictObject({ enabled: z.boolean() })`、`adminAdmissionPluginResponseSchema`。详见第八节。

**错误码**（四处同步：accounts / protocol / communication 文案 / handler 状态映射）：

| 码 | HTTP | 文案要点 | 变化 |
| --- | --- | --- | --- |
| `registration-disabled` | 403 | 注册暂未开放 | 保留，语义改为「未启用任何准入插件」 |
| `invitation-invalid` | 400 | 邀请码无效、已过期或已用完 | 保留，由邀请码插件产生 |
| `invitation-required` | — | — | **删除**。引用点只有 `packages/protocol/src/errors.ts:9`、`packages/communication/src/errors.ts:15`、`routes/auth.ts:39-41` 与 `apps/server/test/accounts/auth.test.ts:887`，可一并清理 |
| `admission-invalid` | 400 | 凭据无效、不存在或已过期 | 新增 |
| `admission-incomplete` | 400 | 证明未展示完整学号，请重新生成 | 新增 |
| `admission-mismatch` | 400 | 填写的信息与证明不一致 | 新增 |
| `admission-plugin-not-found` | 400 | 该注册方式不存在或未启用 | 新增 |
| `admission-already-used` | 409 | 该学号已注册过账号 | 新增 |
| `admission-rate-limited` | 429 | 验证请求过于频繁，请稍后再试 | 新增 |
| `admission-unavailable` | 503 | 验证服务暂时不可用 | 新增 |

**前端**（`apps/web/src/features/account/AuthForms.tsx`）：

- 用 `/api/config` 的 `admissionPlugins` 驱动：`registrationOpen` / `invitationRequired` / `registrationAllowed` 三个派生量删除。
- 插件列表为空 → 显示「注册暂未开放，请联系管理员」。
- 插件数 > 1 → 渲染方式选择器；选中插件渲染其 `fields`（`open` 插件无字段）。插件数 = 1 → 直接渲染该插件字段。
- `#register?code=xxx`（`AccountLobby.tsx:44`）按 `linkParam` 预填并自动选中对应插件；邀请码只存在于客户端 hash，不会作为服务端可见的 URL 参数。
- 提交体改为 `{ username, email, displayName, password, admission: { pluginId, credentials }, captchaId, captcha }`。

**`registrationMode` / `invitationCode` 移除的受影响清单**（实现时逐项核对）：

- 服务端：`apps/server/src/infrastructure/env.ts:20,80,150-156`（字段与 `readRegistrationMode`）、`apps/server/src/interfaces/http/dependencies.ts:12`（`HttpConfig`）、`apps/server/src/interfaces/http/routes/system.ts:11`、`apps/server/src/interfaces/http/routes/auth.ts:29-46`、`apps/server/.env.example:13-16`。
- 协议与文案：`packages/protocol/src/rest/auth.ts:15-19,113-118`、`packages/protocol/src/errors.ts:9`、`packages/communication/src/errors.ts:5,15`。
- 前端：`apps/web/src/features/account/AuthForms.tsx:25,27,30,34,43,45-49,55-57,72,81`、`apps/web/src/features/account/remoteTransport.ts:77,84`、`apps/web/src/app/shell/AccountLobby.tsx:44,60,174`。
- 测试：`packages/protocol/test/schema.test.ts:39-40`、`apps/server/test/infrastructure/env.test.ts:18,39-41,94`、`apps/server/test/support/account-http-test-kit.ts:41`、`apps/server/test/infrastructure/pglite.test.ts:106`、`apps/server/test/accounts/auth.test.ts:61,870-920`、`apps/server/test/accounts/invitation-codes.test.ts:48,112-113,152`、`apps/server/test/accounts/ai-settings.test.ts:109`、`apps/server/test/transport/server.integration.test.ts:284`、`apps/web/test/account/{registration-codes,auth-notifications,account-flows}.test.tsx`、`apps/web/test/lobby/{auto-welcome,remote-account-entry,invitation-code-cleanup}.test.tsx`。
- 文档：`docs/guides/operations/Runtime.md:111,119,122`、`docs/reference/platform/CommunicationAndStorytellerDevelopment.md:28,32,36`、`apps/web/README.md:19`。

## 八、后台启停准入插件

后台不是插件市场，只是白名单之上的开关：`TICKTALE_REGISTRATION_PLUGINS` 决定「装了哪些插件」，管理后台决定「哪些当前参与准入」。运行期不加载、不替换插件实现，改白名单仍须重启。

### 8.1 语义

- **白名单是上界**。后台只能操作 `TICKTALE_REGISTRATION_PLUGINS` 里已装配的插件；对白名单外的 id 返回 400 `admission-plugin-not-found`，不提供「新增插件」。
- **默认启用**。没有状态行即视为启用；只有管理员显式禁用才会落一条状态。
- **生效集合 = 白名单 ∩ 已启用**。注册与 `GET /api/config` 都只看生效集合：
  - 生效集合为空（白名单为空或全部被禁用）→ 403 `registration-disabled`，验证码不被消耗。
  - 单个插件被禁用 → 视同不存在，注册返回 400 `admission-plugin-not-found`，不发出站请求、不占用 subject。
- **即时生效、请求期只读内存**。database / pglite 模式下状态行落库，但 `auth.ts` 与 `system.ts` 读的是进程内快照（`createCachedAdmissionPluginStateRepository`：首次读取加载一次，之后读内存，`setEnabled` 先写库再更新内存）；数据库只负责重启后恢复状态。首次加载失败按 500 处理且不缓存失败结果，下一次请求重试，不回退为全部启用。代价是多实例部署时各实例快照互不可见，切换需要网关或共享缓存层再协调。memory 模式为进程内状态，重启丢失。
- **只影响准入，不影响存量数据**。启停不改插件版本、不释放已确认的 subject 占用、不影响已注册账号；禁用插件已有的 `registration_subjects` 行原样保留。禁用 `invitation-code` 也不撤销已发出的邀请码，重新启用后继续可用。
- `open` 插件被重新启用时照旧打公开注册 warning；停用最后一个插件属于合法操作（等于临时关闭注册），前端二次确认但不拦截。

### 8.2 持久层

新增迁移 `packages/persistence/migrations/0031_admission_plugin_states.sql`（`0032_registration_subjects` 顺延，最终编号以 `db:generate` 为准），同步 Drizzle schema 与 `meta/`。

| 列 | 类型 | 约束 |
| --- | --- | --- |
| `plugin_id` | text | 主键，CHECK `^[a-z0-9][a-z0-9-]{1,63}$` |
| `disabled_at` | bigint | 可空；`NULL` = 启用，非空 = 禁用时间，0 – 9007199254740991 |
| `updated_at` | bigint | 非空，0 – 9007199254740991 |
| `updated_by` | text | 可空的管理员账号 id，仅审计，不设外键 |

- 只在第一次后台操作时插入或更新（upsert）；不存在状态行 = 启用。
- 读取时与注册表取交集：白名单里没有的状态行一律忽略；插件从白名单移除后再次加回，会沿用之前的禁用状态（fail-closed），需管理员手动启用。
- 端口 `AdmissionPluginStateRepository`（追加到 `packages/accounts/src/admission/ports.ts`）：

```ts
export interface AdmissionPluginState {
  readonly pluginId: string;
  readonly disabledAt: number | null;
  readonly updatedAt: number;
  readonly updatedBy: AccountId | null;
}

export interface AdmissionPluginStateRepository {
  list(): Promise<readonly AdmissionPluginState[]>;
  /** 按 plugin_id upsert；enabled = true 时写 disabled_at = NULL。 */
  set(pluginId: string, enabled: boolean, updatedBy: AccountId, now: number): Promise<AdmissionPluginState>;
}
```

- 适配器：`packages/persistence/src/memory/admission-plugin-state-repository.ts` 与 `packages/persistence/src/postgres/repositories/admission-plugin-state-repository.ts`；pglite 复用 postgres 实现。`account-container.ts` 三条分支各注入一个。

### 8.3 服务与装配

`packages/accounts/src/admission/settings.ts`（新增）包装静态注册表：

```ts
export interface AdmissionPluginStatus {
  readonly descriptor: AdmissionPluginDescriptor;
  readonly enabled: boolean;
  readonly updatedAt: number | null;
  readonly updatedBy: AccountId | null;
}

export interface AdmissionSettings {
  /** 白名单内全部插件与启停状态（后台列表用）。 */
  list(): Promise<readonly AdmissionPluginStatus[]>;
  /** 生效插件（白名单 ∩ 启用），供 /api/config 与注册判空。 */
  effective(): Promise<readonly AdmissionPlugin[]>;
  /** 白名单外或已禁用都返回 undefined。 */
  resolve(pluginId: string): Promise<AdmissionPlugin | undefined>;
  /** 白名单外抛 admission-plugin-not-found；重复设置幂等。 */
  setEnabled(pluginId: string, enabled: boolean, actorId: AccountId): Promise<AdmissionPluginStatus>;
}

export function createAdmissionSettings(deps: {
  registry: AdmissionRegistry;
  states: AdmissionPluginStateRepository;
  now: () => number;
}): AdmissionSettings;
```

- `createAccountServices` 增加插件列表与 `admissionPluginStateRepository` 参数，内部构造 registry 与 settings；`AccountServices.admissions` 的类型从 `AdmissionRegistry` 改为 `AdmissionSettings`。
- `register` 第 2 步、`auth.ts` 取插件改为 `await deps.admissions.resolve(...)`，判空改为 `await deps.admissions.effective()`。
- 读失败不降级：状态仓库抛错时请求按 500 处理，不回退成「全部启用」。

### 8.4 管理接口与协议

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/admission-plugins` | 返回白名单内全部插件与启停状态（含 `version`、`enabled`、`updatedAt`、`updatedBy` 与只读 `fields` / `linkParam`） |
| `PATCH` | `/api/admin/admission-plugins/:id` | body `{ "enabled": boolean }`，返回更新后的单条状态 |

- 全部走 `requireAdmin` → `guardRateLimitKey(limiter, \`admin:${actor.id}\`)` → `logAction(logger, actor.id, 'admission-plugin.enable' | 'admission-plugin.disable', pluginId)`，与 `admin.ts` 现有分支一致。
- `AdminHttpDeps`（`admin.ts:41-54`）显式列出各服务，需要补 `admissions: AdmissionSettings`；它与 `HttpDependencies` 同源，注入处不用另写适配。
- 路径 id 先过 `pathIdentifier`，再比对白名单；不在白名单返回 400 `admission-plugin-not-found`（沿用注册侧错误码，不新增错误码）。
- 协议加在 `packages/protocol/src/rest/admin.ts`；重复设置同一状态幂等返回 200。

### 8.5 管理端前端

- `AdminNavigation.tsx` 的「用户与权限」组加 `{ id: 'admission', label: '注册准入', Icon: ShieldCheck }`；`AdminPage.tsx:190` 的标签页渲染链补一个分支。
- 新增 `apps/web/src/features/admin/AdmissionPlugins.tsx`：读取列表，表格展示名称 / id / 版本 / 状态 / 最近修改与只读字段；每行「停用 / 启用」按钮，停用时弹确认框说明「该通道将立即从注册页消失；全部停用等于关闭注册」。白名单为空时显示「未配置准入插件（`TICKTALE_REGISTRATION_PLUGINS` 为空），当前注册关闭」。
- `remoteTransport.ts` 增加 `listAdmissionPlugins()` 与 `updateAdmissionPlugin(id, enabled)`。
- 注册页以 `/api/config` 为准：后台切换后，新打开的注册页立刻反映；不做进程内长缓存（若 shell 缓存了 config，需在切换后失效或每次进入注册页重新拉取）。

### 8.6 测试要点

- 单元：无状态行 = 启用、禁用后 `resolve` 返回 `undefined`、`effective` 过滤、非白名单 `setEnabled` 抛 `admission-plugin-not-found`、重复设置幂等。
- HTTP：非管理员 403；未知 id 400；切换后注册与 `/api/config` 立即变化且无需重启；禁用 `ustc-qq-proof` 后注册 400 且不触发出站；停用全部 → 403 `registration-disabled` 且验证码未消耗。
- 持久层：迁移可重复执行；pglite 同一 dataDir 重建 container 后状态仍在；memory 模式重启即恢复默认启用（文档写清）。
- 前端：后台标签页渲染与切换；停用最后一个插件的确认与空状态。
- 迁移与 HTTP 路由用例归入 `pnpm test:slow`。

## 九、分阶段实施

### M1 契约、注册表、内置插件与破坏性改造

- [x] `packages/accounts/src/admission/`：`ports.ts`（契约 + subject 端口）、`registry.ts`、`plugins/invitation-code.ts`、`plugins/open.ts`；在 `packages/accounts/src/index.ts` 导出（server 只从包入口消费）。
- [x] `RegistrationInput` / `AccountServiceDeps` / `register` 改造；descriptor 凭据校验；`releaseGrantQuietly` / `confirmQuietly`；`auth.ts` 去掉 `registrationMode` 分支。
- [x] 协议与错误码四处同步；`/api/config` 改为 `admissionPlugins`。
- [x] `env.ts` 移除 `TICKTALE_REGISTRATION_MODE`、新增插件白名单与限流配置；`HttpConfig` 去掉 `registrationMode`；`account-http-test-kit.ts` 夹具改为白名单。
- [x] `createAccountServices`（`apps/server/src/application/accounts/services.ts:58`）新增插件列表参数并在 `AccountServices` 暴露 `admissions`（M2 再把类型换成 `AdmissionSettings`），同步 `account-container.ts` 的三处调用（`:44`、`:83`、`:132`）。
- [x] 前端注册页按插件描述重写；清理 `invitation-required` 残留引用。
- [x] 测试：判定矩阵（无插件 403 / 未知插件 400 / 凭据字段不符 `invalid-request` / 邀请码成功与回滚 / open 直接通过 / 重名回滚邀请码）、绑定先于写入的顺序、`usedCount` 行为不变。

### M2 后台启停

- [x] 迁移 `0031_admission_plugin_states` + Drizzle schema；`AdmissionPluginStateRepository` 端口与内存 / PostgreSQL 适配器（pglite 复用），接入 `account-container.ts` 三条分支。
- [x] `settings.ts` 的 `AdmissionSettings`；`AccountServices.admissions` 改为它，`register` / `auth.ts` / `system.ts` 改走 `resolve` / `effective`，`/api/config` handler 改异步。
- [x] `admin.ts` 两条路由、`packages/protocol/src/rest/admin.ts` 协议、`logAction` 审计。
- [x] 后台「注册准入」标签页、`AdmissionPlugins.tsx` 与 `remoteTransport.ts` 封装。
- [x] 测试见 8.6；迁移与 HTTP 路由用例进慢层。

### M3 USTC 插件与 subject 占用

- [x] 迁移 `0032_registration_subjects` + Drizzle schema + 内存/PostgreSQL/PGlite 三套适配器与 `claim` / `bind` / `confirm` / `release`（含过期占位接管；**不建外键**）。
- [x] `ustc-qq-proof.ts`：请求、解析、完整学号判定、QQ/学号一致性、subject 占用、出站节流。
- [x] `admissionRateLimit` 装配；摘要密钥读取与缺失时的 503 行为。
- [x] 实测确认「展示完整学号」是否一定生成 10 位证明码；若不是，改为接受 6 位并对失败证明码计数加罚。**结论：站点 FAQ 只说「展示较详细 → 10 位」，无法在无科大账号的情况下实测完整学号是否必然 10 位；按产品决策只接受 10 位码，不实现 6 位回退分支。**
- [x] 测试：fixture HTML（**脱敏后的真实页面样本**）+ stub fetch，**不写真实外网调用**；覆盖 200/302（`location: /` 与其他 `location`）/超时/超限/掩码/教工号/不一致/节流/重复学号 409/并发只有一个成功/过期 `bound` 行可被接管。

### M4 文档与验收

- [x] `docs/guides/operations/` 补「启用注册准入插件」操作说明（白名单、密钥、关闭方式、破坏性变更的 env 迁移）；写清后台启停的范围（只能操作白名单内插件）、持久化差异（memory 模式重启恢复）与「全部停用 = 关闭注册」。`docs/reference/` 补插件契约与启停接口出处。
- [x] 补验收记录到 `docs/records/validation/`。

## 十、验收

- `TICKTALE_REGISTRATION_PLUGINS` 为空时注册一律 403，验证码不被消耗；未知插件 id 返回 400。
- 启用 `invitation-code` 后邀请码注册行为与现在一致：有效码成功、无效/过期/用完返回 `invitation-invalid`、注册失败回滚 `usedCount`、`#register?code=` 链接可用。
- 启用 `open` 后无凭据即可注册，且启动日志有公开注册告警。
- 启用 `ustc-qq-proof` 后：证明码、QQ 号、学号三项都填写且与证明页一致才可注册；缺任一项返回 `invalid-request`；掩码学号或教工号返回 `admission-incomplete`；6 位证明码返回 `admission-invalid` 且不发出站请求；不存在/过期证明码返回 `admission-invalid`（对应站点 `302` + `location: /`），其他 `location` 的 `302` 返回 `admission-unavailable`；QQ 或学号不符返回 `admission-mismatch`；同一学号第二次注册 409，并发只有一个成功。
- 证明码、QQ 号、明文学号不出现在数据库、响应体与日志中；库中只有 `subject_digest`。
- 上游超时或返回非预期内容时返回 503，不暴露上游细节；出站请求间隔 ≥ 1 秒，超限返回 429。
- 缺少 `TICKTALE_VERIFICATION_SUBJECT_KEY` 时 `ustc-qq-proof` 仍装配但一律返回 503 `admission-unavailable`，不降级为明文或无盐摘要存储。
- 账号写入失败时邀请码与 subject 都被回收，库中不残留指向不存在账号的 `bound` 行；账号写入成功后 `expires_at` 为 `NULL`；进程崩溃留下的带窗口 `bound` 行在窗口过期后可被接管（注入时钟验证）。
- 只有管理员能启停：非管理员访问 `/api/admin/admission-plugins` 返回 403；白名单外 id 返回 400 `admission-plugin-not-found`。
- 后台停用 `ustc-qq-proof` 后无需重启，注册与 `/api/config` 立即不再提供它（注册返回 400 `admission-plugin-not-found`，不发出站请求）；重新启用后恢复。
- 停用白名单内最后一个插件后注册返回 403 `registration-disabled`，验证码不被消耗；重新启用任一插件即恢复。
- 启停状态在 pglite / database 重启后保留；memory 模式重启恢复默认启用（已写入运维文档）。
- 插件从 `TICKTALE_REGISTRATION_PLUGINS` 移除后再加回，沿用此前的禁用状态，必须管理员手动启用才会参与准入。
- `pnpm typecheck`、`pnpm test:fast` 通过；新增迁移与 HTTP 路由相关用例归入慢层（`pnpm test:slow`）。

## 十一、风险与边界

- **这是破坏性变更**。`TICKTALE_REGISTRATION_MODE`、`HttpConfig.registrationMode`、`/api/config` 的 `registrationMode`、注册请求体的 `invitationCode` 全部移除。部署必须把 `TICKTALE_REGISTRATION_MODE=invite` 改成 `TICKTALE_REGISTRATION_PLUGINS=invitation-code`；`TICKTALE_REGISTRATION_MODE=disabled` 但仍通过邀请链接放人注册的部署同样要设 `invitation-code`，否则白名单为空会连邀请码通道一起关闭。前端与测试同步改造。按仓库约定不做兼容层，迁移步骤写进运维文档。
- **`open` 插件等于公开注册**，保护只剩图形验证码与注册限流。误配 `TICKTALE_REGISTRATION_PLUGINS=open` 会让全站开放注册，因此白名单解析必须严格（未知 id 直接启动失败），装配 `open` 时必须告警。
- **后台启停不是热加载**。后台只能在已装配的白名单内切换开关，改 `TICKTALE_REGISTRATION_PLUGINS` 仍需重启；不要在文案里暗示可以在线上新装插件。
- **禁用视同不存在**。只要还有其他启用插件，被禁用插件的请求返回 400 `admission-plugin-not-found` 而不是 403；只有生效集合为空才返回 `registration-disabled`。
- **启停状态依赖数据库持久化**。database / pglite 模式下状态行落库、请求期读进程内快照；快照加载失败按 500 处理，不回退为全部启用，避免把注册误开。memory 模式的状态只在进程内、重启丢失。两种模式都是单进程视图，多实例部署需要网关或共享缓存层再协调。
- **白名单变更与状态残留**。被移出白名单的状态行保留不清理；重新加回会继承旧禁用状态（fail-closed），需要管理员手动启用。
- **关闭最后一个插件等于关闭注册**。这是允许的操作，但必须在确认框里讲清楚，避免误以为只是「暂停某个通道」。
- **证明码可被盗用，这是站点的固有属性**。站点不验证 QQ，证明页又同时展示学号与 QQ，要求用户复述任一项都只是「证明看过页面」，不能防转发。本方案的缓解手段是：只接受完整学号、一学号一账号、三项凭据全部复述、保留审计线索（插件 id、结果、时间、subject 摘要）、可用白名单随时关闭整条通道。**不要在对外文案里把它描述成强身份验证。**
- **6 位证明码可枚举**。10^6 空间在 1 req/s 下仍可被长期扫描，扫到有效码即可抢先注册；因此只接受 10 位码，实测例外与处置见 6.3。
- **任意 302 的归类**。只有 `location: /` 判为 `admission-invalid`，其余归 `admission-unavailable`，避免网关或维护跳转被误报。
- **教工号不在支持范围**。教工号会被学号形态正则判为 `admission-incomplete`，这是有意为之。
- **外部依赖与站点改版**。改版会表现为 `admission-unavailable`；需日志告警，可先在后台停用该插件，必要时再从白名单移除（需重启）。
- **摘要密钥不可轮换**。更换即让全部学号占用失效、允许重复注册，操作前须显式确认。
- **单进程限流与节流**。多实例部署需网关或 Redis 层再协调，否则各实例独立计数、注册高峰会直接 429。
- **停用账号不释放占用**。`registration_subjects` 不设外键，占用只能由 `release` 或占位窗口过期回收，停用账号的学号仍被占用。
- **占位行残留**。进程在 `claim` 与 `release` 之间崩溃会留下 10 分钟的占位，期间该学号注册返回 409；窗口过期后可被接管，这是可接受的代价，但要在运维文档里说明。
- **一致性由应用层保证**。去掉外键后，`registration_subjects.account_id` 与 `accounts.id` 的对应关系只靠 bind / confirm / release 顺序维护；`insert` 成功但 `confirm` 未执行时，该学号可能在窗口过期后被重复注册一次，必须靠 `confirm` 失败的 error 日志与告警兜住。
- **插件版本不参与身份**。递增 `plugin_version` 不会重置占用；身份语义变化须发布新插件 id 并显式处理既有占用，否则与「一学号一账号」冲突。
- **绑定顺序依赖预生成 accountId**。`grant.bind(accountId)` 早于 `repository.insert`，因此 `AccountServiceDeps.accountId()` 必须在 insert 之前调用且全局唯一（现状已满足；撞 id 属于生成器故障，`insert` 会抛错并触发 release）。
- **证明码不得进入本站 URL**。验证凭据只走 POST 请求体，避免进入浏览器历史、Referer 与访问日志；对上游站点只允许出现在固定模板路径中。

## 十二、后续可选

- 第四个准入插件（例如邮箱验证或其他学校），用于持续验证契约的可插拔性。
- 验证审计日志的查询入口（只展示摘要与时间）。
- 插件级失败率与健康观察。

## 执行记录

- 2026-12-10：建立计划。实测 `qq.ustc.life` 有效码返回 200 + 固定三行 HTML、无效码返回 302 + flash 提示；确认「完整学号」= 证明页学号无掩码；确认现有注册准入判定分散在 env、`auth.ts` 与 `account-service.ts` 三处，需要收敛；确定契约在 accounts、实现在 server 的分层。
- 2026-12-10：去掉运行时热更新。插件随构建发布、启动时按环境变量静态装配，不做运行期加载或替换。
- 2026-12-10：范围扩大为「注册准入全部插件化」。邀请码与公开注册各自成为插件，`TICKTALE_REGISTRATION_MODE` 移除，白名单为空即禁止注册；插件通过 `grant`（bind/release）自行管理资源生命周期，绑定先于账号写入以避免孤儿账号；原五条待决策按推荐定稿。
- 2026-12-10：复核后修订。`registration_subjects` 去掉外键（非延迟外键与「绑定先于写入」冲突），`grant` 增加 `confirm()`，占位窗口对未确认的 `bound` 行同样有效，避免崩溃后永久锁死学号；凭据字段按 descriptor 在调用插件前统一校验；USTC 插件改为证明码、QQ 号、学号三项必填，只接受 10 位证明码，`302` 只在 `location: /` 时判为无效，明确不支持教工号；补全 `registrationMode` / `invitationCode` 的受影响清单与行号。
- 2026-12-10：审查后修订。版本号移出摘要与唯一键，`plugin_version` 仅作审计；`claim` 明确接管时复位 `state` / `account_id` 并定义 `release`；补充 `AccountServices` 暴露注册表、准入限流分层、密钥缺失统一为 503 装配行为；补 `disabled` + 邀请链接的迁移；修正行号与措辞。
- 2026-12-10：补充后台启停。`TICKTALE_REGISTRATION_PLUGINS` 仍是装配上界，管理员只可在后台对白名单内插件启用/禁用；新增 `admission_plugin_states` 表（默认启用、禁用即移出生效集合）、`AdmissionSettings` 包装静态注册表、两条 `/api/admin/admission-plugins` 接口与后台「注册准入」标签页。启停不加载新插件、不改插件版本、不释放 subject 占用；状态读失败不回退为全部启用。M2 改为后台启停，USTC 顺延为 M3，文档为 M4。
- 2026-12-10：M2 实现完成。`admission_plugin_states` 表与迁移（drizzle 生成名 `0031_heavy_longshot.sql`）、内存 / PostgreSQL 状态仓库（pglite 复用）、`AdmissionSettings`（`list` / `effective` / `resolve` / `setEnabled`，读失败不降级）、两条 `/api/admin/admission-plugins` 接口与后台「注册准入」标签页落地。`AccountServiceDeps.admissions` 与 `AccountServices.admissions` 统一为 `AdmissionSettings`，`register` / `auth.ts` / `system.ts` 改走 `resolve` / `effective`。实现取舍：`setEnabled` 始终 upsert（重复设置只刷新审计列，不短路写入）；后台重新启用 `open` 的告警按「PATCH 写 `enabled: true` 且 id 为 `open`」触发，幂等重复启用会再告警一次。
- 2026-12-11：审查后修订。状态读取改为「请求期只读内存、数据库只负责重启后恢复」：`createCachedAdmissionPluginStateRepository` 装饰 PostgreSQL / pglite 仓库，首次读取加载一次、之后读进程内快照，`setEnabled` 先落库再更新内存，写失败时内存不领先于数据库；加载失败不缓存、下次请求重试，不回退为全部启用。多实例快照互不可见的代价写进风险清单。注册路由改为只读一次状态表（在 `effective()` 结果里按 id 查找），registry 补 version 长度与插件数量上界以对齐协议，内存仓库补齐与 CHECK 等价的入参校验，后台「启用」也走确认弹窗并对 `open` 额外提示公开注册。
- 2026-12-11：M3 实现完成。持久层：迁移 `0032_dazzling_leper_queen.sql`（`registration_subjects`，唯一键 `(plugin_id, subject_digest)` 不含版本，`account_id` 唯一且**无外键**，state/account_id 互斥 CHECK，另加 `plugin_id` 与 `subject_digest` 格式 CHECK 与内存实现等价），内存 / PostgreSQL 仓库（pglite 复用）；`claim` 用单条 upsert + 过期窗口 WHERE 条件实现原子占用与接管，无返回行即 `admission-already-used`；`bind` 对「已绑到别的账号」同样抛 `admission-already-used`，`confirm` 只清 `bound` 行的窗口（避免把 pending 行锁成永久占用），内存 `bind` 额外校验 `account_id` 唯一。插件：`apps/server/src/infrastructure/admission/ustc-qq-proof.ts` 与 `subject-digest.ts`，顺序为「缺摘要 503 → 10 位码格式 → 出站节流 → 请求 → 解析 → 完整学号 → 一致性 → `claim` 最后」；`302` 仅 `location: /` 判 `admission-invalid`，上游 `429` 判 `admission-rate-limited`，解析到的证明码须与请求一致、页面 QQ 须为 5–12 位数字，否则一律 `admission-unavailable`。装配：`assembled` 始终包含 USTC 插件（白名单拼错仍启动失败），三条存储分支各注入对应 subject 仓库；env 新增 `TICKTALE_VERIFICATION_SUBJECT_KEY` 与 `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS`（下限 1000），`.env.example` 写明密钥不可轮换。实现取舍：出站节流用 `Date.now()`（夹具时钟无法推进），等待位 1 个且按实际出站时刻推算下一个可用时刻；页面取值只做长度与控制字符校验，掩码与教工号留给完整学号判定，避免教工号被误判成不可用；`claim` 之后仅剩的日志包 try/catch，宿主 logger 抛错不会留下占位行。测试：持久层 44 项（内存 + pglite 双跑）、插件单元 40 项、HTTP 11 项、env 40 项全过，typecheck 通过。
- 2026-12-11：M3 遗留项。①「完整学号是否必然 10 位码」无法在无科大账号的情况下实测，按产品决策只接受 10 位；若日后实测发现 6 位码也能展示完整学号，需按 6.3 的例外分支补 6 位接受与失败加罚。②多实例部署下出站节流与准入限流各自计数，需在 M4 运维文档写明。③`apps/server/test/transport/server.integration.test.ts` 现有 14 项失败（`payload.script.roles` 超过协议 `max(100)`），在不含 M3 改动的基线上同样复现，与本次改动无关。
- 2026-12-11：M3 审查修复。①`createSubjectDigest` 先 `Buffer.from(key, 'base64')` 解码再作 HMAC 密钥（此前直接拿 base64 文本，带/不带填充的同一密钥会算出不同摘要，等同静默轮换），补 golden 向量锚定解码与分隔符。②`invalid-configuration` 加入协议 `apiErrorCodeSchema` 并映射 500（此前被 `publicError` 降级成 `internal-error`，丢失原因），仍按 error 记日志。③`registration_subjects_state_account` CHECK 收紧为「pending 必须带 `expires_at`」（schema / 迁移 SQL / snapshot 三处同步），杜绝无法被接管的僵尸行。④`bind` 的 SQLSTATE 23505 只在约束名为 `registration_subjects_account_id_unique` 时转 `admission-already-used`，其他唯一冲突原样抛出。⑤`claim` 要求 `ttlMs` 为正整数。⑥账号注册把 `accountId()` 与账号构造（含时钟读取）纳入 release 守卫，异常不再留下整段 TTL 的孤儿占位。⑦测试补齐：各拒绝路径断言 `claim` 未被调用、出站用例断言 `redirect: 'manual'` 等方法参数、已绑窗口内绑到别的账号 / `ttl` 非法 / `release` 已绑未确认行等持久层用例。
- 2026-12-11：M4 实现完成。新增 `docs/guides/operations/RegistrationAdmission.md`（白名单与生效集合、快速启用、旧 `TICKTALE_REGISTRATION_MODE` 迁移表、三个内置插件、密钥与限流变量、三种关闭方式、启停持久化差异、多实例与排障）与 `docs/reference/platform/RegistrationAdmission.md`（契约端口、注册流程、HTTP / 后台协议、错误码、两张表、内置插件与装配出处）；同步更新 `Runtime.md`、`CommunicationAndStorytellerDevelopment.md`、`apps/web/README.md` 与三处文档索引。验收记录 `docs/records/validation/accounts/registration-admission-20261211.md`：typecheck 通过，账号包 218 项、服务端准入相关 145 项（1 跳过）、持久层 253 项（1 跳过）、前端准入相关 18 项全过。已记录与本次无关的基线失败：llm 2 项规则知识断言、服务端 fast 13 项 AI / 说书人 / 房间用例、Web fast 43 项游戏 / 大厅 / 剧本 / 好友用例；并修正 `registration-information-regression.test.ts` 中字符串冒充 `RegistrationOption` 的既有类型错误。
- 2026-12-11：M5 注册准入面板内的插件管理页。入口直接放在后台面板内部（`class="admin-body panel"`）：新增 `apps/web/src/features/admin/AdmissionPanel.tsx`，登记表把插件 id 映射到插件自己返回的管理组件（目前只有 `invitation-code` → `InvitationCodes`）；`AdmissionPlugins` 增加可选 `manage?: { ids; onOpen(pluginId) }`，只有登记了的插件行才渲染「管理」按钮，点击后在同一个面板内渲染该组件，「返回注册准入」回到插件列表，面板内切换不写哈希。后台导航删除「邀请注册」标签，`AdminPage` 的 admission 分支改为渲染 `AdmissionPanel`。此前先做过一版独立页面（`#admission` 页面、账号菜单「注册准入」入口、`/api/config` 新增必填 `admissionConfigured` 装配信号）并已整体回退：入口位置不对，且为它新增的协议必填字段没有其他读取方。关键取舍：①管理页只在面板内切换，不开独立页面、不加哈希深链，刷新或切到其他标签后回到插件列表；②登记表决定入口，没登记管理页的插件行不给「管理」；③按仓库约定不做兼容层，旧 `#admin/invitations` 深链**不兼容**，打开后回落后台的账号管理。测试：邀请码管理用例改为经「注册准入」标签页再点「管理」进入，`page-state-refresh` 的邀请码分页用例同步走面板内入口，新增面板内打开与返回用例。文档同步 `docs/guides/operations/RegistrationAdmission.md`、`docs/reference/platform/RegistrationAdmission.md`、`apps/web/README.md`、`docs/guides/operations/Runtime.md` 与 `docs/design/platform/ProjectStructure.md`，验收记录见 `docs/records/validation/accounts/registration-admission-panel-20261211.md`。
