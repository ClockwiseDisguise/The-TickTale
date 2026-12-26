# 注册准入插件与账号写入契约

一次注册只选择一个有效插件。白名单确定部署允许的入口，管理员决定哪些入口当前可用，插件校验自己的凭据，账号服务完成写入和补偿。部署、迁移、开关和故障处置见[注册准入运维手册](../../guides/operations/RegistrationAdmission.md)。

## 从构建到生效集合

1. [配置解析](../../../apps/server/src/infrastructure/env.ts)从 `TICKTALE_REGISTRATION_PLUGINS` 取得逗号分隔 ID，去首尾空白、丢弃空项、校验格式并去重。未配置即空列表。
2. [账号容器](../../../apps/server/src/infrastructure/account-container.ts)的 `composeAdmissions` 先构造已知实现 `invitation-code`、`open`、`ustc-qq-proof`，再按白名单过滤，保留装配顺序。未知 ID 启动失败。后台不能上传、下载、替换或动态加载代码。
3. [应用服务](../../../apps/server/src/application/accounts/services.ts)把选中的实现交给[静态注册表](../../../packages/accounts/src/admission/registry.ts)，再由[设置层](../../../packages/accounts/src/admission/settings.ts)叠加状态仓储。`list()` 返回已装配集合，`effective()` 只保留启用项，`resolve(id)` 只解析有效插件，`setEnabled(id, enabled, actorId)` 只能操作已装配项。
4. 没有状态行或 `disabledAt === null` 即启用。有禁用时间即禁用。白名单外的旧行保留但不参与计算，重新加入后沿用原状态。存储读取失败向上抛错，禁止回退到全部启用。

`GET /api/config` 只投影 `{admissionPlugins,captchaEnabled}`。插件公开描述只有 `id/title/fields/linkParam?`。即使一个实现随构建存在，未装配或被禁用时也不得作为公开选项。有效集合为空时，客户端关闭新注册入口，登录和已有账号不受此集合影响。

## 插件接口

[端口定义](../../../packages/accounts/src/admission/ports.ts)与[认证协议](../../../packages/protocol/src/rest/auth.ts)各自约束实现和网络输入。

| 接口 | 约束 |
| --- | --- |
| `AdmissionPlugin.descriptor` | 唯一 `id` 匹配 `^[a-z0-9][a-z0-9-]{1,63}$`。`version` 非空白且不超过 64，`title` 长度 1–64。静态注册表最多 64 项 |
| `AdmissionField` | 最多 8 项，`name` 唯一且匹配 `^[A-Za-z][A-Za-z0-9_-]{0,63}$`，`label` 1–64，`hint?` 1–256，`required` 为布尔值，`maxLength` 为 1–256 的整数，`inputMode?` 取 `text/numeric` |
| `linkParam?` | `param` 与字段名使用相同字符规则，`field` 必须指向已声明字段。只负责链接预填 |
| `AdmissionRequest` | `{pluginId,credentials}`。credentials 为最多 8 个字符串键值，值各不超过 256。账号域重新检查自有键、未声明字段、字段长度与必填项，必填值去空白后不得为空 |
| `admit(request, context)` | 接收当前插件凭据和 `context.now()`。返回 `{status:"admitted",grant}` 或 `{status:"rejected",code}`。能识别的业务拒绝用稳定错误码，基础设施异常交给宿主 |
| `AdmissionGrant` | `bind(accountId)` 在账号插入前绑定，`confirm()` 在插入后确认，`release()` 补偿尚未完成的占用。插件要为每次调用创建独立 grant，按端口约定处理幂等 |

版本用于实现审计。修改身份语义需单独设计新 ID 和原有占用的迁移，不能通过递增版本重置唯一性。前端只能按描述渲染输入，`inputMode` 不承担服务端校验。

## HTTP 与账号服务的实际顺序

