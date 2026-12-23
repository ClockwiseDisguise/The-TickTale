# 启用注册准入插件

本指南说明如何打开或关闭注册、配置中国科大学号验证，以及从旧的 `TICKTALE_REGISTRATION_MODE` 迁移。准入插件随构建发布，启动时按环境变量静态装配；运行期只在后台启停，不加载或替换插件。配置读取与装配实现见 [注册准入插件契约与启停接口](../../reference/platform/RegistrationAdmission.md)。

## 生效规则

准入由两层集合决定，缺一不可：

- **白名单**：环境变量 `TICKTALE_REGISTRATION_PLUGINS` 决定本次启动装了哪些插件，未知 id 会让启动失败。改白名单必须重启。
- **启停状态**：管理员在「后台管理 → 注册准入」逐个启用或禁用白名单内的插件。没有状态行即视为启用；只有显式禁用才落一条状态。启停在下一个请求立即生效，无需重启。

**生效集合 = 白名单 ∩ 已启用**。注册与 `GET /api/config` 都只看这个集合：

- 生效集合为空（白名单为空，或白名单内全部被禁用）→ 注册一律 `403 registration-disabled`，图形验证码和准入资源都不被消耗。
- 单个插件被禁用 → 视同不存在：注册返回 `400 admission-plugin-not-found`，不发出站请求、不占用学号。
- 后台只能操作白名单内的插件，不能新增或安装插件；对白名单外的 id 返回 `400 admission-plugin-not-found`。

## 登录与注册验证码

「后台管理 → 注册准入 → 图形验证码」默认开启。管理员确认关闭后，账号登录和注册都免填图形验证码。请求限流、密码校验和各插件的准入要求保持不变。即使白名单为空，也可以控制登录验证码。

切换从下一次请求生效。已打开的表单可刷新页面获取最新设置。单个服务进程在启动时读取设置，写入成功后更新本进程的状态。持久化的 PGlite 和 PostgreSQL 会保留设置，内存模式重启后恢复开启。

## 插件管理页

「后台管理 → 注册准入」面板既启停通道，也是各插件管理页的入口：

- 只有登记了管理页的插件行才渲染「管理」按钮；点击后在同一个后台面板内打开插件自己的管理组件，「返回注册准入」回到插件列表。
- 目前只有 `invitation-code` 有管理页（邀请码管理）。它没有独立标签页，旧的 `#admin/invitations` 深链不兼容，打开后回落后台账号管理。
- 面板内切换不写哈希：刷新或切到其他后台标签后回到插件列表；邀请码分页位置仍按账号保存在浏览状态里。

## 快速启用

1. 按需要选择插件 id：`invitation-code`（邀请码）、`open`（公开注册）、`ustc-qq-proof`（中国科大学号验证）。多个用英文逗号分隔。
2. 启动前设置白名单，并补齐插件要求的密钥。中国科大学号验证必须设置摘要密钥，否则该通道虽然装配成功，但每次注册都返回 `503 admission-unavailable`（见下文）。
3. 重启服务，启动日志会提示装配结果。默认全部启用，无需再进后台操作。

```powershell
$env:TICKTALE_REGISTRATION_PLUGINS = 'invitation-code,ustc-qq-proof'
$env:TICKTALE_VERIFICATION_SUBJECT_KEY = '<32 字节 base64 密钥>'
pnpm dev
```

> 白名单为空是默认状态，等于关闭注册。旧的 `TICKTALE_REGISTRATION_MODE` 已整体移除，不再读取。

## 从 `TICKTALE_REGISTRATION_MODE` 迁移

这是破坏性变更，前端、测试与部署配置需要一起更新，不提供兼容层。按旧行为迁移：

| 旧配置 | 新配置 | 说明 |
| --- | --- | --- |
| `TICKTALE_REGISTRATION_MODE=invite` | `TICKTALE_REGISTRATION_PLUGINS=invitation-code` | 只看邀请码。 |
| `TICKTALE_REGISTRATION_MODE=open` | `TICKTALE_REGISTRATION_PLUGINS=open,invitation-code` | 旧 `open` 允许不填邀请码，也允许在表单填邀请码；新模型一次注册只走一个插件，两种入口都要保留时须同时列出。只写 `open` 等于关闭邀请码通道（已发出的邀请码会失效）。 |
| `TICKTALE_REGISTRATION_MODE=disabled`，但仍在分发邀请链接 | `TICKTALE_REGISTRATION_PLUGINS=invitation-code` | 旧 `disabled` 仍接受有效邀请码。只清空白名单会连邀请码通道一起关闭，务必显式设置。 |
| `TICKTALE_REGISTRATION_MODE=disabled`，不发放邀请 | 白名单留空 | 与旧行为一致。 |

迁移后 `GET /api/config` 返回的是 `admissionPlugins` 描述数组而不是 `registrationMode`，注册请求体使用 `admission: { pluginId, credentials }` 而不是顶层 `invitationCode`。旧客户端需要同版本发布。

## 内置插件

| id | 凭据字段 | 行为与注意 |
| --- | --- | --- |
| `invitation-code` | `code`（必填，≤64） | 消耗一次邀请码，注册失败自动归还。`#register?code=…` 链接会把参数预填到 `code` 并自动选中该插件。 |
| `open` | 无 | 任何人均可注册。关闭图形验证码后，仅保留注册限流。启动和后台重新启用时都会记录公开注册警告。 |
| `ustc-qq-proof` | `proofCode`、`qq`、`studentId`（均必填） | 通过 `qq.ustc.life` 证明页验证完整学号。同一学号只能注册一个账号；明文证明码、QQ 号、学号不落库。 |

