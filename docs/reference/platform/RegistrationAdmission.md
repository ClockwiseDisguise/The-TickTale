# 注册准入插件契约与启停接口

更新于 2026-12-11。本文记录「谁能注册」的插件契约、注册流程、HTTP 接口与持久化出处。操作步骤（白名单、密钥、关闭注册、旧配置迁移）见[启用注册准入插件](../../guides/operations/RegistrationAdmission.md)。

## 分层与源码入口

契约、注册表与内置的邀请码 / 公开插件在 `@ticktale/accounts`，不碰网络；需要出站请求的 USTC 插件在服务端基础设施层；启停状态与学号占用的仓库实现落在 `@ticktale/persistence`。

| 要查的内容 | 源码入口 |
| --- | --- |
| 插件、grant、subject 与状态仓库端口 | `packages/accounts/src/admission/ports.ts` |
| 静态注册表（构造期校验 id、版本、字段、linkParam） | `packages/accounts/src/admission/registry.ts` |
| 白名单 ∩ 启用的设置层 | `packages/accounts/src/admission/settings.ts` |
| 内置邀请码 / 公开注册插件 | `packages/accounts/src/admission/plugins/invitation-code.ts` · `plugins/open.ts` |
| USTC 学号验证插件 | `apps/server/src/infrastructure/admission/ustc-qq-proof.ts` |
| subject 摘要（HMAC-SHA256） | `apps/server/src/infrastructure/admission/subject-digest.ts` |
| 注册用例（校验、admit、bind、insert、confirm / release） | `packages/accounts/src/account-service.ts` 的 `register` |
| 注册 HTTP 路由与准入限流 | `apps/server/src/interfaces/http/routes/auth.ts` |
| `/api/config` | `apps/server/src/interfaces/http/routes/system.ts` |
| 后台启停接口 | `apps/server/src/interfaces/http/routes/admin.ts` |
| 后台注册准入面板（列表、管理入口与插件管理页） | `apps/web/src/features/admin/AdmissionPanel.tsx` · `AdmissionPlugins.tsx` · `InvitationCodes.tsx` |
| 协议 | `packages/protocol/src/rest/auth.ts` · `rest/admin.ts` |
| 启停状态与 subject 的 Drizzle schema | `packages/persistence/src/postgres/schema/admission-plugin-states.ts` · `registration-subjects.ts` |
| 内存 / PostgreSQL 仓库（pglite 复用 PostgreSQL） | `packages/persistence/src/memory/` · `packages/persistence/src/postgres/repositories/` |
| 组合根装配 | `apps/server/src/application/accounts/services.ts` · `apps/server/src/infrastructure/account-container.ts` |

## 插件契约

```ts
export interface AdmissionPlugin {
  readonly descriptor: AdmissionPluginDescriptor;
  admit(request: AdmissionRequest, context: AdmissionContext): Promise<AdmissionOutcome>;
}

export interface AdmissionPluginDescriptor {
  readonly id: string;          // ^[a-z0-9][a-z0-9-]{1,63}$
  readonly version: string;     // 仅审计，不参与 subject 唯一键
  readonly title: string;
  readonly fields: readonly AdmissionField[]; // 空数组表示无需凭据
  readonly linkParam?: { readonly param: string; readonly field: string };
}

export interface AdmissionField {
  readonly name: string;
  readonly label: string;
  readonly hint?: string;
  readonly required: boolean;
  readonly maxLength: number;
  readonly inputMode?: 'text' | 'numeric';
}

export interface AdmissionRequest {
  readonly pluginId: string;
  readonly credentials: Readonly<Record<string, string>>;
}

export interface AdmissionOutcome =
  | { readonly status: 'admitted'; readonly grant: AdmissionGrant }
  | { readonly status: 'rejected'; readonly code: AdmissionRejectionCode };

export interface AdmissionGrant {
  bind(accountId: AccountId): Promise<void>; // 账号写入前
  confirm(): Promise<void>;                  // 账号写入成功后转长期占用
  release(): Promise<void>;                  // 写入失败回收
}
```

