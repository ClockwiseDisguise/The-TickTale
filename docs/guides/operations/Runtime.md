# 统一运行指南

本文件是当前运行、初始化与部署边界的依据。服务端唯一产品入口为 `apps/server/src/main.ts`，组合工厂为 `createServer()`；账号、房间、准备、游戏和说书人控制共用该实例。浏览器只显示授权投影并提交命令。

普通联机房可选启用[公共语音](PublicVoice.md)，包含本机联调、双机配置、按房间放行和在线停用步骤。

## 房主与说书人

进入房间时，前端先等待服务器的首份授权状态。状态未到达只显示同步或重连提示；确认房间与主持身份后才显示对局工作台，避免建房后短暂跳到错误界面。

在大厅选择新建或加入房间，未注册用户可以从登录页进入「游客联机」。创建房间后由建房者担任未入座的真人说书人。成功弹窗展示房间 ID，可点「邀请」分享，或等待片刻自动进入。注册账号担任房主时可将主持交给 AI，再自行入座或管理全 AI 对局。AI 说书人不占玩家座位，每个 AI 玩家各占一个玩家席。真人主持可转让给其他未入座成员。

普通房间在准备期支持更换主持。房主可以在「房间成员」中收回主持、交给 AI，或转交给其他真人成员。现任真人说书人也可以将主持转交给另一位真人。接任真人说书人时会让出其玩家座位；选择 AI 主持时，房主可以自行决定是否入座。入口和权限可对照[成员面板](../../../apps/web/src/features/game/room/RoomMembersPanel.tsx)与[房间管理器](../../../packages/room/src/room-manager.ts)。

房主管理房间成员。AI 房主还可以设置公开剧本、人数与准备期时间。AI 房由房主点击「开始对局」，服务端生成并校验随机角色配置。已入座的房主收到自己的角色、行动与日志。魔典、逐座角色配置和说书人裁决参考信息按说书人权限提供。

AI 说书人使用选择主持时房主的账号模型配置，转让房主管理权后仍使用该账号配置。请先在账号设置中保存可用模型。每次裁决重新读取凭据，因此修改配置后可以在房间的「AI 主持」页重试。调用方应理解模型服务会接收裁决所需的隐藏信息，能够访问上游请求日志的人也能看到这些信息。

AI 自动处理裁决，并在无待办时推进首夜、黎明、处决和入夜。讨论、提名、辩论与投票使用房间时间设置。公开能力声明由服务端允许进入既有规则校验。模型失败保留原问题并暂停主持，房主可以重试。玩家的夜间行动保留给本人，掉线后重连继续作答。

房间 [WebSocket 协议](../../../packages/protocol/src/version.ts)为 v19，前后端需要一起发布。房间领域、公开投影和管理投影均使用必填的 `storyteller`：`{ kind: 'human', accountId }` 或 `{ kind: 'ai' }`。已删除 `storytellerId`、待选主持状态和旧身份回退分支。建房请求不接受主持类型，创建后房主即为真人说书人；`room.chooseStoryteller { roomId, kind: 'human' | 'ai' }` 用于切换主持方式，重复当前选择幂等。单人模拟的 AI 模式显式选择 AI 主持，手动模式与 room-lab 的真人选择已是幂等空操作，见[模拟器说明](../gameplay/simulator.md)。

AI 重试使用独立的 `storyteller.retry { roomId }`，仅当前 AI 房主可在主持失败时调用。重试保留原问题和 AI 身份、递增控制版本并重新处理，不切换人工/自动模式；失败以外状态拒绝重试。`storyteller.control` 用于真人说书人的处理模式控制。

## 首次启动

准备阶段可设置“裁决结果随机延迟（秒）”，最短值与最长值一起保存。真人房由说书人设置，AI 房由房主设置。所有房间默认 `0–0`，也可设置例如 `10–30`。开局冻结该区间，合法结果就绪后每批抽取一次延迟，再将结果、日志及关联状态放行。单人模拟和手玩 CLI 使用同一规则。该公开设置独立于真人的私有角色草稿，保存成功后才可开局。

使用 Node.js 22.12 或更高版本与 pnpm 10.8.1，在仓库根目录的交互终端执行以下命令。

```powershell
pnpm install --frozen-lockfile
pnpm account:create --username keeper --email keeper@example.com --display-name "说书人"
pnpm dev
```

账号命令会遮罩输入密码，密码需满足当前 accounts 策略（8–128 个 Unicode 码点）。用户名为字母开头的 3–32 位 ASCII 字母、数字或下划线。没有预置账号或共享密码。命令通过服务器的存储访问创建普通账号（`role=user`），使用领域校验并释放连接；它不授予后台管理权限，也不需要开放公开注册。为每个参与者分别创建账号。

