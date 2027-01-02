# 运行、配置与发布

联机和单设备模式共用[服务入口](../../../apps/server/src/main.ts)及 [createServer](../../../apps/server/src/server.ts)。一个游戏服务进程拥有当前房间、对局和待答问题，网页负责显示获准的状态并提交操作。**重启会中断进行中的内存对局。** 计划维护时先安排结束或保存可保存的进度，发布脚本不会等玩家打完。

| 任务 | 入口 |
| --- | --- |
| 新机器建号、运行或接数据库 | [首次启动](#首次启动) · [环境变量与存储](#环境变量与存储) · [服务端环境样例](../../../apps/server/.env.example) |
| 开放注册或语音 | [注册准入](RegistrationAdmission.md) · [公聊和一对一语音](PublicVoice.md) |
| 模型不可用、超时或超额 | [AI 模型配置](#ai-模型配置) · [请求和回合预算](#请求和回合预算) · [房间额度与免费体验](#房间额度与免费体验) |
| 重启、档案、数据中心和战绩 | [生命周期与迁移边界](#生命周期与迁移边界) · [八类数据的恢复与保留](../../reference/platform/archives.md) |
| 更新生产环境或处置失败 | [手动部署](#手动部署) · [失败与恢复](#失败与恢复) · [发布指纹不匹配](#发布指纹不匹配) |

## 首次启动

建议使用 Node.js 22.12 或以上和仓库指定的 pnpm 10.8.1。以下命令在仓库根目录、同一个交互式 PowerShell 中运行，使用默认持久存储。没有预置账号或共享密码。

```powershell
pnpm install --frozen-lockfile
$email = Read-Host '输入首个账号的邮箱'
pnpm account:create --username keeper --email $email --display-name "说书人"
pnpm dev
```

1. 创建命令在终端遮罩读取密码。用户名是以字母开头的 3–32 位 ASCII 字母、数字或下划线，密码 8–128 个 Unicode 码点。请用[受支持邮箱](../../../packages/accounts/src/policies/email.ts)，例如本人使用的 QQ、Outlook 或学校邮箱。CLI 也校验邮箱域名。自动化可短暂注入 `TICKTALE_ACCOUNT_PASSWORD`，命令结束后从环境移除，避免在命令行或日志留下密码。
2. 命令创建普通账号，独立于公开注册。需要首位管理员时，先停服务，在相同存储环境执行 `pnpm account:role --username keeper --role admin`，再启动。改回普通权限用 `--role user`。网页不提供授予管理员角色的操作。
3. 打开 `http://127.0.0.1:5173`，用用户名登录。检查 `http://127.0.0.1:8787/api/health` 返回 `ok: true` 且 `storage` 与预期一致。`GET /api/config` 返回注册入口和验证码状态。
4. `pnpm dev` 启动 Vite 和一个后端。也可分两终端运行 `pnpm dev:server`、`pnpm dev:web`。语音联调用 `pnpm dev:voice` 并先按[语音手册](PublicVoice.md)安装原生 worker。三种启动方式选一套，避免端口和本地数据库冲突。

[开发脚本](../../../scripts/dev.mjs)监听服务端源码、各工作包的 `src` 和数据库迁移目录。变化会触发后端重启，开发中的房间也会结束。更改环境文件后重新运行启动命令。退出时等待后端关闭，PGlite 清理超过 10 秒会记录等待告警。

## 环境变量与存储

`pnpm dev`、`pnpm dev:server`、`pnpm dev:voice` 在存在时加载 `apps/server/.env`，已有进程变量优先。生产 `start` 和账号 CLI 只看进程环境。仓库根的 `.env.example` 是说明入口。所有选项由[环境解析器](../../../apps/server/src/infrastructure/env.ts)在启动时读取。布尔值用小写 `true` 或 `false`。自定义数据目录建议显式使用绝对路径，确保 CLI 和服务进程命中同一份数据。

| `TICKTALE_STORAGE` | 配置与初始化 | 重启后的结果 |
| --- | --- | --- |
| `pglite`，默认 | `TICKTALE_PGLITE_DATA_DIR` 省略或空时指向仓库 `.data/ticktale`，启动自动迁移 | 账号、持久设置、存档、档案、战绩和请求记录保留，登录会话丢失 |
| `memory` | 显式临时开发或测试，账号 CLI 拒绝此模式及临时 PGlite 目录 | 进程内账号、会话、存档与记录均丢失 |
| `database` | 必填 `DATABASE_URL`（`postgres:` 或 `postgresql:`）和 `REDIS_URL`（`redis:` 或 `rediss:`）。启动迁移默认关闭 | PostgreSQL 持久保存业务数据，Redis 按到期时间保存账号会话。房间和游客恢复令牌仍在进程内 |

**PGlite 同目录一次只允许一个进程。** [目录锁](../../../apps/server/src/infrastructure/pglite-lock.ts)按真实路径独占本机 IPC 地址。运行账号命令、离线复制或还原数据前，正常停止使用该目录的服务，等锁释放。见到“数据目录已被占用”先查重复启动的服务、开发终端或未退出的 CLI。

新 PostgreSQL 库先通过 `migratePostgresDatabase` 应用所需[迁移](../../../packages/persistence/migrations/)，或首次建号与启动时向相应进程提供 `TICKTALE_MIGRATE_ON_START=true`。已有库先在备份副本验证未应用的迁移，按顺序升级。账号 CLI 和服务共用[存储装配](../../../apps/server/src/infrastructure/account-container.ts)。外置数据库、Redis 及独立设置文件需要各自的备份和恢复流程。

### 网络与会话

- `HOST=127.0.0.1`、`PORT=8787`。[Vite](../../../apps/web/vite.config.ts)严格使用 5173，将 `/api` 和 `/ws` 代理到固定的 `127.0.0.1:8787`。改端口后同步调整代理及健康检查。生产网页用独立静态服务器，API 与 WebSocket 转到同一个游戏进程，保留 Host、Origin 和 Cookie，支持 Upgrade。启用语音时也转发 `/ws/voice`。
- `TICKTALE_COOKIE_NAME=ticktale_session`，`TICKTALE_SECURE_COOKIES` 默认 `false`，HTTPS 部署设为 `true`。`TICKTALE_CORS_ORIGIN` 默认空，允许额外网页来源时填逗号分隔的完整 HTTP(S) origin，包括必要端口，不能附路径、末尾斜杠、凭据、查询串或片段。
- `TICKTALE_SESSION_TTL_MS=2592000000`，默认 30 天，范围为 1 毫秒至 365 天。账号令牌按签发时刻绝对到期，访问不续期，改配置只影响新登录。`TICKTALE_SESSION_KEY_PREFIX` 默认 `ticktale:session:`。浏览器登录有替换语义，同一浏览器的标签页共享，另一浏览器登录可能使前者收到 `session-replaced`。
- 业务会话、房间身份和前端草稿分开。重连先取当前授权快照和 Journal，旧页面缓存不能证明任何管理权。游戏 WS 使用 [v19](../../../packages/protocol/src/version.ts)，前后端一起发布。旧页面刷新后再连接。`accepted: true` 仅表明已受理，后续看快照或 `operation.failed`，操作失败通知不参与序列 ACK。详见[通信契约](../../reference/platform/CommunicationAndStorytellerDevelopment.md)。

### 限流与请求体

下表每一行的变量为 `TICKTALE_` 加表中前缀，再接 `_RATE_LIMIT` 或 `_RATE_WINDOW_MS`。默认固定窗口为 60000 毫秒，配置范围 1000–3600000，次数为 1–10000。不同限流键可以同时作用于一次请求。

| 前缀 | 每窗口默认次数 | 主要计数对象 |
| --- | ---: | --- |
| `AUTH` | 20 | 验证码、登录、注册等认证请求的来源地址，按路由计键 |
| `ADMISSION` | 10 | 注册来源地址与插件 ID |
| `FRIENDS` | 30 | 账号的好友列表、搜索、请求与邀请 |
| `ADMIN` | 60 | 管理员账号，房主语音控制另用独立键 |
| `AI_SETTINGS` | 20 | 账号配置及预设列表，连接测试另计 |
| `RECORDS` | 60 | 查看者读取战绩、对局列表、详情和事件 |
| `SCRIPTS` | 60 | 账号的剧本接口 |

普通 JSON 上限 `TICKTALE_BODY_LIMIT_BYTES=16384`，AI 设置 `TICKTALE_AI_SETTINGS_BODY_LIMIT_BYTES=32768`，头像 `TICKTALE_AVATAR_BODY_LIMIT_BYTES=3145728`，头像解码后还受 2 MiB 限制。遇到 413 同时查代理和应用上限。遇到 429 查实际计数键、来源地址和重试时间。反向代理后的多个访客可能共用服务端看到的地址。

## 账号与房间

### 注册与账号维护

`TICKTALE_REGISTRATION_PLUGINS` 默认空，注册关闭。启动时可装配 `invitation-code`、`ustc-qq-proof`、`open`，管理员在已装配集合中调整启停。`open` 生效即允许公开注册。验证站需要独立的 `TICKTALE_VERIFICATION_SUBJECT_KEY` 和至少 1000 毫秒的 `TICKTALE_VERIFICATION_OUTBOUND_INTERVAL_MS`。具体迁移、邀请码管理、限流和失败回收见[准入操作手册](RegistrationAdmission.md)。

图形验证码默认开启，登录和注册共用设置。`GET /api/auth/captcha` 签发挑战，5 分钟有效，验证一次即消耗。注册成功后仍需登录。邀请码供注册使用，好友邀请与普通或免密链接用于加入房间。

停用示例为 `pnpm account:disable --username keeper`。操作前确保仍有可用的管理员。停用会清理相关待处理好友申请并使会话失效。管理员可在后台用 `PATCH /api/admin/accounts/:id/status` 恢复 `active`，恢复后需重新登录。`PATCH /api/admin/accounts/:id/email` 校验邮箱及唯一性，`POST /api/admin/accounts/:id/reset-password` 重置密码并撤销目标账号所有会话，包括管理员重置自己密码时的当前会话。后台禁止停用自己、停用其他管理员或修改其他管理员的邮箱和密码。

### 房主与说书人

1. 建房人默认兼任未入座的真人说书人。房主负责成员和准入，主持人负责准备与裁决。准备期可转交职务，接任真人说书人会让座。选择 AI 主持后，房主可入座，AI 主持不占玩家席。游客不能自行启用 AI。
2. 房号为六位数字。无密钥房间可凭房号加入。有密钥时用 4–16 位无空白可见 ASCII，普通邀请仍验密钥。房主可单独分享免密链接。重置免密、改密钥或转让房主会撤销原免密凭证。关闭链接撤销两类链接，仍可用房号加入。停止接收游客保留已有成员。
3. 新房初始 5 席，先选择剧本。真人说书人编辑的角色预设、选择和时间草稿保存在当前标签页，按账号、房号和房间创建时间隔离，依据 `seatIds` 对齐座位。分发时 `game.start` 提交完整 `configuration`，服务端复核席位、角色和设置。AI 主持房由房主提供房号开局，服务端生成随机配置。房主职务本身不授予魔典真相。
4. 裁决结果随机延迟在准备期成对保存最短与最长秒数，默认 0–0，开局冻结。结果就绪后按批抽取延迟，相关状态与日志一起送达。模型响应时间和送达延迟须分开排查，见[公开时钟](../../reference/platform/Logging.md)。
5. AI 主持使用选择 AI 时绑定的房主账号，转让房主不更换此绑定。AI 玩家使用开局时房主的账号配置。模型服务可能收到履行裁决所需的隐藏信息，开局前评估上游访问范围。自动主持失败会保留问题，先修复绑定账号的配置，再由现任有权限的房主触发 `storyteller.retry`。真人说书人的模式切换使用 `storyteller.control`，玩家本人夜间行动仍由本人回答。

### AI 模型配置

先由部署方持久注入 `TICKTALE_AI_CREDENTIAL_KEY`。格式为 32 个随机字节的 base64，可在受控终端用 `openssl rand -base64 32` 生成一次，交给密钥管理器保管。与验证站的身份摘要密钥分开备份，重启沿用原值。账号密钥按账号 ID 绑定并以 AES-256-GCM 加密。接口仅返回 `hasKey`。缺少主密钥时账号配置读取、保存返回 503 `ai-settings-unavailable`。旧密文无法解密时返回 409 `ai-settings-unreadable`，先核对原密钥，再决定是否整组重填所有 key 或明确清空。DELETE 无需解密。

| 使用者 | 操作与约束 |
| --- | --- |
| 管理员 | `GET/POST /api/admin/ai-presets` 列表和创建，`PATCH/DELETE /api/admin/ai-presets/:id` 编辑或永久删除。创建时检查活跃预设上限 50，名称 1–60 字符。可设置文档地址、完整 Chat Completions 接口地址和模型能力 |
| 管理员 | 在单项路径追加 `/disable`、`/enable`、`/cleanup` 并 POST。停用隐藏预设，原条目保留但 `available=false`、`baseUrl=null`。修订未变时重新启用可恢复。删除无法撤销。清理强制重填密钥 |
| 登录账号 | `GET /api/ai-presets` 获取可选项。`GET/PUT/DELETE /api/accounts/me/ai-settings` 读取、整组写入 1–5 条或清空。条目用 `id/presetId/model/apiKey/thinking/reasoningEffort/maxTokens`，按保存顺序选取可用凭据 |
| 登录账号 | `POST /api/accounts/me/ai-settings/test` 实际请求上游，使用单独限流键。检测不保存配置、不探测或改写预设能力。保存含可用个人密钥的配置后，来源切到 `personal` |

`baseUrl` 是请求的完整目标。按[地址策略](../../../packages/accounts/src/ai/base-url.ts)使用无凭据、查询或片段的绝对地址，公网用 HTTPS。明文 HTTP 限回环、私网 IP、localhost 和允许的内网域名，元数据和链路本地地址受阻。账号只能引用预设。地址修订 `revision` 从 1 开始，真实地址变化或执行 `cleanup` 会递增。仅更名、修改能力不改变地址修订。新增条目必须填 key，原条目留空只在同 ID、同预设且修订仍有效时沿用。修订不符后需重填，避免把旧密钥发往新端点。

**先确认请求参数，再判断是否超时。** 能力由[预设](../../../packages/accounts/src/ai-presets.ts)声明，账号不能覆盖。配置和运行时分别按以下规则处理。

- `capabilities.thinking` 表示支持思考开关，`reasoningEfforts` 声明支持的 `low/high/max` 档位。条目 `thinking` 可取 `auto/enabled/disabled`。支持开关时显式值优先，其次看有效的 `reasoningEffort`，有有效强度会解析为思考。都未指定且支持开关时默认关闭。仅支持强度时不会发送开关。任务策略还会根据风险和剩余时间调整。
- `maxTokens` 限制思考与最终答案共享的总输出，和预设可选的 `maxOutputTokens` 一样取 1–393216 的整数。省略条目选项沿用同 ID 的旧值，开关和强度用 `auto` 重置，输出用 `null` 重置。常规任务显式宿主值优先于账号值，未指定时默认值受预设上限收紧。显式值超过预设上限会在发送前失败。快速路径另取多个上限的最小值。
- [请求适配器](../../../packages/llm/src/client/chat-completion.ts)对 `isOpenAiReasoningModel` 识别的推理系列（如 o1、o3、o4、GPT-5 系列）使用 `max_completion_tokens` 并省略 `temperature` 和 `thinking`。官方 OpenAI 地址也省略 `thinking`。其他模型走 `max_tokens`，按支持情况发送参数。只有思考或被识别为推理模型且强度受支持时才发 `reasoning_effort`。推理型号判断影响传输字段和特定预算，不能据此推定本次玩家或说书人的有效思考模式。

### 请求和回合预算

以下均为无覆盖时的值。先核对任务、风险提示和实际思考模式，再看发出的输出上限、单次超时、模型总预算和房间剩余时间。**单次请求不能超过剩余总预算，回合也不能越过更早的业务截止时间。** 修复和切换凭据沿用原起点。

| 调用 | 默认输出 tokens | 单次超时 | 总预算或其他限制 |
| --- | ---: | ---: | --- |
| 普通玩家发言、常规行动，未启用思考 | 4096 | 15 秒 | 模型层 30 秒 |
| 玩家有效思考，常规路径 | 8192 | 60 秒 | 模型层默认 65 秒，计算式为 `max(60000, 思考单次毫秒数 + 5000)` |
| 无风险提示的轻量提名、投票 | 512 或 2048 | 非思考 30 秒，思考按思考单次值 | 快速路径按下述条件取上限，受表决、候选和房间窗口限制 |
| 带风险提示的提名、投票 | 常规路径 4096 或 8192 | 15 或 60 秒 | 有开关时启用思考，否则按可用强度等条件解析。不会统一限为 512 |
| 公开指控或辩护，剩余不足 8 秒 | 512 或 2048 | 仍受当前窗口约束 | 进入快速路径。低于法庭发言下限直接放弃发送 |
| 说书人普通 / 思考裁决 | 1024 / 4096 | 30 / 45 秒 | 同一次裁决总预算 60 / 90 秒，解析失败时可在该凭据上修复一次 |
| 连接测试普通 / 思考或推理型号 | 256 / 4096 | 10 / 30 秒 | 一次测试，只验证能取得有效回复 |

快速路径在支持开关时关闭思考。识别为 OpenAI 推理型号或本次实际仍启用思考时，决策上限 2048，其他为 512。再与显式宿主、账号、预设上限取最小值。紧急发言、推理型号、兜底提名、预取或不足 7 秒的投票等条件还可能选用已声明的 `low` 强度。带风险提示的决策走受保护的常规判断。详见[任务分类](../../../packages/llm/src/player/task-policy.ts)和[玩家 provider](../../../packages/llm/src/player/provider.ts)。

玩家每次逻辑调用最多两轮尝试。能确定的格式错误先在本地恢复，动作、候选与可见边界仍须通过校验。需要模型修复时，支持开关且没有风险保护的思考请求会关闭思考，按当前任务重新选择输出上限，沿用原回合起点。网络或 HTTP 失败可尝试备用凭据。超时或预算拒绝直接结束。说书人逐条检查可用凭据，单条可在解析失败后修复一次，受同一裁决总时限约束。对照[说书人 provider](../../../packages/llm/src/storyteller/provider.ts)和[连接测试](../../../packages/llm/src/client/connection-test.ts)。

#### 环境覆盖

以下十项使用十进制整数毫秒，允许 1000–600000，留空用默认策略。显式普通超时也会作为未指定思考超时时的后备值。需要两种模式采用不同值时应同时配置。

| 变量 | 默认与作用 |
| --- | --- |
| `TICKTALE_PLAYER_TIMEOUT_MS` | 常规非思考单次 15000，轻量决策 30000，显式值覆盖两者 |
| `TICKTALE_PLAYER_THINKING_TIMEOUT_MS` | 思考单次，依次取此值、显式玩家普通超时、60000 |
| `TICKTALE_PLAYER_TOTAL_BUDGET_MS` | 两种模式的模型总预算覆盖值。默认非思考 30000，思考按上式计算 |
| `TICKTALE_PLAYER_SPEECH_MIN_REMAINING_MS` | 非思考发言所需的窗口余量，默认 4000 |
| `TICKTALE_PLAYER_THINKING_SPEECH_MIN_REMAINING_MS` | 思考发言所需余量，默认 12000。公开指控和辩护另用 `courtSpeechMinRemainingMs`，默认 4500 |
| `TICKTALE_STORYTELLER_TIMEOUT_MS` | 普通裁决单次，默认 30000 |
| `TICKTALE_STORYTELLER_THINKING_TIMEOUT_MS` | 思考裁决单次，依次取此值、显式说书人普通超时、45000 |
| `TICKTALE_STORYTELLER_TOTAL_BUDGET_MS` | 覆盖普通和思考裁决总预算，缺省分别 60000 和 90000 |
| `TICKTALE_AI_ACTION_TURN_DEADLINE_MS` | 房间行动窗口初值 30000。显式配置会关闭行动窗口的思考自适应，即使写的也是 30000 |
| `TICKTALE_AI_OPTIONAL_TURN_DEADLINE_MS` | 房间可选任务默认窗口 60000，仍受任务、讨论和投票截止约束 |

未指定行动窗口时，非发言思考任务可在有效草稿期申请把窗口从原始起点延至至少「思考单次时限 + 5000 毫秒」，申请值也受显式总预算限制。实际取行动窗口、计划截止和其他硬截止的最早值。发言没有这一延长机制。例如默认思考发言的模型预算为 65 秒，只有 60 秒的可选窗口时会更早停止。剩余时间不足发言下限时不再发起请求。

`TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` 单独接受正安全整数。按完整 system 和 user 消息内容的 UTF-16 长度合计，超限报容量错误。留空关闭这项部署限制，仍受提示构造与上游容量约束。该项不能替代输出 token 上限。

**带发布清单时注意两项房间时限。** `TICKTALE_AI_ACTION_TURN_DEADLINE_MS` 与 `TICKTALE_AI_OPTIONAL_TURN_DEADLINE_MS` 会进入启动时的有效 timing。盖章器从仓库 [timing.json](../../../apps/server/src/application/ai-player/config/timing.json)计算摘要。环境把值改成与发布产物不同的数值，可能导致启动时玩家资料指纹不匹配。需让受控构建的配置与部署一致，再生成并验收同一份产物。

### 房间额度与免费体验

[房间调度](../../../apps/server/src/application/ai-player/runtime/player-timing.ts)按本局实际入座 AI 玩家数 `n` 计算。下表为没有额外宿主覆盖时的结果。[准入计数](../../../apps/server/src/application/ai-player/runtime/room-ai-budget.ts)按物理请求预留，局内“每日”按游戏的 `dayNumber` 分组。

| 限制 | 取值 |
| --- | --- |
| 全部玩家请求并发 | `min(12, max(6, n))`，同时至多一个提名请求 |
| 可选请求并发 | `min(4, max(2, ceil(n / 3)))`，还受全局可用槽位限制 |
| 可选请求数 / 游戏日 | `max(120, n × 25)` |
| 可选 token 预留 / 游戏日 | `max(3000000, n × 500000)`。按最终序列化请求的 Unicode 码点数估算输入，加实际请求的最大输出 |
| 主动私聊 | 每游戏日最多 5 组，同一对不重复开启，每组最多 2 次尝试，默认并发 1。另登记的阵营密谈每游戏日至多 2 个请求标识 |

必需任务无槽位时可排队等候或被取消。可选任务无额度时直接拒绝，未实际发送的预留可退回。估算额度与上游真实用量回执分开看，缓存输入已包含在输入总数中。排查发言稀少还要看房间发言节奏、实际频道、剩余时间和资格。见[玩家运行时](../../design/ai/player-refactor-architecture.md)。

[平台免费体验](../../../packages/accounts/src/ai-trial.ts)默认关闭。每个账号默认每天可调用 250 次，全站默认每天 3000 次，均在北京时间 04:00 自动刷新。管理员对单个账号的增减量每天生效，调整后最低为零。升级到 [0044](../../../packages/persistence/migrations/0044_account_ai_trial_daily.sql) 后，旧账号的累计次数不占用当日额度，全站当日用量和历史 Token 统计保留。

`maxAiSeats=0` 表示不额外限制 AI 席位，正值在提供 AI 席位数时检查。体验请求在实际发起时计次，有 usage 回执再记 token。此额度独立于房间调度。

- 管理员用 `GET/PUT /api/admin/ai-trial` 查看和保存通道、模型及额度，`POST /api/admin/ai-trial/test` 测试，`PATCH /api/admin/ai-trial/accounts/:id` 调整单个账号。预设可用、地址与修订有效、有模型名且能解密平台 key 时才能正常开通。
- `PUT /api/accounts/me/ai-settings/mode` 选择来源。显式 `trial` 被阻止时停止该来源的请求，不会悄悄扣个人 key。`personal` 使用个人配置。自动选择优先个人条目，再考虑已就绪的体验通道。设置页还会检查 `hasKey`，地址变更后应先确认旧条目已重填。
- 体验不可用时依次查总开关、预设修订、账号停用、账号余额、全站日额度及席位限制。AI 玩家上游持续出现 401、402、403 时查密钥、余额和模型访问权。[本局熔断](../../../apps/server/src/application/ai-player/runtime/room-ai-auth-breaker.ts)默认冷却 60 秒，凭据指纹变更可提前重置。避免连续点击重试。

## 生命周期与迁移边界

| 用户遇到的情况 | 可恢复范围与处理 |
| --- | --- |
| 联机掉线 | 原进程、房间与身份仍有效时重新订阅，取 `session.get` 和 `session.journal`。服务重启不能复原执行栈 |
| 游客联机 | 原浏览器独立 Cookie 和内存令牌，成功解析刷新活动时间。连续 24 小时无活动、退出、撤销或重启后失效。开游客身份和建房按来源分别每分钟 30 次，加入每分钟 120 次 |
| 游客线下说书 | 原浏览器的独立 Cookie 和 `guest_story_saves` 临时进度，连续 24 小时无活动后失效。磁盘 PGlite、PostgreSQL 可跨重启恢复，不能由游客编号恢复。两类游客按分钟清理 |
| 账号线下说书 | `live-storytelling` 支持多存档及版本校验，未完成档上限 20。`manual` 是手动模拟。备份或迁移前确认所需进度已写入持久存储，详见[线下说书](../gameplay/live-storytelling.md)和[模拟器](../gameplay/simulator.md) |
| 已结束或中断的对局 | 正式档案独立保存事件、参与信息、进度和结果。聊天只收录符合条件的开局后 `public` 消息。`direct`、`evil` 均不进入这条归档流，私聊内容也不能通过公共日志补读 |
| 含游客的正式档案 | 只供管理员查询。启动时及此后每日清理结束时间早于 90 天截止点的游客局，未结束或正好在截止点的记录不在这一轮删除。普通账号档案不适用此期限 |
| 胜率、角色统计与收藏 | 仅合资格的正式账号真人玩家局计分。最近 20 场及最多 20 场收藏是引用范围，裁剪引用不扣累计数据 |
| 管理员模型调试 | `TICKTALE_LLM_TRACE_RETENTION_DAYS` 默认 7 天，取正整数，每天按 24 小时计算。按调用开始时间清请求、响应、解析、执行和错误正文，保留元数据及到期标记。含游客的联机局模型跟踪只用单局内存仓储 |

[终局处理](../../../apps/server/src/application/create-application.ts)先完成归档，随后判断计分资格。**开局成员含游客，哪怕是未入座观众，整局也没有普通账号个人复盘或个人战绩。** 真人账号和游客同桌也按此规则。含 AI 玩家、单设备模拟和线下说书不计战绩。仅主持为 AI、玩家全为真人账号的合资格正式局仍可计分。中断的对局不产生正常终局战绩。

### 数据中心与档案排查

- 房间管理默认显示当前联机房间，也可以切换到历史房间。对照同一实例的对局编号，避免按重复房号合并不同桌。升级前已经关闭且没有任何对局证据的房间无法补齐。详见[房间与对局](../../reference/platform/archives.md#房间管理与对局的对应关系)。
- 数据中心按北京时间发牌日统计，支持自选 1 至 90 天。可按玩法、身份、推进阶段或中断原因打开对局记录。判断持续使用时结合最远天数、存活人数和每 5 分钟的操作分布，参见[统计口径](../../reference/platform/archives.md#数据中心的统计口径)。
- 「用户分析」的游客编号按玩法分别去重，统计所选时段内首次创建或有成功手动操作的编号。点击「有操作的编号」可筛选明细。恢复结果单独用于排查存档问题。
- 独立 IP 按所选日期内联机和线下说书的成功手动操作去重。点游客的「查看 IP」或搜索 `#游客编号`、`@用户名`，再点脱敏地址查看同 IP 的其他身份。只向管理员提供查询，关联记录按 90 天清理。
- [0057](../../../packages/persistence/migrations/0057_activity_networks.sql) 创建关联表与本库专用密钥。直连取对端地址。经本机 Nginx 代理时，服务需监听回环地址，`/api/` 和 `/ws` 都应以 `proxy_set_header X-Real-IP $remote_addr` 覆写来源。没有可信地址时跳过 IP 记录，仍统计成功操作。不使用客户端提交的转发链。
- 近 5 分钟活跃按查询时刻回看，要求编号未关闭且有成功操作。登录态校验、快照和日志读取、重连、回放、失败请求或系统结算不能据此算一次成功手动操作。未开局明细在关闭或距最后操作满 1 小时后隐藏，无操作时从创建起算。列表筛选与隐藏不改变顶部统计。
- 建房、加入按成功次数。开局以实际发牌的对局编号计一次，按开局日归属，区分进行中、完成和中断。按游客编号、房号、剧本、开局人查找时再核对 `gameId` 和时间，房号可以复用。发牌席位数不能推定线下实际到场人数。
- [0043_unified_archive.sql](../../../packages/persistence/migrations/0043_unified_archive.sql)将旧游客对局合入 `game_records`，旧摘要不足时保留不完整标记。先备份，迁移因身份、来源或结果冲突停止时核对两侧原记录，不能清库重试或编造缺失事件。更早的迁移负责历史档案回填、预设能力和验证码设置，不能仅应用最后一个 SQL。
- [0045](../../../packages/persistence/migrations/0045_game_interruption_reason.sql) 记录每局的中断原因，[0046](../../../packages/persistence/migrations/0046_guest_story_saves.sql) 保存游客进度。数据中心的「用户分析」可展开「已中断 · 原因」并按原因查看对局。恢复结果按重新进入请求数统计，未找到进度可能是浏览器缺失凭据或存档过期，不能据此认定玩家主动退出。
- 主服务启动会恢复游客统计状态，先清理过期游客进度，再将没有可恢复游客存档的遗留 `running` 档案标记为 `interrupted`，遗留 `pending` 模型请求转为 `cancelled`。模型正文到期在启动和每分钟检查。管理员从 `/api/admin/llm-requests` 查同一 `requestId` 下各次 `attemptId`，区分网络、解析和执行结果。导出可能含隐藏身份与裁决资料，按受限数据保管。

底层条件、存档冲突、成员投影、管理员身份过滤和清理外键参见[档案与生命周期](../../reference/platform/archives.md)。访问量口径见[统计实现](../../../apps/server/src/application/records/mode-usage.ts)。

## 手动部署

### 发布前检查

生产使用 [deploy 工作流](../../../.github/workflows/deploy.yml)，触发器只有 `workflow_dispatch`。在 GitHub 的 Actions → deploy → Run workflow 选择目标分支和提交来源，确认最终运行的完整提交号。推送分支或标签不会自动部署。工作流使用 `deploy-production` 并发组，不取消正在进行的发布，作业上限 20 分钟。

1. 确认本次是否适用默认布局。部署用户能写 `/home/admin/ticktale`、`/srv/ticktale/apps/web/dist` 和备份目录，能够非交互查询、停止和启动 systemd 服务 `ticktale`。两个部署目录都要存在。需要 Bash、Node、flock、rsync、tar、curl 等工具。当前脚本只为默认本地 `.data/ticktale` 提供配套数据恢复，运行实例缺此目录会拒绝准备。
2. 核对工作流 Secrets 中的 `SSH_HOST`、`SSH_PORT`、`SSH_USER`、`SSH_KEY`。生产环境由服务管理器提供，保留原主密钥、验证摘要密钥、Cookie 与外置文件路径。检查可用空间能容纳代码和网页快照及停机后的数据包。备份可能包含旧配置、密文、账号资料和日志，应限制访问。
3. 在目标主机查看当前健康和发布状态，安排停机窗口。先通知玩家、等待已有局结束或确认能接受中断。自定义存储、外置证书或媒体节点单独评估停写、备份和版本兼容。已有手动维护标记时记录归属。

```sh
systemctl is-active ticktale
curl -fsS http://127.0.0.1:8787/api/health
curl -fsS 'http://127.0.0.1:8787/api/health?release=1'
```

[发布门禁](../../../apps/server/src/infrastructure/release-gate.ts)报告 `schema`、`processStartedAt`、`build`、`draining`、`verifying`、`drained` 和 `active.ordinary/simulator`。没有发布清单的开发进程可出现 `build: null`。`draining` 表示存在 `.data/.release-drain`，普通局和模拟器不能开新局。`drained` 要求同时处于排空状态且两类活动对局均为零。它不统计在途模型请求。`verifying` 只在带验收标记启动时生效，期间业务 HTTP 返回 503 `game-busy`，仅放行健康路由，已认证游戏与语音连接也不能正常建立。

### 运行 deploy 工作流

| 步骤 | 实际执行与通过条件 |
| --- | --- |
| 构建与盖章 | Ubuntu 24.04 runner、Node 26、pnpm 10.8.1。在独立产物目录排除仓库元数据、本地数据、环境和旧依赖等，用冻结锁文件安装，`pnpm build` 校验 Wiki 并构建 Web。`node scripts/ai-release.mjs stamp "$GITHUB_SHA"` 写出服务端和 Web 两份清单 |
| SSH 前验收 | [启动冒烟](../../../scripts/ai-release-smoke.mjs)通过 tsx 在随机环回端口启动真实 `createServer`，内存存储，不载入生产库或凭据。总超时 60 秒，健康请求超时 10 秒。要求 HTTP 200、`ok=true`、`storage=memory` 且 `release.build` 深度等于本次清单。再执行盖章器测试和远端脚本演练 |
| 取得事务 | 上传[远端脚本](../../../scripts/ai-release-remote.sh)为 `/home/admin/.ticktale-deploy.sh`。`deployment_id` 由运行编号、短横线和尝试编号组成。每次调用取得文件锁，跨 SSH 调用由 `.ticktale-deploy-owner` 标识所有者，另有对应事务状态目录 |
| `prepare` | 只接受 `active` 或 `inactive`。检查目录、事务、重复数据包和残留验收标记。记录原有运行状态，按需创建 `.data/.release-drain`，尊重已有排空标记。**不等待 drained，也不等待模型完成。** 原样快照服务器目录（排除 `.data`）和 Web，到 `/home/admin/backup/ticktale-previous-release/server`、`web`，写入 `deployment-id`。停服务后把 `.data` 打成 `/home/admin/backup/data-deploy-$deployment_id.tgz`，用 `tar tzf` 检查可读后标记 `prepared` |
| 同步 | runner 分别用 `rsync -azc --delete` 同步服务器产物和独立静态目录。服务器同步排除 `.data`、`.env`、`.env.*` 等，Web 目录按本次产物镜像。发布目录外的独立文件不随这一步恢复 |
| `apply` 启动前 | 确认事务归属和 `prepared`。`cmp -s` 要求 `apps/server/release.json` 与公开 Web 根的 `release.json` **逐字节相同**，`revision` 必须等于传入 SHA 且为 40 位小写十六进制。独占写入 `.data/.release-verify` 后启动服务 |
| 进程启动 | 读取六字段清单，校验提交号、当前 `playerProtocol` 和四个 64 位小写十六进制摘要。服务实际加载玩家内容与有效 timing，复算 `playerBundleSha256` 并比对，失败则拒绝启动 |
| `apply` 运行验收 | 循环请求本机 `/api/health`，至多 30 次，每次失败后等 2 秒。再以 3 秒超时请求 `/api/health?release=1`，要求 `release.schema === 1`、`draining === true`、`verifying === true`，以及 `release.build` 与服务端候选清单深度严格相等 |
| 提交与开放 | 先落 `committed`，再仅解除本事务创建且内容匹配的排空标记、撤销本次验收标记、释放所有权。成功输出 `DEPLOYMENT_HEALTH_VERIFIED`。已有人工排空会保留，需由原维护方按计划解除 |

直接升级不要求旧实例的清单或公网预览先通过核验。远端验收**没有调用** `ai-release.mjs verify`，也不会全树重算服务器和公开 Web 摘要、请求公网站点或强制 `drained=true`。本机健康检查成功后，仍应复查 `verifying=false`、排空状态符合预期、提交号正确，并从实际网页验证静态资源、登录、刷新和 WS 重连。需要核实全树一致性时用下文的独立复算。

### 失败与恢复

1. 在 runner 冒烟或测试失败时先修复候选。SSH 部署尚未开始，不需要恢复生产数据。若已进入 `prepare`、同步或 `apply`，查本次运行编号、尝试编号和远端事务所有者。runner 的退出处理覆盖准备、两次同步和启动，准备脚本本身还有失败恢复。
2. 未到 `prepared` 时，恢复逻辑按原服务状态和本次标记收尾。已准备且未提交时，先核对快照 `deployment-id`、两个目录和数据包可读性，再停机，按配套快照恢复代码、网页和整个 `.data`。曾有本地数据库时检查目录存在。用 rsync 校验恢复后的代码树（排除 `.data`）与 Web 树。数据包的可读性和数据库目录检查不能证明每条业务数据正确。
3. 原先运行的服务恢复启动并通过普通健康检查，原先停机则继续停机。只解除本事务持有的标记和所有权。恢复成功可见 `PAIRED_ROLLBACK_OR_UNCHANGED_SERVICE_VERIFIED`。再次查询健康状态、存储和关键账号、档案，确认人工维护状态符合预期。
4. SSH 中断或自动恢复失败时，先确认没有 runner 仍在同步。以下命令仅用于已核对的、未提交且仍由本次 ID 拥有的事务。它会恢复配套数据，执行前核实时间点和备份，切勿混用不同次发布的目录和压缩包。

```bash
cd /home/admin
deployment_id=$(cat .ticktale-deploy-owner)
printf '当前发布事务 %s\n' "$deployment_id"
cat backup/ticktale-previous-release/deployment-id
sudo systemctl show --property=ActiveState --value ticktale
```

确认上述 ID、运行日志和事务阶段一致后，在同一终端执行。

```bash
bash /home/admin/.ticktale-deploy.sh rollback "$deployment_id"
```

事务已提交时，重复 `rollback` 不会撤销已开放的版本。若必须回到上一版本，重新安排停写，先保全当前整组恢复点，再核对同一次的代码、Web、数据库和对应密钥，成套恢复并验收。数据库会退回快照时刻，之后的新写入可能丢失。远端固定目录仅保留一组上一版代码和网页，下一次准备会更新它。

### 发布指纹不匹配

[清单工具](../../../scripts/ai-release.mjs)的 `stamp` 用于受控构建。独立 `verify` 重新计算本地实际文件，再分别与服务器和指定 Web 目录的清单作结构化严格比较。下面在默认生产目录操作，输入来自本次成功构建记录的完整小写提交号。

```bash
cd /home/admin/ticktale
read -r -p '输入构建的完整提交号 ' revision
node scripts/ai-release.mjs verify "$revision" /srv/ticktale/apps/web/dist
```

| 不匹配字段 | 核对对象 |
| --- | --- |
| `revision`、`playerProtocol` | 本次完整提交号和 `ticktale-ai-player`。玩家输入输出协议与游戏 WS v19 分开核对 |
| `serverSha256` | 根和服务端包清单、锁文件、服务端源码、持久化迁移、说书人资料、工作包清单与源码、知识目录 |
| `webSha256` | Web 根全部文件，排除根的 `release.json`。当独立参考副本 `apps/web/dist` 仍匹配原值时，诊断可列出新增、缺失及变化的文件 |
| `knowledgeSha256` | [知识清单](../../../packages/content/knowledge/manifest.json)解析后重新序列化的摘要 |
| `playerBundleSha256` | 玩家协议、提示摘要、资料摘要、规则摘要、规范化时序。检查[提示清单](../../../packages/llm/content/player/manifest.json)、[内容清单](../../../packages/content/manifest.json)、[角色索引](../../../packages/content/knowledge/roles-index.json)、[逐角色文章](../../../packages/content/knowledge/roles/)、交互规则、策略、行动、说书人资料及人设 |

玩家知识索引的正式路径是 `packages/content/knowledge/roles-index.json`，逐项读取 `packages/content/knowledge/roles/` 下与角色 ID 同名的 JSON。追踪资料来源见[提示词文本来源](../../reference/ai/AIPromptTextSources.md)。静态复算成功而进程仍报玩家资料指纹不一致时，对照[实际加载器](../../../apps/server/src/application/ai-player/runtime/player-content.ts)、启动时序与环境覆盖。先保存差异，再从可信产物恢复一致的文件。禁止在生产目录重新盖章掩盖漂移。

独立预览放在 `/srv/ticktale/previews`。在现有 Nginx 站点的 `server` 块引入[预览片段](../../../deploy/nginx/ticktale-previews.conf)，`/new-lobby.html`、`/lobby-demo/` 先查正式文件，再查预览目录。`/lobby-demo` 以 308 补尾斜杠。保留现有点文件拒绝规则，执行 `nginx -t` 后平滑重载并核对内容。手工上传到正式 Web 根会改变摘要，也可能在下次同步中被删除。

### 停服期间的维护公告

管理员在「后台管理 → 站点内容 → 公告与更新」或 `#admin/notices` 新建维护、更新日志和站内公告。保存草稿后可继续编辑，预览并确认后立即或定时公开。第一次升级会将非空的原「站内提醒」保留为重要站内公告。撤下或归档会停止公开，已有操作仍可在历史中查看。

新建或编辑时可勾选「置顶公告」。已发布或预约发布的公告也可以在列表的「…」菜单中置顶或取消置顶。置顶在发布后生效，维护和站内公告会在「全部」及对应分类置顶，更新日志仅在「更新日志」分类置顶。多条置顶按发布时间从新到旧排列。站内公告到期后自动回到普通排序。单独调整置顶不会重新提醒玩家。

新建或编辑「维护公告」时，写明北京时间、受影响的玩法、重启是否中断联机对局，以及玩家应提前完成的操作。公告发布后即可在公告中心阅读。

展开默认折叠的「提醒策略」可单独调整这篇公告的横幅，也可点「恢复默认」。分钟数和小时数均填整数。房间内的所有提醒仅在发牌前生效。发牌后即使进入维护时段，也不会在对局中显示公告。

| 提醒 | 默认值 | 可调整范围 |
| --- | --- | --- |
| 大厅横幅 | 发布时显示 | 可改为维护前 0 至 10080 分钟显示，填 0 表示维护开始时显示 |
| 房间首次提醒 | 提前 60 分钟 | 提前 1 至 10080 分钟，仅提醒受影响的房间 |
| 房间再次提醒 | 提前 15、5 分钟 | 移除全部节点可关闭。最多填 8 个互不重复的正整数，均须小于首次提醒的提前分钟数 |
| 维护开始时再次提醒 | 开启 | 关闭后，维护开始时不会重新展开房间里已收起的横幅 |
| 取消维护后的大厅横幅 | 显示 24 小时 | 0 至 720 小时，填 0 表示不显示 |

维护改期、影响范围或提醒策略变化后，相关玩家会按新安排再次收到提醒。只修改文案不会重新展开玩家已收起的提醒。提醒不会阻止开局或要求确认。超过预计结束时间会显示「等待确认恢复」。确认业务可用后，选择「已恢复服务」并点击「完成并撤下」。确认后公告立即从大厅和公告中心撤下，后台保留操作历史。公告和静态页均不控制服务重启、重连或跳转。

新建更新日志时，后台默认填入构建时根目录 [package.json](../../../package.json) 的版本号。可手动修改，确认对应功能上线后再发布。通过已完成维护的操作菜单可以撰写关联日志。公开日志不显示已撤下的维护链接。

大厅和「关于本站」显示最近公开发布的更新日志版本号，按发布时间选取。置顶或编辑旧日志不会改变发布顺序，预约日志到点公开后才生效。页面可见时每分钟刷新公告，重新聚焦页面也会刷新。没有公开更新日志或公告服务不可用时，显示构建版本号。

**一次性配置。** 将[独立页面](../../../deploy/nginx/maintenance.html)和[精确路径配置](../../../deploy/nginx/ticktale-maintenance.conf)安装在发布目录之外。下例从仓库根执行，假设部署用户为 `admin`。按实际环境调整用户、目录及站点配置。Nginx 只需读取，部署用户须能在该目录写入和替换文件。不要把整个目录映射到公网。

```bash
sudo install -d -o admin -m 0755 /srv/ticktale/maintenance
sudo install -m 0644 deploy/nginx/maintenance.html /srv/ticktale/maintenance/maintenance.html
sudo install -m 0644 deploy/nginx/ticktale-maintenance.conf /etc/nginx/snippets/ticktale-maintenance.conf
```

在现有站点的 `server` 块加入 `include /etc/nginx/snippets/ticktale-maintenance.conf;`，执行 `sudo nginx -t && sudo systemctl reload nginx`。保留站点原有的安全响应头和点文件保护。自定义外置目录时同步调整片段中的 `root` 和部署脚本环境变量 `TICKTALE_MAINTENANCE_DIR`。页面或配置更新后需重新安装对应文件。检查 `/maintenance.html` 返回 HTML，`/maintenance.json` 在没有快照时返回 404，有快照时返回 JSON，两者均带 `Cache-Control: no-store`。独立页面优先读取公开接口，接口不可用时再读取有效快照，均失败时提示暂时无法确认维护安排。

**发布与回退。** 工作流在 `prepare` 完成代码备份、服务仍运行时，用上一版的[快照脚本](../../../scripts/maintenance-snapshot.sh)读取本机 `GET /api/notices/maintenance`，超时 2 秒。ZIP 脚本在重启前执行相同步骤，`--no-restart` 跳过。脚本只写入已公开、临近或正在维护的公告，先写同目录临时文件再原子替换。缺少目录、旧版本不支持、无匹配公告或取数失败均可继续部署。首次从不支持公告的版本升级时没有停机快照。部署成功或工作流回滚完成后，只清理本次写入且未被改动的文件。中断或恢复失败时，客户端按 `expiresAt` 忽略过期副本。下次保存可覆盖已过期快照。

**验证。** 在独立验收站发布一条临近的维护公告，以部署用户执行下列命令。等待脚本写入后，核对内容没有草稿、撤下项、其他类型公告或操作人信息。在浏览器开发者工具中仅屏蔽 `/api/notices/maintenance` 请求并打开 `/maintenance.html`，应看到带保存时间的公告。清理后重新加载应提示暂时无法确认，解除屏蔽后应恢复实时公告。已有其他发布或手动快照时先等其结束。

```bash
read -r -p '输入验收站域名 ' site
state=$(mktemp -d)
bash scripts/maintenance-snapshot.sh publish "$state"
curl -i "https://$site/maintenance.json"
read -r -p '浏览器确认快照后按回车清理 ' _
bash scripts/maintenance-snapshot.sh clear "$state"
rm -f -- "${state:?}/maintenance-owner"
rmdir -- "$state"
```

### 单独使用 ZIP 脚本

[deploy.sh](../../../deploy.sh)支持部署用户从完整仓库 ZIP 同步源码、安装、构建、发布 Web 并重启，运行 `bash deploy.sh --help` 查看选项。直接以部署用户执行，不能以 root 运行整个脚本。`--check` 增加类型检查，`--no-restart` 会留下新网页与旧服务进程并存。默认源目录和网页目录与工作流相同，`TICKTALE_REPO_DIR`、`TICKTALE_WEB_DIR`、`TICKTALE_SERVICE` 可覆盖。`TICKTALE_PORT` 只影响本机探测。

该路径会先同步源码，镜像删除范围和排除项与工作流不同，尤其要把运行环境文件与秘密独立保管。它排除 `.data`，默认仅备份非空的旧静态目录到 `.deploy-backups/web-dist`。公网响应异常只告警，重启后检查 systemd 状态与本机 `/api/config`。脚本没有上述配对盖章、验收门禁或整套自动回退。需要这些保证时使用 deploy 工作流。两条路径的锁不同，避免同时执行。

## 检查与服务运行

按影响范围从仓库根选择命令。下表中构建、测试和演练都应在开发或独立验收环境执行。

| 场景 | 命令与检查点 |
| --- | --- |
| 服务启动 | `pnpm --filter @ticktale/server start`，使用进程环境，运行主入口，不监听源码变更，不提供静态文件 |
| 内容与构建 | `pnpm content:check` 检查 Wiki 和服务端玩家内容。`pnpm build` 校验 Wiki 并构建 `apps/web/dist` |
| 类型与行为 | `pnpm typecheck`、`pnpm test:server`、`pnpm test:web`，确需全工作区时用 `pnpm test` |
| 发布演练 | `node --test scripts/ai-release.test.mjs` 检查清单工具。Linux 下 `pnpm test:deploy` 调用[远端演练](../../../scripts/ai-release-remote.test.sh)，覆盖旧版升级、维护快照的过滤与归属、清单分裂、健康失败、停机初始化和配套恢复。文件、锁和归档使用真实工具，服务与 HTTP 采用测试替身 |
| 服务异常 | 先看 `systemctl status ticktale`、`journalctl -u ticktale -n 100 --no-pager`、本机健康与发布状态。再查目录锁、配置、迁移、资料摘要或代理。排查材料中隐去 Cookie、密钥、邀请码和未公开对局信息 |

进一步定位可查[工程架构与导航](../../reference/platform/GameArchitecture.md)、[协议与主持恢复](../../reference/platform/CommunicationAndStorytellerDevelopment.md)及[AI 说书人](../../design/ai/storyteller.md)。