`AdmissionRejectionCode`：`invitation-invalid`、`admission-invalid`、`admission-incomplete`、`admission-mismatch`、`admission-already-used`、`admission-rate-limited`、`admission-unavailable`。

约定：

- 插件不接收 HTTP 对象或账号资料，也不直接写账号表。审计只记录插件 id、结果、时间与 subject 摘要。
- `credentials` 的键集合与长度在调用插件前由 `register` 按 `descriptor.fields` 校验：未知键、缺必填、超 `maxLength` 都是 `invalid-request`。
- 需要「一人一身份」的插件在构造时注入 `RegistrationSubjectRepository` 与 `SubjectDigest`；`claim` 必须是 `admit` 的最后一步。
- 插件配置在构造时注入，不读数据库。

### subject 占用与摘要

```ts
export interface RegistrationSubjectRepository {
  claim(pluginId: string, pluginVersion: string, digest: string, now: number, ttlMs: number): Promise<{ id: string }>;
  bind(id: string, accountId: AccountId, now: number): Promise<void>;
  confirm(id: string): Promise<void>;
  release(id: string): Promise<void>;
}

export interface SubjectDigest {
  compute(pluginId: string, subject: string): string;
}
```

- 摘要为 `HMAC-SHA256(key, pluginId + '\0' + subject)` 的小写 hex，**不含插件版本**。密钥缺失时 USTC 插件照常装配，但 `admit` 返回 `admission-unavailable`，不降级为明文或无盐摘要。
- 唯一键是 `(plugin_id, subject_digest)`；`plugin_version` 只作审计。身份语义变化应发布新插件 id，而不是递增版本。
- `claim` 冲突时，若既有行占位窗口 `expires_at <= now` 则接管（改写 id、版本、`state='pending'`、清空 `account_id`、刷新窗口）；否则 `admission-already-used`。
- `bind` 早于账号写入，保留占位窗口；`confirm` 在账号写入成功后把 `expires_at` 置 `NULL`；`release` 删除尚未确认的行。进程在 `bind` 与 `insert` 之间崩溃留下的带窗口 `bound` 行可在窗口过期后被接管。

## 注册流程

`POST /api/auth/register` 先按 `ip:path` 限流，再执行以下步骤。

1. 路由读取一次生效集合 `effective()`。为空 → `403 registration-disabled`（仍先拒绝未知字段，不消耗验证码或准入资源）。
2. 协议解析请求体；`pluginId` 不在生效集合 → `400 admission-plugin-not-found`。
3. 按 `${ip}:${pluginId}` 消耗准入限流。
4. 图形验证码开启时校验并消耗挑战。关闭时跳过此步。
5. `accounts.register`：规范化用户名 / 邮箱 / 昵称、校验密码并散列 → `admissions.resolve(pluginId)` → 按 `descriptor.fields` 校验凭据 → `plugin.admit()`。
6. `admitted` 后预生成 `accountId`，`grant.bind(accountId)`，再 `repository.insert` 原子判重。
7. 绑定、插入或重名失败 → `grant.release()` 后上抛；插入成功 → `grant.confirm()`，失败只记 error 日志告警（账号已创建，不能回滚）。
8. 成功返回账号资料，不自动登录。

请求体形状：

```ts
{
  username, email, displayName, password,
  admission: { pluginId: string, credentials: Record<string, string> },
  captchaId, captcha // 仅开启图形验证码时必填
}
```

`GET /api/config` 返回图形验证码开关和当前生效插件的描述。

```ts
{ captchaEnabled: boolean, admissionPlugins: [{ id, title, fields, linkParam? }] }
```

插件描述只包含 `id` / `title` / `fields` / `linkParam`，不含版本、启停状态或配置。`#register?code=…` 由前端按 `linkParam` 预填并自动选中对应插件。