后台管理接口要求账号 `role=admin`。提权与降权只在服务器上通过 CLI 完成：`pnpm account:role --username USER --role admin`（或 `--role user`），网页端不提供角色修改入口。角色变更在目标账号下一次 HTTP 请求时生效，无需重新登录。

停用账号使用 `pnpm account:disable --username USER`（先停止正在使用同一存储的服务端）。命令把账号置为 disabled，并删除其收发的待处理好友申请；已有会话在下一次请求时失效，重新启用需再次登录。命令幂等，账号不存在时以 `account-not-found` 失败。恢复账号也可由管理员通过后台接口 `PATCH /api/admin/accounts/:id/status` 置回 `active`，旧会话同样需要重新登录。

管理员还可在后台修改账号邮箱与重置密码：`PATCH /api/admin/accounts/:id/email`（请求体 `{ email }`，沿用注册时的邮箱规范化与服务商白名单，冲突返回 `409 email-taken`）与 `POST /api/admin/accounts/:id/reset-password`（请求体 `{ password }`，按注册密码策略校验后直接写入新摘要）。重置密码会撤销目标账号已有的全部登录会话（管理员重置自己的密码时当前会话同样失效），之后需要重新登录。为避免接管管理员身份，管理员不能重置其他管理员账号的密码（自己的密码可以重置）。

默认 PGlite 目录为仓库 `.data/ticktale`，与启动时工作目录无关。**执行账号命令前先停止正在使用同一目录的服务端**，待命令退出再启动；不要由独立进程同时打开本地数据库。CLI 与服务端必须使用相同的存储配置。非交互环境可由秘密管理工具注入 `TICKTALE_ACCOUNT_PASSWORD`，命令结束后移除；不要把密码写入命令参数、仓库或共享日志。CLI 拒绝内存存储及临时 PGlite。

`pnpm dev` 同时启动 Vite 与唯一后端，退出时清理所启动的子进程。浏览器访问 <http://127.0.0.1:5173>；后端默认 `127.0.0.1:8787`。也可在两个终端分别执行 `pnpm dev:server`、`pnpm dev:web`，两种方式运行相同入口。不要重复启动同一后端或同时打开同一 PGlite 目录。

## 环境变量与存储

`pnpm dev` 与 `pnpm dev:server` 会在 `apps/server/.env` 存在时自动载入（`--env-file-if-exists`，需 Node ≥ 22.9）；文件不存在时按纯进程环境启动。已设置的进程环境变量优先于文件值。`start` 与账号 CLI 不载入该文件。`apps/server/.env.example` 是配置参考。PowerShell 示例：

```powershell
$env:TICKTALE_STORAGE = 'pglite'
$env:TICKTALE_PGLITE_DATA_DIR = 'D:/TickTaleData/accounts'
# 先在此配置下执行 account:create，退出后再启动
pnpm dev
```

| 适配器 | 配置 | 保留的数据 |
| --- | --- | --- |
| PGlite（默认） | `TICKTALE_STORAGE=pglite`；目录默认 `.data/ticktale`，可用 `TICKTALE_PGLITE_DATA_DIR` 覆盖 | 账号资料、档案、战绩与调试记录跨重启保留；会话在内存，重启后重新登录；启动自动迁移 |
| 内存 | 显式 `TICKTALE_STORAGE=memory` | 账号和会话随进程丢失；仅用于临时开发或测试；不能用持久账号 CLI 初始化 |
| PostgreSQL + Redis | `TICKTALE_STORAGE=database`、`DATABASE_URL`、`REDIS_URL` | PostgreSQL 保留账号资料、档案、战绩与调试记录，Redis 保留会话并应用有效期；按需以 `TICKTALE_MIGRATE_ON_START=true` 启动迁移 |

省略或留空 `TICKTALE_PGLITE_DATA_DIR` 均使用默认持久目录，并不切换为内存。相对自定义路径由运行进程解析，跨 CLI/服务端使用时优先指定相同绝对路径。首次使用新 PostgreSQL 数据库需先准备 schema，或在执行账号初始化前设置 `TICKTALE_MIGRATE_ON_START=true`；账号命令也使用相同迁移配置。数据库适配器是同一运行时的存储选择，不是另一套账号或游戏服务。外部 PostgreSQL/Redis 的连接与部署需在目标环境验收。

`HOST`、`PORT` 可更改后端监听地址；Vite 当前将 `/api` 和 `/ws` 代理至固定的 `127.0.0.1:8787`，更改监听时需同步修改代理或部署转发配置。会话有效期默认 7 天；Cookie、CORS、限流和体积上限的变量见 `.env.example`。本地 HTTP 使用默认非 Secure Cookie；HTTPS 部署设置 `TICKTALE_SECURE_COOKIES=true`，前后端不同源时配置精确的 `TICKTALE_CORS_ORIGIN`。

