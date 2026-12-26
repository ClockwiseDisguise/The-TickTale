# 注册准入配置与故障处置

**默认关闭新账号注册。** 先在主服务白名单里装配需要的插件，重启后再到「后台管理 → 注册准入」调整启停。注册页只展示当前有效项。已有账号登录使用独立的认证路径。插件接口、错误码和占用状态机见[准入技术契约](../../reference/platform/RegistrationAdmission.md)。

## 选择开放范围

| 想要的结果 | `TICKTALE_REGISTRATION_PLUGINS` 的值 | 还要确认 |
| --- | --- | --- |
| 全部关闭，后台也无法开启 | 留空 | 修改后重启，公开和管理端插件列表都为空 |
| 只允许持码注册 | `invitation-code` | 管理员启用该行并创建有效邀请码 |
| 只验证中国科大学号 | `ustc-qq-proof` | 配置并持久保管独立摘要密钥，确认能访问证明服务 |
| 邀请码或证明任选一项 | `invitation-code,ustc-qq-proof` | 两行都开启，用户只提交所选方式的凭据 |
| 公开注册 | `open` | 无需邀请码或学号。显式启用前核实确实要允许所有人注册 |

只要 `open` 在有效集合中，其他插件就不能限制全部申请者。若同时提供公开和邀请码入口，配置 `open,invitation-code`，用户可选公开通道。仅允许邀请时应移除或明确禁用 `open`。

## 初次部署

1. 从[服务端环境样例](../../../apps/server/.env.example)配置同一套存储和账号环境。`pnpm dev`、`pnpm dev:server` 读取 `apps/server/.env`，已有进程变量优先。生产启动和账号 CLI 从进程环境取值。配置变更涉及重启，先按[运行与发布](Runtime.md)处理进行中的房间。
2. 持久部署确认数据库已迁移。PGlite 启动自动迁移并独占数据目录，运行账号 CLI 前停止使用同目录的服务。`database` 模式需要 PostgreSQL 与 Redis，启动迁移由 `TICKTALE_MIGRATE_ON_START=true` 控制。先备份再在受控启动中迁移。核查[插件状态表](../../../packages/persistence/migrations/0031_heavy_longshot.sql)、[身份占用表](../../../packages/persistence/migrations/0032_dazzling_leper_queen.sql)和[验证码设置表](../../../packages/persistence/migrations/0041_auth_settings.sql)。
3. 若无管理员，在持久环境用服务器 CLI 建立普通账号，再单独授予角色。示例使用本地管理员用户名 `operator1`，部署时使用受控账号及所属邮箱。按提示输入密码，避免把密码写入命令历史。
4. 设置白名单，启动主服务，核对启动告警、`GET /api/config` 与后台列表。先确认公开列表和预期一致，再发放邀请或通知用户。

```powershell
pnpm account:create --username operator1 --email operator1@outlook.com --display-name 站点管理员
pnpm account:role --username operator1 --role admin
```

[建号 CLI](../../../apps/server/src/interfaces/cli/administrator.ts)只为该命令补装 `open`，不会修改服务进程白名单，也不会自动授予管理员权限。它仍调用账号注册服务，持久库中已有的 `open` 禁用状态可能影响解析。已有正式账号时可直接使用角色命令。`memory` 和内存型 PGlite 不支持持久账号维护。

仅邀请码的本机开发示例，先保证数据目录没有其他实例占用。

```powershell
$env:TICKTALE_REGISTRATION_PLUGINS = 'invitation-code'
pnpm dev:server
```

另一个 PowerShell 窗口可在默认端口只读验证有效集合。

```powershell
$config = Invoke-RestMethod -Uri 'http://127.0.0.1:8787/api/config'
$config.captchaEnabled
$config.admissionPlugins | Select-Object id, title
```

## 日常启停和关闭注册

[后台面板](../../../apps/web/src/features/admin/AdmissionPanel.tsx)展示已装配插件。逐行核对版本、更新时间、操作者和启停状态。无历史操作时默认为启用。切换后确认提示，再从注册页刷新检查。启用公开通道会记录警告，重复启用也可能再次告警。启动时的公开警告反映装配情况，实际生效仍看 `/api/config`。

| 操作 | 生效范围 | 如何恢复 |
| --- | --- | --- |
| 后台停用一个入口 | 当前进程后续请求立即生效。其他通道可继续使用 | 在同一行重新启用 |
| 停用最后一个有效入口 | 关闭注册，`admissionPlugins` 为空，合法注册请求返回 403 `registration-disabled` | 启用白名单内需要的入口即可 |
| 移出白名单或清空白名单 | 重启后生效，后台无权恢复被移出的项 | 加回配置并重启，再检查持久库中的原禁用状态 |
| 撤销单个邀请码 | 只阻止该码后续消费 | 需要继续邀请时创建新码，不必重启或开放公开注册 |