`captchaEnabled` 同时控制登录和注册，默认开启。关闭时 `GET /api/auth/captcha` 返回 `{ "enabled": false }`，不签发挑战。两条提交路由都以服务端当前设置为准。重新开启后，未提交验证码的请求返回 `400 captcha-invalid`。

## 后台启停接口

| 方法 | 路径 | 说明 |
| --- | --- | --- |
| `GET` | `/api/admin/admission-plugins` | 返回 `captchaEnabled` 和 `plugins`。插件列表包含白名单内全部插件的描述、`version`、`enabled`、`updatedAt`、`updatedBy` 和用于展示昵称的 `updatedByProfile`。 |
| `PATCH` | `/api/admin/captcha` | 请求和响应均为 `{ "enabled": boolean }`，与插件白名单独立。 |
| `PATCH` | `/api/admin/admission-plugins/:id` | 请求体 `{ "enabled": boolean }`，返回更新后的单条状态；重复设置幂等返回 200。 |

- 所有接口均要求管理员并按 `admin:${actor.id}` 限流。修改操作记录 `captcha.enable` / `captcha.disable` 或 `admission-plugin.enable` / `admission-plugin.disable`。
- 路径 id 不在白名单（或格式非法）返回 `400 admission-plugin-not-found`。
- 默认启用：没有状态行即启用。后台只能操作白名单内插件，不能安装新插件。
- 重新启用 `open` 会再次打公开注册 warning。
- 前端在「后台管理 → 注册准入」标签页（`apps/web/src/features/admin/AdmissionPlugins.tsx`）调用上述接口。
- 插件管理页不开独立页面：`AdmissionPanel.tsx` 在同一个 `admin-body panel` 内切换插件列表与插件自己的管理组件，登记表决定哪些插件行给出「管理」入口；目前只登记了 `invitation-code`（`InvitationCodes.tsx`）。

## 错误码

| 码 | HTTP | 来源 / 含义 |
| --- | --- | --- |
| `registration-disabled` | 403 | 生效集合为空。 |
| `invitation-invalid` | 400 | 邀请码无效、已过期或已用完。 |
| `admission-invalid` | 400 | 凭据无效、不存在或已过期（含 6 位证明码、`302 location: /`）。 |
| `admission-incomplete` | 400 | 凭据不足以证明完整身份（掩码学号、教工号）。 |
| `admission-mismatch` | 400 | 填写信息与证明页不一致。 |
| `admission-plugin-not-found` | 400 | 插件不在白名单或已被后台禁用。 |
| `admission-already-used` | 409 | 该学号已被占用。 |
| `admission-rate-limited` | 429 | 入站限流、出站排队超限或上游限流。 |
| `admission-unavailable` | 503 | 依赖不可用、超时、非预期响应，或缺摘要密钥。 |
| `invalid-request` | 400 | 请求体或凭据字段不符合 descriptor。 |

四处需同步：`packages/accounts/src/errors.ts`、`packages/protocol/src/errors.ts`、`packages/communication/src/errors.ts`、`apps/server/src/interfaces/http/handler.ts`。

## 数据模型

### `admission_plugin_states`（迁移 `0031_heavy_longshot.sql`）

| 列 | 类型 | 约束 |
| --- | --- | --- |
| `plugin_id` | text | 主键，CHECK `^[a-z0-9][a-z0-9-]{1,63}$` |
| `disabled_at` | bigint | 可空；`NULL` = 启用，非空 = 禁用时间 |
| `updated_at` | bigint | 非空 |
| `updated_by` | text | 可空的管理员账号 id，仅审计，不设外键 |

读取时与注册表取交集：白名单外的状态行被忽略；插件移出白名单再加回会沿用旧禁用状态。

### `registration_subjects`（迁移 `0032_dazzling_leper_queen.sql`）