### AI 模型配置

提名与投票使用轻量决策：输出最多 512 tokens，同时遵守更小的宿主、账号与预设上限；预设声明支持思考开关时，这两类任务强制关闭思考，默认单次和回合时限为 30 秒。模型仍可读取已有笔记，决策契约禁止重写笔记；附带的违规笔记可由弹性校验舍弃，合法动作继续严格校验。决策请求精简人设话术字段，并保持同席位的 `system` 前缀一致。

AI 玩家会先尝试在本地恢复回复格式：保留合法答案，按字段舍弃无效的记忆、策略或情绪更新；支持完整 JSON 围栏、误放在 `update.answer` 的唯一答案，以及完整答案之后漏写的外层对象右括号。无法明确恢复时才使用原有格式重试。请求详情中的解析结果以 `recovery.fixes` 记录恢复原因。恢复后的内容仍经过严格动作、候选和发言边界校验，过期或阶段不符的行为仍会拒绝。

每个账号可通过 `GET` / `PUT` / `DELETE /api/accounts/me/ai-settings` 保存最多 5 条 OpenAI 兼容模型条目（`presetId`、`model`、`apiKey`、`thinking`、`reasoningEffort`、`maxTokens`，顺序即回退顺序）。请求中的地址不再是账号输入，只能引用管理员维护的预设；已登录账号通过 `GET /api/ai-presets` 获取可选项。管理员通过 `GET` / `POST /api/admin/ai-presets`、`PATCH` / `DELETE /api/admin/ai-presets/:id` 与 `POST /api/admin/ai-presets/:id/disable`、`/enable` 管理预设：删除为物理删除且引用它的条目立即不可用，禁用可重新启用；`POST /api/admin/ai-presets/:id/cleanup` 在地址不变时强制清理账号侧旧 key。账号设置页支持保存配置与测试连接；AI 房间绑定选择 AI 时房主的模型配置。

模型能力由管理员在“后台管理 → AI 服务预设”中声明，适用于引用该预设的所有模型；同一地址下的模型能力不同时，可以拆成多个预设。系统不再依据域名或模型名推断能力。`capabilities.thinking` 表示支持 `thinking.type` 开关；`capabilities.reasoningEfforts` 列出支持的 `low`、`high`、`max` 档位，可独立于开关配置；可选的 `capabilities.maxOutputTokens` 声明模型最大输出，范围 1–393216。创建或修改预设时可传完整 `capabilities` 对象，仅修改能力不递增地址修订号、不清除账号密钥。账号页、连接测试、AI 玩家与说书人请求都使用该预设的声明，账号不能自行提交能力覆盖。

`thinking` 是账号条目的三态选择：`auto`（跟随默认）、`enabled`、`disabled`。只有预设声明支持思考开关时才发送对应 `thinking.type`，默认模式未选明确强度时使用 `disabled`；未支持开关时账号页禁用该控件，后端忽略保留的旧开关值。只有显式开关才写入账号加密载荷，`auto` 不落盘。

`reasoningEffort` 是账号选择的思考强度：`auto`、`low`、`high`、`max`。只有所选档位包含在预设声明中才发送 `reasoning_effort`；未声明任何档位时禁用强度选择。支持开关时，显式关闭思考优先；仅支持强度参数时不发送 `thinking`，并忽略旧开关值。指定有效强度会启用思考预算，但强度不是独立思考 token 上限。修改预设后重新打开或刷新账号设置页，即可读取最新能力。

`maxTokens` 是思考与最终答案共享的总输出上限，整数范围为 1–393216，仍受供应商实际模型限制；不会为最终 JSON 预留固定额度。省略新字段沿用同 id 的旧值；`reasoningEffort: 'auto'` 和 `maxTokens: null` 分别恢复默认。页面总输出上限留空会发送 null，连接测试使用相同设置且不修改已保存配置。显式上限不会因开启思考而自动抬高；宿主选项优先于账号条目。未显式设置时，任务默认预算按预设最大输出收紧；显式值超过预设上限则在请求发送前拒绝，账号页也会提示调整。旧账号加密载荷保持兼容。