管理 API 均要求当前管理员会话并受同源及限流保护。`GET /api/admin/admission-plugins` 返回 `plugins` 和 `captchaEnabled`，`PATCH /api/admin/admission-plugins/:id` 使用 `{"enabled":false}` 或 `{"enabled":true}`。切换不修改实现、版本、已注册账号或已确认身份。后台不能安装新插件。

### 邀请码管理

进入「注册准入 → 邀请码 → 管理」。只有注册了管理组件的行显示「管理」。点「返回注册准入」回列表。面板内切换不写 URL，刷新后重新进入，旧的 `#admin/invitations` 不作为管理入口。

- **按次数**　创建 `{"kind":"usage","maxUses":5}` 可供五次成功注册，允许 1–10000 次，不同时设过期时间。
- **按时间**　`kind` 取 `time`，`expiresAt` 为未来的 Unix 毫秒时间戳，不同时设次数。
- **永久**　`{"kind":"permanent"}` 直到撤销才停用，避免把长期有效码贴到公共渠道。

管理端通过 `POST /api/admin/invitations` 创建，`GET /api/admin/invitations` 查询，`POST /api/admin/invitations/:id/revoke` 撤销。注册页的 `#register?code=` 参数后接邀请码，按插件的链接映射选中并预填。注册邀请码与房间分享链接、好友对局邀请分别管理。禁用插件不撤销已生成的码，重新启用后仍按次数、期限和撤销状态判断。

### 图形验证码

验证码默认开启，登录和注册共用一个开关。`PATCH /api/admin/captcha` 传 `{"enabled":true}` 可重新开启。关闭后两种请求都可省略验证码，`GET /api/auth/captcha` 返回 `{"enabled":false}`。**关闭验证码不会关闭注册，也不会消除限流。**

开启时每次获取新图，挑战为 5 位字母数字，忽略大小写，5 分钟有效。答案错误也销毁挑战。用户名冲突、凭据不匹配等后续失败需要换图。注册入口已关闭或插件在 HTTP 预检时不可用，则尚未核销挑战。登录和注册应各取一张图。

## 学号证明通道

[验证实现](../../../apps/server/src/infrastructure/admission/ustc-qq-proof.ts)只接受 10 位数字证明码。申请人需选择展示完整学号，提交证明码、与页面一致的 QQ 号及完整学号。页面掩码或不符合完整学号格式的教工号不能通过。此方式只核对提交值与证明页，证明码被转交时无法据此确认操作者本人。排障不要索要真实证明页、密码、验证码或原始学号截图。

**首次部署**可在安全的密钥配置环境生成一次随机密钥。以下命令只设置当前 PowerShell 进程，需通过部署密钥管理机制长期保存并在每次启动注入。

```powershell
$env:TICKTALE_VERIFICATION_SUBJECT_KEY = (openssl rand -base64 32)
$env:TICKTALE_REGISTRATION_PLUGINS = 'invitation-code,ustc-qq-proof'
```

已有数据时恢复原密钥，禁止把生成命令编进每次启动流程。学号只以稳定摘要占用，无法用旧摘要重算新密钥下的值。直接换钥会让同一学号再次占用。密钥与数据库应配套备份、分开保管，不能复用模型凭据主密钥。缺失时插件仍可装配并在启动时告警，实际验证返回 503。给出非空但格式错误的密钥会阻止启动。

## 环境和限流

| 变量 | 默认或范围 | 排查意义 |
| --- | --- | --- |
| `TICKTALE_REGISTRATION_PLUGINS` | 空，逗号分隔 | 忽略空项并去重。非法或未知 ID 阻止启动 |
| `TICKTALE_VERIFICATION_SUBJECT_KEY` | 未设置，标准 Base64 解码后 32 字节 | 只有学号验证依赖此密钥。不要把秘密写入仓库样例 |
| `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS` | 1000，允许 1000–3600000 | 相邻出站最小间隔。单进程最多一个等待者，需等待超过 5 秒会直接限流 |
| `TICKTALE_AUTH_RATE_LIMIT`、`TICKTALE_AUTH_RATE_WINDOW_MS` | 20、60000 | 按来源地址与认证路径计数 |
| `TICKTALE_ADMISSION_RATE_LIMIT`、`TICKTALE_ADMISSION_RATE_WINDOW_MS` | 10、60000 | 另按来源地址与插件 ID 计数，先于验证码核销 |
| `TICKTALE_ADMIN_RATE_LIMIT`、`TICKTALE_ADMIN_RATE_WINDOW_MS` | 60、60000 | 管理端按账号计数 |