| 列 | 类型 | 约束 |
| --- | --- | --- |
| `id` | text | 主键，服务端生成 |
| `account_id` | text | 可空，唯一；**不设外键**（`bind` 早于账号写入） |
| `plugin_id` | text | 非空，格式 CHECK |
| `plugin_version` | text | 非空，仅审计 |
| `subject_digest` | text | 非空，64 位小写 hex CHECK |
| `state` | text | `'pending'` / `'bound'`，CHECK |
| `expires_at` | bigint | 可空；非空表示占位窗口（默认 10 分钟），`NULL` 表示长期占用 |
| `created_at` | bigint | 非空，0 – 9007199254740991 |

- 唯一键 `(plugin_id, subject_digest)`。
- CHECK：`state='bound'` 时 `account_id` 非空；`state='pending'` 时 `account_id` 为空且必须带 `expires_at`。
- 停用账号不释放占用。一致性由 bind / confirm / release 顺序与占位窗口接管保证，不依赖外键。

### 启停状态读取

database / pglite 使用 `createCachedAdmissionPluginStateRepository` 包装 PostgreSQL 仓库：首次读取加载一次，请求期只读进程内快照；`setEnabled` 先写库再更新内存。加载失败按 500 处理且不缓存，下次请求重试，不回退为全部启用。memory 模式使用进程内仓库，重启恢复默认启用。多实例部署时各实例快照互不可见。

## 内置插件

| id | 版本 | 字段 | linkParam | 说明 |
| --- | --- | --- | --- | --- |
| `invitation-code` | 1.0.0 | `code`（必填，≤64） | `code` → `code` | 消耗邀请码，失败由 grant.release 归还。 |
| `open` | 1.0.0 | 无 | — | 无凭据直接通过；装配与重新启用时告警。 |
| `ustc-qq-proof` | 1.0.0 | `proofCode`（10 位数字）、`qq`（5–12 位数字）、`studentId`（学号形态） | — | 请求 `https://qq.ustc.life/p/{proofCode}/`，`redirect: 'manual'`，5 秒超时，64 KiB 上限，仅接受 `text/html`。 |

USTC 插件顺序：缺摘要密钥 503 → 证明码必须 `^\d{10}$`（否则 `admission-invalid` 且不出站）→ 出站节流 → 请求 → 解析三行 → 完整学号判定（`^[A-Za-z]{0,4}\d{6,12}$`，含掩码或教工号则 `admission-incomplete`）→ QQ / 学号一致性（`admission-mismatch`）→ `claim` 最后。上游 `429` 映射 `admission-rate-limited`；`302` 只在 `location: /` 时映射 `admission-invalid`，其余状态与跳转映射 `admission-unavailable`。证明码、QQ、学号不进入日志、数据库或本站 URL。

## 环境变量

| 变量 | 默认 | 用途 |
| --- | --- | --- |
| `TICKTALE_REGISTRATION_PLUGINS` | 空 | 插件 id 白名单；为空即禁止注册，未知 id 启动失败。 |
| `TICKTALE_VERIFICATION_SUBJECT_KEY` | 未设置 | 32 字节 base64 的 subject 摘要密钥；缺失时 USTC 通道一律 503。 |
| `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS` | `1000` | 出站最小间隔，下限 1000。 |
| `TICKTALE_ADMISSION_RATE_LIMIT` | `10` | 按 `${ip}:${pluginId}` 的次数上限。 |
| `TICKTALE_ADMISSION_RATE_WINDOW_MS` | `60000` | 准入限流窗口。 |

装配在 `composeAdmissions` 中完成：三个内置插件的实现始终构造，再按白名单过滤，因此白名单拼错会在注册表校验或启动阶段失败，而不是静默关闭注册。白名单含 `open` 时打公开注册 warning；含 `ustc-qq-proof` 但缺摘要密钥时打缺密钥 warning。