未设置输出上限时，AI 玩家首次思考请求默认 8192 tokens、普通请求默认 4096。预设支持思考开关时，格式修复关闭思考，默认 4096；仅支持强度参数时维持已声明强度，不发送不支持的开关。普通玩家回合默认总时限 30 秒，思考默认 60 秒，均受更早的阶段或送达截止时间约束；修复与首次请求共用原总时限，最多两次尝试。说书人默认普通输出 1024、思考输出 4096；连接测试默认普通输出 256、思考输出 4096，思考测试超时为 30 秒。上述默认预算都会受预设最大输出约束，真实额度预留按最终发送值计算。

迁移 `0026_ai_preset_capabilities.sql` 为预设增加可空 JSONB 列，不推断、不回填旧服务能力。PGlite 沿用启动迁移，PostgreSQL 沿用 `migratePostgresDatabase` / `TICKTALE_MIGRATE_ON_START=true` 的部署流程。旧预设未声明时不发送扩展参数；部署后需在后台编辑相应预设，按服务实际能力勾选开关、强度档位和输出上限。单纯“测试连接”不会探测或改写能力声明。

接口要求账号已登录，并按账号应用固定窗口限流。启用前必须设置主密钥；未设置时读取与保存返回 `503 ai-settings-unavailable`，不会退化为明文保存；`DELETE` 不需要解密，仍可清空配置以便恢复：

```powershell
$env:TICKTALE_AI_CREDENTIAL_KEY = (node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))")
pnpm dev
```

| 变量 | 默认 | 说明 |
| --- | --- | --- |
| `TICKTALE_AI_CREDENTIAL_KEY` | 未设置 | 32 字节 base64 主密钥；缺失时 AI 配置接口不可用 |
| `TICKTALE_AI_SETTINGS_RATE_LIMIT` | `20` | 每个账号在窗口内的配置请求上限 |
| `TICKTALE_AI_SETTINGS_RATE_WINDOW_MS` | `60000` | 限流窗口（毫秒） |
| `TICKTALE_AI_SETTINGS_BODY_LIMIT_BYTES` | `32768` | 配置请求体上限；按最多 5 条模型名/密钥放宽 |
| `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS` | 未设置 | 可选的正整数。限制玩家两条完整消息的内容总 UTF-16 长度，超限在发送前报告容量错误 |

API key 使用 AES-256-GCM 加密，账号 id 作为 AAD，响应只返回 `hasKey` 布尔值。更换或丢失主密钥后旧密文无法解密，读取和更新返回 `409 ai-settings-unreadable`；此时需先清空配置，或整组重新填写全部 key 覆盖。配置写入 `account_ai_settings`，预设写入 `ai_presets`（PGlite/PostgreSQL）；`memory` 适配器同样只存密文，但随进程退出丢失。

预设地址可指向本机或内网模型（如本地 Ollama），但必须是不含凭据、查询串或片段的绝对地址；明文 `http` 仅限回环/私网 IP、`localhost` 与内网域名（如单标签主机名或 `.local`/`.internal`/`.lan`/`.home.arpa`/`.corp`），公网主机必须使用 `https`。云元数据与链路本地地址始终拒绝。预设名称为 1–60 个可见字符，活跃预设最多 50 条，超限返回 `409 ai-preset-limit-reached`。禁用预设不再出现在账号可选列表中，引用它的既有条目保留但标记为 `available=false`（`baseUrl=null`）且不参与 provider 调用；已保存的 key 保留，地址未变更时重新启用后即可恢复。删除是物理删除，预设记录与地址从数据库移除，引用它的条目因预设缺失而标记为不可用，且不可恢复。同账号其他条目与整份配置的读取不受影响。禁用期间把预设用于新条目返回 `400 invalid-ai-settings`。禁用预设仍可由管理员修改名称或地址，修改不会解除禁用标记。每个预设带一个从 1 开始的地址修订号 `revision`：地址实际变化时递增，账号条目保存时记录当时的值；修订号不一致时，既有条目保留但读取到的 `hasKey=false`，旧 key 不再返回，避免把它发给新的模型提供商。需要在不改地址的情况下强制账号重新填写凭据时，管理员可调用 `POST /api/admin/ai-presets/:id/cleanup`，预设保持可选用、地址不变，仅递增修订号。需要暂时下线单个预设时，管理员可调用 `POST /api/admin/ai-presets/:id/disable`：预设记录 `disabledAt`，引用它的条目标记为不可用，配置本身仍可读取；再调用 `POST /api/admin/ai-presets/:id/enable` 清除标记后，修订号未变即可恢复。需要永久删除时使用 `DELETE /api/admin/ai-presets/:id`：记录被物理删除，引用它的条目不可用且不可恢复，重复删除返回 404。