[认证路由](../../../apps/server/src/interfaces/http/routes/auth.ts)接受 `POST /api/auth/register`。正文含 `username/email/displayName/password/admission`，开启验证码时还需 `captchaId/captcha`。三个合法的 `admission` 结构分别是 `{pluginId:"open",credentials:{}}`、`{pluginId:"invitation-code",credentials:{code}}`、`{pluginId:"ustc-qq-proof",credentials:{proofCode,qq,studentId}}`，字段值均为字符串。

| 阶段 | 成功推进 | 在这里失败会消耗什么 |
| --- | --- | --- |
| 1. HTTP 外层 | 检查来源、认证路径频率、JSON 大小和格式，读取 `effective()` | 尚未核销验证码或插件资源 |
| 2. 注册入口 | 空集合仍用部分 schema 拒绝未知字段或错误类型，合规请求返回 403。非空时解析严格正文并检查插件是否有效 | 未装配或已禁用在此返回 400，正常情况下不消耗验证码 |
| 3. 频率与挑战 | 按 socket 来源地址和插件 ID 限流，再按全站开关验证图形验证码 | 超限不核销验证码。进入 `consume` 后无论答案是否正确都销毁挑战 |
| 4. 账号校验 | [账号服务](../../../packages/accounts/src/account-service.ts)规范用户名、邮箱、昵称，检查并散列密码。重新 `resolve` 当前插件，按 descriptor 校验凭据 | 已使用的验证码不会退回。此时还没有消耗邀请码或认领学号。并发停用可能在第二次解析被发现 |
| 5. 准入 | 插件 `admit`，成功才取得 grant | 预计的拒绝返回对应错误。外部证明须通过检查才可 `claim` |
| 6. 绑定与写入 | 生成账号 ID、`bind`、构造账号、原子 `insert` | 生成 ID、绑定、读取时钟、构造、写入抛错或用户名/邮箱冲突均尝试 `release`，保留原始注册错误 |
| 7. 确认 | `confirm`，201 返回账号资料本身，账号为 `active/user`，不签发登录 Cookie | 若确认失败，账号已存在。服务记录 `admission grant confirmation failed`，不会回滚账号或再释放 grant |

这是分步写入和失败补偿。插件资源和账号插入没有共享一个跨服务数据库事务。`releaseGrantQuietly` 不用释放错误覆盖原失败，进程中断也可能留下临时占位。接到确认告警要检查绑定窗口和已写账号，不能把它当成一次未注册成功的请求重试。

### 账号与图形挑战

- [用户名和密码策略](../../../packages/accounts/src/policies/registration.ts)要求用户名去空白后为 3–32 位 ASCII 字母、数字或下划线，以字母开头，存为小写。注册密码按 Unicode 码点计 8–128，原样保留空格，不做修剪或归一化。
- [邮箱](../../../packages/accounts/src/policies/email.ts)校验形状、支持域和长度，规范为小写，参与唯一性和展示。登录使用用户名。注册流程没有邮箱激活步骤。[昵称](../../../packages/accounts/src/policies/display-name.ts)去首尾空白、NFC 后为 1–24 个可见码点。
- [挑战服务](../../../apps/server/src/application/accounts/captcha/captcha-service.ts)默认 5 位、5 分钟、大小写不敏感、一次性。`GET /api/auth/captcha` 返回 `{id,image,expiresAt}` 或关闭时的 `{enabled:false}`。明文答案不在响应中。关闭时允许省略两项，仍对已带字段做网络层校验。`POST /api/auth/login` 单独验证挑战，成功返回 `{profile,expiresAt}` 并设 Cookie。
- 冲突依赖仓储唯一约束，不能只先查用户名和邮箱。邀请码、学校证明、公开注册均不授予管理员角色。

## 已知的三个插件

### invitation-code · 1.0.0

[插件](../../../packages/accounts/src/admission/plugins/invitation-code.ts)声明必填 `code`，上限 64，`linkParam` 把 `code` 预填到同名字段。[规范化](../../../packages/accounts/src/invitations/invitation-code.ts)转大写，移除空白与连字符后要求 10 位 `[A-HJ-NP-Z2-9]`。[邀请码服务](../../../packages/accounts/src/invitations/invitation-code-service.ts)支持次数、限时和永久三类。