上述次数允许 1–10000，窗口为 1000–3600000 毫秒。入站使用 `req.socket.remoteAddress`，反向代理后多个来源可能共享一个桶。服务只访问固定证明站地址，手动处理跳转，超时 5 秒，正文最多 64 KiB。不要把出站等待上限与请求超时相加后当作验证码有效期。

### 持久化与多实例

`pglite` 和 `database` 将启停写入 `admission_plugin_states`，subject 写入 `registration_subjects`，验证码开关写入 `auth_settings`。状态读取使用进程快照，持久写入成功才更新本进程。首次加载失败会报错并在下次重试。`memory` 重启后丢失禁用行、邀请码、占用和开关，白名单内所有插件回到默认启用。尤其要防止带着 `open` 的临时部署重启后意外开放注册。

其他进程不会立即收到本进程的管理操作，验证码挑战、准入限流和出站节流也各自计数。部署多实例时要统一入口和状态传播，逐实例复核公开配置，避免同一浏览器跨实例核销挑战。手工改表不会可靠刷新运行中的快照。

## 从旧配置迁移

旧 `TICKTALE_REGISTRATION_MODE` 不再驱动注册。迁移时按实际要保留的入口设置白名单，并同时部署使用 `admission.pluginId`、`admission.credentials` 的客户端。旧顶层 `invitationCode` 字段会被严格 schema 拒绝。

| 旧部署意图 | 新白名单值 |
| --- | --- |
| `invite`，凭码注册 | `invitation-code` |
| `open`，公开和邀请码两条路径都用 | `open,invitation-code` |
| `open`，只保留无凭据注册 | `open` |
| `disabled`，仍通过邀请链接放行 | `invitation-code` |
| `disabled`，所有新注册都禁止 | 留空 |

先记录旧有效入口、管理员账号和数据库备份，保留已有摘要密钥。升级后对照后台装配列表、公开列表和验证码开关。入口不符合预期时优先停用错误通道，必要时恢复上次白名单并重启。不要为恢复注册清空占用表、重发全部邀请码或自动启用 `open`。

## 按现象排障

| 现象 | 判断和处理 |
| --- | --- |
| 后台无插件，或启动报未知 ID | 核对实际服务环境、进程变量优先级、拼写和启动方式。后台有行而公开列表为空时检查是否全被禁用 |
| 400 `admission-plugin-not-found` / 403 `registration-disabled` | 前者通常为页面持有旧选项，后者表示有效集合为空。刷新配置后再选，先核对是否有意关闭 |
| 400 `captcha-invalid/captcha-expired` | 重新获取挑战。确认服务未重启、请求未被多实例分流，登录与注册没有复用同一挑战 |
| 400 `invitation-invalid` | 检查码的有效期、撤销时间和已使用次数。账号写入失败会尝试退回次数，发生存储异常时以后台实际计数为准 |
| 400 `admission-invalid/incomplete/mismatch` | 分别核对 10 位证明码、页面是否展示完整学号、两项复述是否一致。不要要求用户把凭据发给运维 |
| 409 `admission-already-used` | 先确认用户是否已有账号。临时占位窗口为 10 分钟，未确认绑定也可能到期后被接管。已确认的占用不会因停用账号而释放 |
| `admission grant confirmation failed` | 账号可能已经成功写入。核对账号与 `bound` 状态、`expires_at` 是否仍有值及同期存储错误。必要时暂停该入口，避免窗口到期后重复注册。不要直接删除占用 |
| 429 | 区分一般认证、插件限流、出站等待和上游限流。若有 `Retry-After` 则按秒等待，检查代理共享来源、异常重试及队列压力 |
| 500 或 503 | 500 先看迁移和状态仓储。503 先查摘要密钥告警，再核对出站连通、跳转、HTML 类型和页面结构。只有 302 且 `Location: /` 归为凭据无效。持续故障可单独停用验证插件 |

验收时可在隔离环境检查禁用前后 `/api/config`、管理员权限、邀请码失败补偿、重新打开持久库后状态、学号重复占用和遮蔽敏感字段。对应[准入 HTTP 测试](../../../apps/server/test/accounts/admission-plugins.test.ts)、[证明页夹具](../../../apps/server/test/infrastructure/admission/ustc-qq-proof.test.ts)、[面板测试](../../../apps/web/test/admin/admission-plugins.test.tsx)均可单独查阅。夹具通过不能证明外部站点当前可用。