账号配置只接受已存在的 `presetId`；条目非法或重复 id 返回 `400 invalid-ai-settings`。省略或留空的 `apiKey` 仅在 `presetId` 未变时沿用同 id 的旧 key，更换预设后旧 key 自动失效（响应中该条 `hasKey=false`），新增条目必须提供 key。`thinking` 省略时沿用同 id 的旧值（与 `apiKey` 一致），传 `auto` 恢复跟随默认，显式 `enabled` / `disabled` 覆盖保存；响应中该字段总是有值。响应中的 `baseUrl` 由当前预设解析，管理员修改预设地址后账号侧自动生效；若地址修订号随之变化，该条 `hasKey` 变为 `false`，需重新填写 key。预设被禁用、删除或地址失效时，只有该条 `available=false` 且 `baseUrl=null`（`hasKey` 仍表示已保存 key），其余条目与整份配置仍正常返回；`ai-settings-unreadable` 只用于密文无法解密或载荷损坏。管理员清理凭据（`cleanup`）采用相同机制。

## 账号与房间

注册准入由插件决定：`TICKTALE_REGISTRATION_PLUGINS` 给出启动时装配的白名单，默认空即禁止注册；管理员可在后台对白名单内插件逐一启用或禁用，生效集合为「白名单 ∩ 已启用」。启用步骤、密钥、从旧 `TICKTALE_REGISTRATION_MODE` 的迁移和关闭注册的方式见[注册准入插件操作指南](RegistrationAdmission.md)。`GET /api/config` 返回生效插件的 `admissionPlugins` 描述，Web 据此渲染注册方式。白名单在启动时读取，修改后需重启；后台启停立即生效，重启后保留（memory 存储除外）。该配置同时影响账号 HTTP 与正在使用的游戏运行时，不另启账号服务。PGlite 下重启会丢失会话和全部房间/对局。

### 邀请注册

管理员登录后，从头像菜单进入「后台管理 → 注册准入」，在「邀请码注册」一行点「管理」打开邀请码管理，选择三类邀请码之一：**限次数**（可注册 1–10000 人，用完失效）、**限时间**（设定截止日期，截止前不限注册人数）、**永久**（不限人数及期限，直到撤销）。生成后复制 `#register?code=…` 链接并自行分享；受邀者打开时自动填入邀请码，也可手动填写。三类邀请码均可在启用 `invitation-code` 插件时使用，仍须填写账号信息及图形验证码。

此前发出的单次邀请记录已转换为普通 10 位邀请码，保留原期限、使用人、使用次数及撤销状态。旧令牌链接已经停用；管理员可从同一个列表复制对应邀请码并重新分享，不延长原有效期。邀请不授予管理员身份，注册成功后返回登录页、不自动登录；账号冲突等失败不会消耗邀请。

管理记录显示创建人的昵称与用户名；有使用人审计信息的记录同时展示使用人的昵称、用户名及使用时间。账号不可用时显示占位，不展示长串账号 ID。统一列表展示人数、期限及可使用/已用完/已撤销/已过期状态；使用审计字段不代替次数与期限的有效性判断。PGlite/PostgreSQL 在同一个 `invitation_codes` 表持久保存邀请码，内存适配器使用同样的记录；PGlite 启动自动迁移，PostgreSQL 部署需应用新增迁移。

邀请注册与好友的「邀请入房」是两套独立功能。当前不发送邀请邮件，管理员需要自行分享链接。

管理员通过 `POST /api/admin/invitations` 创建邀请码，分三种：`usage`（`maxUses` 次，`1`–`10000`）、`time`（`expiresAt` 毫秒时间戳，须为将来）、`permanent`（永久）。码为 10 位大写字母数字（排除 `I/O/0/1`），创建响应返回明文供复制。`GET /api/admin/invitations?offset&limit` 列出（含 `usedCount`，不返回派生状态），`POST /api/admin/invitations/:id/revoke` 撤销。一次成功注册消耗一次；用户名或邮箱已被占用等失败会归还该次消耗。

启用 `invitation-code` 插件后，注册请求通过 `admission: { pluginId: 'invitation-code', credentials: { code } }` 提交邀请码；`#register?code=…` 链接自动选中该插件并填入同一字段。管理页仍统一使用 `/api/admin/invitations` 读写记录，已移除的管理和检查接口返回 404。

登录和开放后的注册均需 `/api/auth/captcha` 发出的图片挑战。验证码不在响应中提供明文，五分钟有效且只能使用一次，错误提交也消耗挑战；注册后重新登录需新验证码。注册不自动登录，也不发送验证邮件。Cookie 是身份依据，浏览器缓存的导航与准备草稿不能授予身份或成员权限；换浏览器登录可能替换旧会话。

### AI 预设管理