### 中国科大学号验证

- 用户先在 `qq.ustc.life` 生成证明码，并选择**展示完整学号**（10 位证明码）。证明页学号带 `*` 掩码、教工号、6 位证明码都会被拒绝；只有三项凭据都填写且与证明页一致才可注册。
- 出站请求固定访问 `https://qq.ustc.life/p/{proofCode}/`，不会接受用户提供的 URL。证明码不存在或已过期的判定是 `302` + `location: /`；其他跳转、超时、非 HTML 或解析失败按验证服务不可用处理。
- 站点要求相邻请求间隔至少 1 秒。插件在单进程内串行排队，默认最小间隔 1000ms，排队上限 1，超限返回 `429 admission-rate-limited`。另有按 `${ip}:${pluginId}` 的准入限流（默认 10 次/分钟）叠加。
- 不缓存证明结果；证明码是 bearer 凭据，有效期 7 天。
- 只支持学号形态，不支持教工号。站点改版会表现为 `503 admission-unavailable`；此时可先在后台停用该插件，必要时再从白名单移除（需重启）。

## 环境变量

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `TICKTALE_REGISTRATION_PLUGINS` | 空 | 逗号分隔的插件 id 白名单；为空即禁止注册。未知或格式错误的 id 启动失败。 |
| `TICKTALE_VERIFICATION_SUBJECT_KEY` | 未设置 | 学号摘要密钥，必须是 32 字节的 base64。缺失时 `ustc-qq-proof` 仍装配，但一律返回 503；格式错误会让启动失败。 |
| `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS` | `1000` | 出站最小间隔，下限 1000，上限 3600000。 |
| `TICKTALE_ADMISSION_RATE_LIMIT` | `10` | 按 `${ip}:${pluginId}` 的固定窗口次数上限。 |
| `TICKTALE_ADMISSION_RATE_WINDOW_MS` | `60000` | 上述限流窗口，1000–3600000。 |

准入限流与既有按 `ip:path` 的 `TICKTALE_AUTH_RATE_LIMIT`（默认 20 次/分钟）叠加，专门压制失败尝试和证明码枚举。

### 摘要密钥

学号只以 HMAC-SHA256 摘要入库，明文不进入数据库、响应体和日志。请用强随机值，并纳入部署密钥备份：

```powershell
$env:TICKTALE_VERIFICATION_SUBJECT_KEY = (openssl rand -base64 32)
```

**密钥不可轮换**。摘要是单向的，换密钥后无法从旧摘要反推学号重算，所有已注册学号的占用会失效，同一学号可能被重复注册。需要轮换时必须同时接受「一学号一账号」被破坏的后果并显式处理既有占用。密钥缺失不会降级为明文或无盐摘要。

## 关闭注册

三种方式效果不同：

| 方式 | 生效时间 | 结果 |
| --- | --- | --- |
| 后台停用白名单内全部插件 | 立即 | 注册 403 `registration-disabled`，验证码不消耗；`/api/config` 返回空插件列表。白名单保留，重新启用任一插件即恢复。 |
| 清空 `TICKTALE_REGISTRATION_PLUGINS` 并重启 | 重启后 | 注册 403，白名单为空；后台列表也为空。 |
| 从白名单移除某个插件并重启 | 重启后 | 该通道消失，其余插件不受影响。 |

停用全部插件是合法操作，但界面会二次确认并说明「全部停用等于关闭注册」，避免误以为只是暂停某个通道。停用插件不会释放已确认的学号占用，也不影响已注册账号；已发出的邀请码在重新启用后继续可用。

## 启停状态持久化

| 存储 | 启停状态 | 学号占用 | 重启后 |
| --- | --- | --- | --- |
| `pglite` / `database` | 落库 `admission_plugin_states` | 落库 `registration_subjects` | 状态保留，重启沿用上次启停结果。 |
| `memory` | 仅进程内 | 仅进程内 | 重启恢复默认「全部启用」。 |

database / pglite 模式下，请求期读取进程内快照，数据库只负责重启后恢复。首次读取失败按 500 处理且不缓存失败结果，下一次请求重试，不回退为「全部启用」。后台切换时先写库再更新内存。

被移出白名单的状态行会保留；插件重新加回白名单后会沿用之前的禁用状态（fail-closed），需要管理员手动启用。

多实例部署时，各实例的启停快照与限流、出站节流各自独立，互不可见，需要网关或共享缓存层协调。修改白名单和启停都不能跨实例即时同步。

## 排障

- **启动失败且提示未知插件 id**：检查 `TICKTALE_REGISTRATION_PLUGINS` 拼写；未知 id 会被拒绝而不是静默忽略。内置 id 只有 `invitation-code`、`open`、`ustc-qq-proof`。
- **USTC 注册一直 503**：先确认 `TICKTALE_VERIFICATION_SUBJECT_KEY` 已设置且为 32 字节 base64；启动日志在缺少该密钥时会告警。再看上游是否改版或超时。
- **同一学号返回 409**：该学号已被占用，或上一次注册留下的 10 分钟占位窗口尚未过期。窗口过期后可被接管；若账号写入成功但 `confirm` 失败，会留下 error 日志与告警。
- **429 频繁出现**：出站间隔过小或短时间重试过多。保持 `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS` 不低于 1000，并检查是否有人枚举证明码。
- **日志包含什么**：只记录插件 id、结果码和 subject 摘要，不记录证明码、QQ 号、学号。需要排查上游可用性时以结果码为准。

验收与回归命令见仓库根目录 `pnpm typecheck`、`pnpm test:fast`；迁移与 HTTP 路由用例在 `pnpm test:slow`。