[仓储](../../../packages/persistence/src/postgres/repositories/invitation-code-repository.ts)用同一条件更新检查存在、未撤销、未过期及剩余次数，并增加 `usedCount`。`bind/confirm` 为空操作，写入失败由 `release` 回退计数。当前按码且计数大于零扣减，未记录独立消费令牌。调用方应只在本次失败路径补偿一次，不可对该码重复补偿其他请求的消费。

### open · 1.0.0

[公开注册](../../../packages/accounts/src/admission/plugins/open.ts)的 `fields` 为空，仍要求传 `credentials:{}`。每次创建独立的空 grant。所有基础字段、唯一性、验证码开关和注册限流仍生效。与其他插件同时启用时，申请者可以直接选择公开入口。

### ustc-qq-proof · 1.0.0

[USTC 实现](../../../apps/server/src/infrastructure/admission/ustc-qq-proof.ts)要求 `proofCode/qq/studentId`，描述长度上限分别为 10、12、32。插件按以下顺序处理凭据。

1. 缺摘要密钥直接报依赖不可用。证明码必须为 10 位数字，6 位码在出站前拒绝。单进程控制相邻请求的出站时刻，至少相隔 1000 ms，最多一个等待者，需等待超过 5000 ms 时拒绝。
2. 仅向固定模板 `https://qq.ustc.life/p/{proofCode}/` 发 GET，请求 HTML，手动处理跳转。超时 5 秒，响应体上限 64 KiB。只有 302 且 `Location` 精确为 `/` 归为无效，429 归为限流。其他非 200、非 HTML、无正文、超长或无法解析归为不可用。
3. 解析证明码、学号和 QQ 行。页面证明码必须匹配请求，页面 QQ 必须为 5–12 位数字，否则视为异常响应。学号须匹配 `^[A-Za-z]{0,4}[0-9]{6,12}$`。掩码或不符合完整学号形态的教工号按证明不足处理。
4. QQ 去首尾空白后精确比对，学号去首尾空白并转大写比对。全部通过才按规范学号计算摘要并认领 subject。插件记录结果和必要的摘要，不能把证明码、QQ 或学号明文放进本站 URL、数据库或日志。该流程验证所提交内容与证明页一致，不保证证明未被转交。

## subject 与事务边界

[摘要实现](../../../apps/server/src/infrastructure/admission/subject-digest.ts)先将 Base64 密钥解码为 32 字节，再对 `pluginId + NUL + 规范化学号` 的 UTF‑8 数据计算 HMAC-SHA256，写入 64 位小写十六进制。插件版本不进入摘要或唯一键。

[注册占用表](../../../packages/persistence/migrations/0032_dazzling_leper_queen.sql)以 `id` 标识本次占用，以 `(plugin_id,subject_digest)` 唯一。`plugin_version`、`created_at` 用于审计。`account_id` 可空、唯一，绑定先于账号插入，因此没有账号外键。[PostgreSQL 与 PGlite 仓储](../../../packages/persistence/src/postgres/repositories/registration-subject-repository.ts)和[内存仓储](../../../packages/persistence/src/memory/registration-subject-repository.ts)遵循同一状态约定。

| 操作 | 前置条件和结果 |
| --- | --- |
| `claim` | 原子插入 `pending`，`account_id=null`，默认 `expires_at=now+10 分钟`。冲突仅在旧窗口非空且已到期时可接管，改用新 ID，重置绑定并刷新时间。未到期或已长期确认则 409 |
| `bind` | 当前 ID 的 `pending` 仍在窗口内才变为 `bound` 并填账号，保留截止时间。同一 ID 已绑定同一账号可重复调用。过期未绑定、已被接管、其他账号或账号已有占用均拒绝 |
| `confirm` | 只对相同 ID 的 `bound` 将 `expires_at` 置空，重复确认成功。不存在、仍为 `pending` 或已被接管时抛错，交由账号层告警 |
| `release` | 只删当前 ID 且截止时间非空的行。确认后、已被接管或已释放均不影响现有记录 |