管理员登录后，从头像菜单进入「后台管理 → AI 预设」，维护可与 OpenAI Chat Completions 兼容的模型服务。预设包含名称与完整接口地址 `baseUrl`；地址规则（禁止凭据/查询串/片段、明文 `http` 仅限内网）与修订号 `revision` 见上文「AI 模型配置」。界面支持新增、编辑、禁用/启用与删除：

- 编辑只修改名称与地址（已禁用预设仍可编辑）；保存地址变化会递增 `revision`，引用该预设的账号条目保留但旧 key 失效，需要账号重新填写。
- 禁用后预设不再出现在账号可选列表，引用它的条目变为不可用；地址未变更时重新启用即可恢复。
- 删除为物理删除，记录与地址不再保留，引用它的条目立即不可用且不能恢复。
- `POST /api/admin/ai-presets/:id/cleanup`（地址不变，仅递增 `revision` 强制账号重填 key）目前只有接口，界面未提供入口。

账号设置页提供模型条目配置和连通性检测。后台管理模型预设，账号密钥由加密存储处理。

房间密钥可选，启用后使用 4–16 位无空白的可见 ASCII 字符。无密钥房间不列入公开列表，凭房号即可加入。手动加入和普通邀请均按当前设置校验。服务端只保存密钥摘要，缺少密钥时提示补填，输错密钥才计入冷却。已在房间的成员可用原会话免密重连。

房主在准备期可以分享普通链接或免密链接。二维码随所选类型生成。重置免密链接、更改或移除密钥、转让房主会撤销此前的免密链接。关闭链接邀请会撤销两种链接，仍保留房号加入。暂停接收游客不影响已有成员。站内好友邀请与链接邀请分别管理。

游客身份由服务端内存和独立的 HttpOnly 会话 Cookie 维持，连续 24 小时未活动、退出游客或重启服务后失效。每分钟清理失效身份，准备期优先交接房主和说书人。进行中的真人说书人身份失效或没有真人可继续时会回收房间。开局时含游客的对局与其模型请求只写入临时内存仓库，跳过正式战绩。游客不能启用 AI 服务。创建游客和游客建房各按来源地址限制每分钟 30 次，游客加入每分钟 120 次。反向代理下服务端看到的来源可能是代理地址。

新房间默认 5 个座位，剧本保持未选择。未选剧本时不显示角色目录，不能随机预设或分发角色。座位人数在输入后点击“确认”（或回车）才提交，失焦不会提交；人数不能小于最高已占用座位。

增加座位时保留原座位的角色预设及仍有效的角色配置，新增座位保持未预设。减少人数只删除末尾被移除座位的预设；删除指定座位时，其余预设及角色配置随座位编号顺移。前端按新人数重新计算角色配比和分发条件，配比错误显示在原侧边栏，不另弹提示，也不强制清空或改写保留的角色。补齐并满足配比后才能分发。

房主与说书人是不同权限。座位与成员由 `RoomManager` 管理；说书人的剧本、角色预设、准备期选择和时间配置保存在前端 `features/game/preparation` 草稿模块中。编辑、随机预设、候选范围与开场检查均在本地完成，不请求服务端校验；不可行选项直接禁用，不弹校验提示。前端复用 `@ticktale/core` 校验与 `@ticktale/characters` 角色声明，不执行角色运行时钩子。随机生成先确定设置修饰后的配比，再抽取角色与准备期选择。

真人主持正式分发必须发送完整的 `game.start { roomId, configuration: { seatCount, script, rolePresets, times } }`。服务端复查说书人权限、实际人数与入座情况，并用同一内核校验完整配置；检查通过才提交配置与启动状态。拒绝不会改写房间或清空本地草稿。`rolePresets[].choices` 一起提交，玩家不会收到其他人的预设。已移除 `room.presetRole`、`room.clearRolePreset`、`room.setRoleChoice`、`room.randomizeRoles` 及对应管理器方法，旧命令返回 `invalid-request`；真人主持省略 `configuration` 返回 `invalid-game-setup`。AI 房由房主发送 `game.start { roomId }`，服务端随机生成完整配置，拒绝客户端指定角色。发牌后的计时、角色能力、首夜和投票仍由服务器运行。

本地草稿按房间创建时间、房号和账号隔离存入标签页 `sessionStorage`；刷新/返回房间时恢复并重新检查当前角色与座位。成员变化仅重算入座检查。公开房间快照的 `seatIds` 按当前编号列出稳定座位标识，草稿据此同步增删座位，即使离线期间删后补座、人数不变，也只移除已删除座位的预设；该标识不包含角色信息，不进入正式分发配置。旧房间与旧草稿兼容初始编号标识。分发成功、失去说书人权限或被移出房间后清除草稿；关闭标签页会丢失未分发草稿。

## 生命周期与迁移边界

房间、准备状态、引擎和待决策保存在单个权威服务进程。浏览器重连沿用 `session.get` 与 `session.journal`。服务重启时会话中的游戏无法续玩，持久化库中遗留的 running 档案标记为 interrupted，pending 模型调用标记为 cancelled。memory 适配器重启后清空所有记录。

PGlite 启动时自动迁移，外部 PostgreSQL 部署应依次执行该版本尚未应用的全部迁移。也可使用上文的启动迁移选项。其中 0020–0023 保留已有累计胜率、最近和收藏引用，按留存的玩家快照、战绩引用与日志回填 legacy 档案，以 incomplete 标记历史缺口。已裁剪的行无法重建。新档案从正式房间或单人模拟开局起保存，独立于房间回收和收藏窗口。事件包含正式日志及开局后公开聊天，私聊没有独立归档流。

含 AI 玩家的对局和单人模拟只存档。全真人玩家正式对局继续计入胜率，真人或 AI 说书人均可主持。AI 玩家使用独立 actor ID。普通账号仅能查看自己参与的对局，管理员可在后台实时读取全部档案和模型调用。

`TICKTALE_LLM_TRACE_RETENTION_DAYS` 为调试正文保留天数，默认 7，须为正整数。到期清除完整请求、响应、解析、执行和错误正文，保留调用元数据、到期标记及对局档案。认证 header 和 API key 不进入调试记录。导出附件和查看正文均要求当前会话拥有管理员权限。

当前房间 WebSocket 消息使用 **v19** 信封。旧标签页、旧缓存页面与旧连接需刷新加载新客户端；前后端应同步更新。不兼容旧双宿主协议，也不保留旧业务缓存迁移。`{ accepted: true }` 只表示请求已接受，后续以授权快照为准；接受后的异步失败由 `operation.failed` 提供请求标识和错误，该事件不参与序列 ACK。

## 手动部署

### 从旧实例直接升级

首次升级与后续发布使用同一个 deploy 工作流，无需清空部署目录或手工搬运账号库。适用于本机 PGlite 位于 `.data/ticktale` 的现有部署；自定义存储或外部数据库仍需对应的停写备份和恢复流程。

- **停收新局与配套快照。** 准备阶段持有单事务互斥锁，写入排空标记暂停新局（不等待既有内存对局结束），直接将当前代码和 Web 原样快照到 `/home/admin/backup/ticktale-previous-release/{server,web}`，停机后将 `.data` 打包备份为 `data-deploy-<deployment_id>.tgz`。不再校验旧实例的发布清单或公网页面，避免旧版本缺损或目录多出额外文件阻塞升级。环境配置继续保留原位；部署不改写账号密钥。
- **新版本验收。** 同步使用按校验和比对的 `rsync -azc --delete`。`apply` 核对服务端与 Web 的 `release.json` 一致且对应本次 `revision`，启动新进程并在验收期间屏蔽业务流量，等待本机 `http://127.0.0.1:8787/api/health` 与 `/api/health?release=1` 返回匹配的运行版本后再开放新局。

准备、同步、启动或验收失败时，工作流调用同一 helper 恢复本次代码、Web 和数据库，并逐文件核对恢复结果。原先运行中的服务恢复启动并等待本机健康检查通过；原先停机的实例维持停机。必要时可重试本次未提交事务：

```bash
bash /home/admin/.ticktale-deploy.sh rollback <deployment_id>
```

成功提交后，重复的 rollback 不会撤销已开放的新版本，避免 SSH 成功确认丢失导致误回退。之后如需人工整版本回退，应重新排空并停写，先保存当前整组恢复点，再按相同 deployment_id 的代码、Web 和数据库成套恢复、验收后开放；数据库会回到对应快照时刻。

直接升级、故障回退与停机初始化由 `scripts/ai-release-remote.test.sh` 在 Linux 临时目录中演练；文件复制、锁、归档和发布校验使用真实工具，服务与 HTTP 使用夹具替身。

### 运行 deploy 工作流

本仓库部署不创建或依赖版本 tag。生产部署工作流 [deploy](../../../.github/workflows/deploy.yml) 仅通过 `workflow_dispatch` 手动触发，推送分支或 tag 均不会自动部署。

1. 将待部署代码推送到目标分支；工作流配置需先合入仓库默认分支。
2. 在 GitHub 仓库进入 **Actions → deploy → Run workflow**，选择待部署分支，再点击 **Run workflow**。
3. 在本次运行中查看构建、同步、重启及健康检查结果；部署记录对应本次运行的提交，无需创建版本 tag。