`pending` 和未确认的 `bound` 都有过期接管路径。窗口结束表示后续 `claim` 有资格接管，无需后台定时删除。停用账号、停用插件、移出白名单均不会释放已确认身份。

## 后台接口与状态读取

[管理路由](../../../apps/server/src/interfaces/http/routes/admin.ts)每次检查管理员与账号限流，返回结构遵守[管理协议](../../../packages/protocol/src/rest/admin.ts)。

| 方法和路径 | 结果 |
| --- | --- |
| `GET /api/admin/admission-plugins` | `{plugins,captchaEnabled}`，每项在公开描述上增加 `version/enabled/updatedAt/updatedBy` 及可选 `updatedByProfile` |
| `PATCH /api/admin/admission-plugins/:id` | `{enabled:boolean}`，成功 200 `{plugin}`。重复设置目标状态幂等，仍可刷新审计列。每次显式启用 `open` 都会告警 |
| `PATCH /api/admin/captcha` | 请求与响应均为 `{enabled:boolean}`，同时作用于登录和注册 |
| `POST /api/admin/invitations` | `usage` 带 `maxUses` 1–10000，`time` 带未来毫秒时间戳 `expiresAt`，`permanent` 不带限制。201 `{invitation}` |
| `GET /api/admin/invitations`、`POST /api/admin/invitations/:id/revoke` | 查询 `offset/limit` 默认 0/20，上限 100，返回 `{invitations,total}`。撤销返回 `{invitation}` |

[插件状态表](../../../packages/persistence/migrations/0031_heavy_longshot.sql)按 `plugin_id` upsert，记录 `disabled_at/updated_at/updated_by`。[进程快照](../../../packages/persistence/src/memory/admission-plugin-state-cache.ts)首次读取加载，失败可重试，写入先落库再更新缓存。加载途中发生写入时丢弃过时结果。验证码开关由[独立设置](../../../packages/persistence/src/captcha-settings.ts)保存，不能借关验证码开启注册。多进程不自动同步这些内存快照。

## 稳定错误与回归入口

| HTTP | `code` | 分流依据 |
| --- | --- | --- |
| 400 | `invalid-request`、`invalid-username`、`invalid-email`、`invalid-display-name`、`invalid-password` | 协议、凭据形状或账号策略失败 |
| 400 | `captcha-invalid`、`captcha-expired` | 缺失或错误答案，或挑战无效、已消费、已过期 |
| 400 | `admission-plugin-not-found` | 仍有其他有效插件但本项无效，或管理员操作白名单外的合法 ID |
| 400 | `invitation-invalid`、`invalid-invitation-config` | 注册码不可用，或管理端创建参数冲突 |
| 400 | `admission-invalid`、`admission-incomplete`、`admission-mismatch` | 分别为凭据失效、证明不足、复述不一致 |
| 401 / 403 | `unauthenticated`、`forbidden` | 管理操作缺少账号会话或权限，来源不符也可能为 403 |
| 403 | `registration-disabled` | 有效插件集合为空 |
| 404 | `invitation-not-found` | 管理端撤销的记录不存在 |
| 409 | `username-taken`、`email-taken`、`admission-already-used` | 唯一性冲突或 subject 已失去绑定资格 |
| 429 | `rate-limited`、`admission-rate-limited` | 通用频率限制，或插件入站、出站等待和上游频率限制 |
| 500 / 503 | `internal-error`、`invalid-configuration` / `admission-unavailable` | 状态仓储或内部错误，或外部验证依赖不可用 |

验证新增入口时，按[账号服务测试](../../../packages/accounts/test/admission.test.ts)、[状态切换测试](../../../apps/server/test/accounts/admission-plugins.test.ts)、[subject 并发测试](../../../packages/persistence/test/registration-subject-repository.test.ts)和[证明页夹具](../../../apps/server/test/infrastructure/admission/ustc-qq-proof.test.ts)检查并发、回滚、越权、降级和日志脱敏。模拟上游的测试只能证明对所列样本的处理。