工作流使用仓库 Secrets 中的 `SSH_HOST`、`SSH_PORT`、`SSH_USER` 和 `SSH_KEY` 连接服务器，沿用现有备份、发布及健康检查失败自动回滚流程。

构建、盖章及启动冒烟检查在 GitHub runner 的产物目录中执行。盖章后通过 `scripts/ai-release-smoke.mjs` 启动真实 `createServer()`，使用独立内存存储和本机随机端口，核对 `/api/health?release=1` 返回的完整清单；超时或启动失败会在 SSH 部署前终止。启动检查直接覆盖资料加载，不再单独运行重复的 `content:check`；Wiki 资料校验由 `pnpm build` 执行。该检查不读取生产数据库或模型凭据。

随后 `ssh ... bash /home/admin/.ticktale-deploy.sh ...` 在生产服务器执行停收新局、备份、启动及验收，其中 `127.0.0.1:8787` 指向生产服务器自身。候选同步后只单独保留当前协议门槛，避免旧校验器自证旧格式成功；其余格式及配对指纹交给同一个 `verify` 入口，不另写一份字段校验。runner 不在盖章后立即重复验章，也不使用固定磁盘空闲阈值阻止部署。SSH 连接由实际上传命令验证，不另设空连接探测或仅打印密钥指纹的步骤。

工作流先写入排空标记，暂停普通房间与单人模拟开新局，但不等待既有对局或在途模型请求结算，直接快照并重启。接着验证服务器与 Web 产物的发布清单、协议、完整资料与玩家 bundle 指纹，成功后恢复新局。回退以整版本为单位。进行中的内存对局会随重启结束。

### 发布指纹不匹配

`scripts/ai-release.mjs verify` 失败时会列出不匹配字段及记录值、重算值。若公开 Web 的 `webSha256` 不一致，而部署目录内 `apps/web/dist` 仍匹配原清单，还会列出公开目录新增、缺失和内容变化的文件；参考副本本身不匹配时不作文件归因。诊断不会改写清单或放行失败的校验。

本地角色描述与文章统一存于 `packages/content/repository/roles.json`，运行时与独立盖章器都以相同的 JSON 序列化结果纳入玩家资料摘要。真实加载器与独立盖章器的摘要一致性由服务端回归测试覆盖。若静态校验通过而新进程报“已加载的玩家资料与发布指纹不一致”，仍须核对真实加载结果，不能通过重新盖章生产目录或跳过启动校验解决。

2026-11-30 排查的两次发布失败由正式 Web 根之外的手工上传引起：原产物有 437 个文件，公开目录多出 `new-lobby.html` 及 `lobby-demo/` 的 14 个预览文件。只有 `webSha256` 变化，服务器、知识与玩家 bundle 指纹均一致。这些额外文件被保留并移到 `/srv/ticktale/previews`，正式目录恢复原始指纹，未重新盖章。

独立预览使用 [Nginx 预览片段](../../../deploy/nginx/ticktale-previews.conf)：在现有站点的 `server` 块内包含 `/etc/nginx/snippets/ticktale-previews.conf`，保留 `/new-lobby.html` 和 `/lobby-demo/` 原 URL。路由先检查正式发布目录，再读取独立预览目录；不遮蔽后续发布中同名的正式文件，也保留点文件拒绝规则。修改后先执行 `nginx -t`，再平滑重载并逐项核对预览响应内容。

手工预览不得直接上传到 `/srv/ticktale/apps/web/dist`。发生漂移时先保留额外文件和站点配置的独立备份，核对原有正式文件均未变化，再恢复目录边界；不要通过重盖现有清单或排除未知文件来绕过校验。停收新局、候选验收和配套回滚流程保持原样。

## 检查与服务运行

```powershell
pnpm typecheck
pnpm test
pnpm test:web
pnpm test:server
pnpm build
# 无 watch 的同一服务端入口（不提供静态文件托管）
pnpm --filter @ticktale/server start
```

`pnpm build` 仅构建 Web，输出 `apps/web/dist`。部署静态文件时，将 `/api` 和 `/ws` 转发到同一个服务端，并支持 WebSocket 升级；当前哈希路由不要求路径重写。`pnpm test:cli` 是开发角色规则的命令行工具；Vite `preview`、头像图片预览及 Live2D 资产与产品运行模式无关。

统一运行时把正式账号/存储/准备约束与在线投票、重连和脚本裁决放入同一权限、生命周期和协议入口，避免两个宿主各自维护状态。内部及网络 API 的破坏性收敛需要一次同步升级，代价是旧调用方必须迁移；收益是后续不必长期维护两份行为。更多接入边界见 [通信与说书人指南](../../reference/platform/CommunicationAndStorytellerDevelopment.md)。
