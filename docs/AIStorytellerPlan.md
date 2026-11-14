# AI 说书人实施计划

> 状态：方案已按 2026-11-09 补充。账号级模型配置（§4.1–§4.3 的服务端部分）、提示词系统与 OpenAI 兼容 provider（§4.6）已实现；服务端按对局自动注入 provider、自动节奏与前端配置页尚未开工。
> 相关文档：[通信与说书人接入开发指南](CommunicationAndStorytellerDevelopment.md)、[Architecture.md §9 / §11](Architecture.md)、[Runtime.md](Runtime.md)。

## 1. 已确认范围

AI 说书人负责“局内裁决和节奏推进”，不负责大厅配置与玩家行动。

### 1.1 AI 负责

- 只回答局内 `ctx.storyteller.decide` 开出的决策：`choosePlayer` / `chooseAlignment` / `chooseRole` / `registerPlayer` / `freeform`（含醉酒/中毒假信息、小恶魔伪装、占卜师干扰项、小恶魔接任等）。
- 自动推进夜晚：所有玩家行动与说书人决策完成后，自动进入黎明/白天。
- 自动推进白天：大多数玩家同意后进入提名；提名、辩论、投票、处决与进入夜晚按倒计时推进。
- 使用房主账号中配置的 OpenAI 兼容模型；支持多个模型条目按顺序回退。
- 失败后暂停自动主持，保留原待决策；人类说书人可接管作答，或稍后重试。

### 1.2 AI 不负责

- 不替玩家做能力选择、投票或公开声明。
- 不选剧本、不手动配座、不手动挑角色；开局配置改为纯随机。
- 不做语音朗读、规则解释或复盘叙事。
- 不自动开始对局；房主仍需点击“核对并分发角色”，首夜进入方式见 §3.1。

## 2. 现状与结论

决策链路、控制面和前端开关已经存在，缺的是真实模型 provider 与自动节奏：

| 位置 | 现状 |
| --- | --- |
| `packages/core/src/ports/storyteller.ts` | 通用 `Storyteller.decide(question)`；角色侧信息助手构造真假信息问题 |
| `packages/storyteller/src/scripted/scripted-storyteller.ts` | 脚本 provider，可作为 LLM provider 的实现范本 |
| `apps/server/src/application/services/storyteller-bridge.ts` | 把挂起决策转给 provider；`freeform` 做预检后交回网关再校验 |
| `packages/room/src/storyteller-control.ts` | 自动/人工切换、控制权版本、`idle` / `waiting` / `failed` |
| `apps/server/src/application/create-application.ts` | 每 250 ms 调用 `manager.tick()` |
| `packages/room/src/game-session.ts:359-369` | 已有投票指针、辩论→投票、公聊→提名、提名→处决的倒计时逻辑 |
| `packages/room/src/room-manager.ts:893-905` | tick 返回值目前只支持 `'startVote'` |
| `apps/web/src/features/game/panels/DecisionsPanel.tsx` | 已有“切换自动/人工处理”按钮 |

结论：**不改 core 引擎**，改动集中在 `packages/storyteller`、`packages/room`、`packages/accounts`、`packages/persistence`、`packages/protocol`、`apps/server` 和 `apps/web`。

## 3. 自动流程设计

### 3.1 状态机

```text
setup
  └─ 房主点击开始：服务端随机生成角色与开局选项
       └─ ready：房主/说书人进入首夜（第一期仍手动）
            └─ night
                 ├─ 玩家完成能力选择
                 ├─ AI 回答说书人决策
                 └─ 无待决策 + 宽限期 → 自动 enterDay
                      └─ day/chat
                           ├─ 存活玩家多数同意 → nominations
                           └─ 公聊倒计时到点 → nominations（兜底）
                                └─ 玩家 nominate → debate
                                     └─ 辩论倒计时到点 → vote
                                          └─ 指针逐座倒计时 → 自动定票
                                               └─ 回到 nominations（可继续提名）
                                └─ 提名倒计时到点 / endNominations → execution
                                     └─ 处决倒计时到点 → 自动 execute
                                          └─ complete
                                               └─ 入夜倒计时到点 → 自动 enterNight
                                                    └─ night …
```

- 新增的自动阶段推进（处决、入夜、黎明）只在 `storytellerControl.mode === 'automated'` 时生效；切回 `human` 即暂停这些推进。
- 现有玩家节奏倒计时（公聊→提名、提名→处决、辩论→投票、投票指针）保持原逻辑，不因切到 `human` 而停摆。
- 现有投票指针、辩论→投票、公聊/提名倒计时已经存在，不需要重写，只需确认自动模式下的行为并补测试。
- 对局在夜晚或处决中结束时，`lifecycle` 会变为 `ended`；tick 必须先检查生命周期，不能再派发 `enterDay` / `enterNight`。

### 3.2 白天：多数玩家同意进入提名

新增玩家命令 `ready`（进入 `gameActionSchema` 与 `RoomGameCommand`）：

- 仅白天 `dayStage === 'chat'`、存活且已入座的非说书人玩家可发送；重复发送幂等。
- 服务端维护 `readySeats` 集合；每次变更后按**当前存活玩家**重算门槛：`floor(alive / 2) + 1`。
- 达到门槛立即把 `dayStage` 切到 `nominations` 并设置提名倒计时；说书人的“结束公聊”仍然保留为人工覆盖。
- 公聊倒计时保留为兜底：多数玩家不点同意时，时间到仍会进入提名。若希望严格由多数同意触发，需要把公聊倒计时设得足够长或单独加开关（见 §10）。
- `enterDay` 时清空 `readySeats`；进入夜晚或对局结束时同样清空。
- 快照新增 `dayConsent: { ready: number[]; required: number }`，供前端显示“已同意 x/y”。

### 3.3 倒计时与自动阶段

| 阶段 | 当前行为 | 本次改动 |
| --- | --- | --- |
| 公聊 `chat` | 超时自动进入提名 | 保留；新增多数同意提前进入 |
| 提名 `nominations` | 超时进入处决 | 保留 |
| 辩论 `debate` | 超时返回 `startVote` | 保留 |
| 投票 `vote` | 指针逐座按 `vote` 秒数自动定格 | 保留，补齐自动模式测试 |
| 处决 `execution` | 只能说书人点 `execute` | 新增 `execution` 倒计时，到点自动 `execute` |
| 白天结束 `complete` | 只能说书人点 `enterNight` | 新增 `nightfall` 倒计时，到点自动 `enterNight` |
| 夜晚 `night` | 无自动黎明 | 无待决策时自动 `enterDay` |

所有自动阶段推进（`startVote` / `execute` / `enterNight` / `enterDay`）都必须同时满足 `!busy && gateway.pending().length === 0`；有挂起决策时先等决策完成，不能越过尚未完成的玩家动作或 AI 裁决。

时间字段：

- 现有 `night` / `chat` / `nomination` / `debate` / `vote` 见 `packages/room/src/timing.ts` 与协议 `TIME_FIELDS`。
- 新增 `execution`（建议默认 10–15 秒）与 `nightfall`（建议默认 30 秒），加入 `DEFAULT_TIMES`、协议时间字段与前端时间配置。
- 夜晚结束后的自动黎明使用固定宽限期 `AUTO_DAWN_GRACE_MS`（建议 2 秒），不单独做成可配置时间，避免时间面板继续膨胀。

### 3.4 夜晚自动结束的边界

自动进入黎明的条件必须是：`phase === 'night' && lifecycle === 'running' && !busy && gateway.pending().length === 0`，并且自动模式未暂停。

关键限制：

- 玩家能力选择超时后只会被标记为 `delegated`，决策仍然挂起；如果玩家掉线且无人代答，夜晚**不会**自动结束。
- 第一期**不替玩家做选择**。这种情况由人类说书人接管作答，或暂停等待玩家重连。
- 若需要真正无人值守的夜晚，需要另立规则：玩家选择超时后由 AI 从候选里选一个合法答案。该策略会改变玩家行动语义，必须单独拍板（见 §10）。

### 3.5 失败暂停与重试

现有控制面已经有版本号、`failed` 状态和迟到结果作废。建议的语义：

- provider 的所有模型条目都失败（超时/网络/鉴权/答案不合法）后，`status = 'failed'`，并**把 mode 切回 `human`**。这样：
  - 自动决策停止，自动阶段推进停止；
  - 人类说书人可以通过现有决策界面作答；
  - 原待决策和原问题保留，不丢失。
- “稍后重试”复用现有 `storyteller.control`：重新切到 `automated` 会清空 `failed` 和已尝试集合，重新泵取待决策。前端在 `failed` 时显示“重试自动处理”按钮。
- 重试时 provider 重新读取账号配置，因此房主改完 key/模型后不需要重开对局。
- tick 派发的自动命令（`execute` / `enterNight` / `enterDay` / `startVote`）失败时，不能每 250 ms 重试；应记录错误、暂停自动化并通知说书人。

### 3.6 纯随机开局

“大厅配座纯随机”按以下口径实现：

- 房主仍然选择剧本与座位数；**角色构成、角色到座位的分配、开局选项**全部由服务端随机生成，复用 `packages/room/src/preparation.ts:275-328` 的 `randomRolePresets`。
- 大厅不再要求或信任手动角色预设：随机模式下手动 `presetRole` / `setRoleChoice` 与“随机分发角色”按钮都隐藏；若保留按钮，只作为调试入口，不承诺与开局结果一致。
- 玩家仍按大厅落座（座位号是玩家自己选的）；本次不改“谁坐几号”。如果“配座”也要求把玩家本人随机洗座，需要额外一步（见 §10）。
- 开局时如果仍有空座位，仍然拒绝开始；随机的是角色，不是人数。
- 建议在 `Room` 上增加 `setupMode: 'random' | 'manual'`，本期默认 `random`；`manual` 仅作为调试/特殊剧本入口保留。若确认完全不需要手动，可删除该开关。
- 随机生成在 `startGame` 内完成并直接用于 `startSeats`：临时以生成的 `rolePresets` 构造开局座位表（`setupChoices` 从预设的 `choices` 派生），避免“预览一套、开局又换一套”。

## 4. 账号级模型配置

### 4.1 数据模型

每个账号保存一个**有序**的模型条目列表，顺序即回退顺序：

```ts
interface AiModelEntry {
  readonly id: string;        // 稳定标识，供前端增删改
  readonly presetId: string;  // 管理员维护的地址预设
  readonly baseUrl: string;   // 由预设解析，账号响应中只读
  readonly model: string;
  readonly apiKey: string;    // 仅服务端可见，加密存储
}
```

- 最多 5 条；每条引用一个地址预设，并可独立配置模型名与密钥，既能配置同一服务商的多个模型，也能配置多个服务商。地址由管理员维护，账号不能自行填写。
- 对局使用**本局说书人账号**（`room.storytellerId`）的配置，而不是房主账号；房主与说书人分离时，应由说书人配置。UI 需要写清楚这一点。
- 不在 `AccountProfile` 中新增任何密钥字段；现有 `accountProfile` 是显式白名单（`packages/accounts/src/profile.ts:46-58`），继续遵守。

### 4.2 存储与加密

- 新增 `account_ai_settings` 表：`account_id` 主键、`payload`（加密后的条目 JSON）、`updated_at`；账号删除时级联。
- 新增一个持久化迁移，需用 drizzle-kit 生成 SQL、`xxxx_snapshot.json` 与 `_journal.json`，并新增 `migration-xxxx.test.ts` 从 0001 重放到 xxxx-1，其中 xxxx 表示新编号。
- 仓库原有的 Argon2id / sha256 只用于单向摘要；已新增 `CredentialCipher` 端口，采用 AES-256-GCM：
  - 主密钥来自环境变量 `TICKTALE_AI_CREDENTIAL_KEY`（32 字节 base64）；
  - 每条 key 单独加密，密文格式 `v1.<iv>.<tag>.<ciphertext>`，AAD 用 accountId；
  - 缺少主密钥时读取/保存与自动模式不可用，并输出启动告警；清空（`DELETE`）不需要解密，仍可执行；**不要退化为明文存储**。
- 内存存储模式同样加密，保持行为一致。

### 4.3 HTTP 接口

新增（仅本人，身份从 Cookie 推导）：

| 方法 | 路径 | 行为 |
| --- | --- | --- |
| GET | `/api/ai-presets` | 返回管理员维护且未禁用的 `{ id, name, baseUrl }` 列表，账号只能从中选择 |
| GET | `/api/accounts/me/ai-settings` | 返回 `{ entries: [{ id, presetId, baseUrl, model, hasKey, available }], updatedAt }`，**永不返回 key**；不可用预设对应条目的 `available=false`、`baseUrl=null`，整份配置仍可读 |
| PUT | `/api/accounts/me/ai-settings` | 保存排序后的条目；条目引用 `presetId`，`apiKey` 省略或留空表示沿用旧 key（仅 `presetId` 未变时），换预设后旧 key 自动失效，新增条目必须带 key |
| DELETE | `/api/accounts/me/ai-settings` | 清空全部配置 |
| GET/POST | `/api/admin/ai-presets` | 管理员列出（含禁用）或创建预设 |
| PATCH | `/api/admin/ai-presets/:id` | 管理员修改预设；禁用后仍可修正地址（不解除禁用标记）；地址变化递增 `revision`，账号条目保留但 `hasKey=false` |
| DELETE | `/api/admin/ai-presets/:id` | 物理删除预设记录与地址；引用它的账号条目保留，但因预设缺失而标记为不可用且不可恢复 |
| POST | `/api/admin/ai-presets/:id/disable` | 禁用预设：记录 `disabledAt`，不再可选；引用它的账号条目保留但标记为不可用，同账号其他条目不受影响；可重新启用 |
| POST | `/api/admin/ai-presets/:id/enable` | 启用预设：清除 `disabledAt`，修订号未变时既有配置与已保存 key 恢复可用 |
| POST | `/api/admin/ai-presets/:id/cleanup` | 地址不变，仅递增 `revision` 并清理引用该预设的账号旧 key；预设仍可选 |

- 请求/响应使用严格 schema；账号请求不接受地址字段，`presetId` 必须存在且未禁用，`model` 1–100 字符，key 最长 512 字符，最多 5 条。条目保存预设的 `revision`；地址变化或管理员清理后修订号不一致，旧 key 不再返回，避免把它发往新的服务商。预设被物理删除后，账号侧按预设缺失把该条目判为不可用。管理员预设地址可指向本机/内网，但必须是不含凭据、查询串与片段的绝对地址；明文 `http` 仅限回环/私网 IP、`localhost` 与内网域名，公网主机必须使用 `https`；元数据/链路本地地址仍拒绝。
- 使用账号级限流（`TICKTALE_AI_SETTINGS_RATE_LIMIT`，默认 20 次/分钟）与独立的 32 KB body limit（`TICKTALE_AI_SETTINGS_BODY_LIMIT_BYTES`）；响应沿用 `Cache-Control: no-store`。
- 错误码新增 `invalid-ai-settings` / `ai-settings-unavailable` / `ai-settings-unreadable` / `invalid-ai-preset` / `ai-preset-not-found` / `ai-preset-limit-reached`，分别映射到 400 / 503 / 409 / 400 / 404 / 409。
- 管理端不得读取或展示 key；账号停用/删除后配置不可再被 provider 读取。

### 4.4 前端设置页

- 管理员预设管理已实现于 `apps/web/src/features/admin/AiPresets.tsx`（新增、编辑、禁用/启用、删除；`cleanup` 暂无界面入口），账号侧的模型条目配置界面尚未接入。
- 计划在 `apps/web/src/features/account/ProfilePage.tsx` 增加“AI 说书人”区块：
  - 条目列表：预设（只读地址）、模型名、密钥（密码框，已保存时显示“已保存，留空不修改”）、上移/下移、删除；切换预设后密钥框必须提示重新填写，保存响应中该条 `hasKey=false` 即表示旧 key 已失效；
  - “添加模型”按钮，预设选项来自 `GET /api/ai-presets`；
  - 保存按钮调用独立 transport 方法，不复用 `updateProfile` 的单字段分支；
  - 不把 AI 配置写入 `sessionStorage` 或 `UserProfile`（现有 `validProfile` 白名单会拒绝未知字段）。
- 文案必须提示：**对局中的角色与行动信息会发送到所配置的第三方模型服务**。
- 可选“测试连接”按钮本期不做，避免额外出站请求与限流复杂度。

### 4.5 Provider 装载

- 在 `server` 组合根按对局注入 provider；provider 工厂从 `room.storytellerId` 读取配置：
  - 有配置：创建 `createLlmStoryteller(...)`，并把初始模式设为 `automated`；
  - 无配置：返回 `undefined`，保持 `human`，自动模式按钮不可用。开局时无配置的房间本局不提供自动模式；对局中新增配置需要重开对局。
- `RoomManagerDeps.decideStoryteller` 需要从 `(roomId)` 扩展为 `(roomId, storytellerId)`，并允许返回 Promise；`startGame` 是 async，可在创建 session 前 `await`。若配置读取或解密失败，记录日志并以 `human` 启动，不要让开局整体失败。
- provider 每次决策时重新读取配置，确保“稍后重试”能拿到新 key/模型；读取失败按 provider 失败处理，进入暂停。
- 对局中转移说书人不会自动切换 provider 的账号绑定；新说书人接管后以人工模式继续，或重开对局。此边界需在 UI/文档写明。

### 4.6 模型调用与回退

- 使用 OpenAI 兼容接口，请求直接发往预设中的完整地址（例如 `POST https://api.deepseek.com/chat/completions`），`Authorization: Bearer <key>`，要求返回 JSON。
- 每条条目独立设置超时（建议 8–15 秒）；按条目顺序尝试：
  - 网络错误、超时、HTTP 非 2xx：尝试下一条；
  - 外部取消：立即终止，不再尝试剩余条目；
  - 返回内容不是合法 JSON 或答案不满足问题形状：同一条目可纠正重试 1 次，再尝试下一条；
  - 所有条目失败：抛错，控制面暂停。
- 单次决策设置总时间预算（建议 30 秒内），避免多条目叠加导致整桌等待过久。
- 日志只记录 decisionId、条目序号、耗时、错误分类；**不记录 prompt、答案、key 或玩家角色真相**。

## 5. 接线与接口变更清单

| 层 | 文件 | 变更 |
| --- | --- | --- |
| storyteller | `packages/storyteller/src/llm/*` | 新增 LLM provider、prompt、回退、超时、答案自检 |
| storyteller | `packages/storyteller/src/index.ts` | 导出工厂 |
| accounts | `packages/accounts/src/ai-settings.ts`、`ports.ts`、`index.ts` | 配置服务、加密端口、仓库端口 |
| persistence | `packages/persistence/src/memory/*`、`postgres/*`、`migrations/0011_*` | 新表、迁移、测试 |
| protocol | `packages/protocol/src/dto/account.ts`、`rest/auth.ts` | AI 配置 DTO 与严格请求 schema |
| protocol | `packages/protocol/src/dto/game.ts`、`dto/preparation.ts` | `ready` 命令、`dayConsent` 快照、`execution` / `nightfall` 时间字段 |
| server | `apps/server/src/config/env.ts` | `TICKTALE_AI_CREDENTIAL_KEY`、默认超时/条目上限 |
| server | `apps/server/src/http/routes/ai-settings.ts` | AI 配置 GET/PUT/DELETE |
| server | `apps/server/src/application/create-application.ts`、`composition/*` | 注入 AI 配置服务；provider 工厂改为可 await |
| room | `packages/room/src/storyteller-control.ts` | 失败切回 human；可选 `lastError` |
| room | `packages/room/src/game-session.ts` | tick 返回命令联合；夜晚自动黎明；处决/入夜倒计时；`ready` 命令；初始 `automated` 模式参数 |
| room | `packages/room/src/room-manager.ts` | tick 派发 `execute` / `enterNight` / `enterDay`；自动命令失败暂停；provider 工厂 await |
| room | `packages/room/src/timing.ts`、`preparation.ts`、`room.ts` | 新时间字段；纯随机开局 |
| web | `apps/web/src/features/account/ProfilePage.tsx`、`remoteTransport.ts`、`shared/types.ts` | AI 配置表单与接口 |
| web | `apps/web/src/features/game/panels/DecisionsPanel.tsx`、`day/VotingPanel.tsx`、`adapter/createRemoteAdapter.ts`、`model.ts` | 同意按钮、倒计时/暂停/重试文案、`dayConsent` |
| docs | `docs/CommunicationAndStorytellerDevelopment.md`、`Architecture.md` | 实现后更新“尚无真实模型”等表述 |

## 6. 安全与隐私

- API key：只存服务端密文；接口不回显；不写日志；不进入 `sessionStorage`、协议快照或管理端。
- 提示词包含说书人可见的角色真相与假信息参考；这是功能必需，但必须让房主知道对局数据会发往其配置的服务商。
- 出站地址校验：地址由管理员预设维护，可指向本机或内网模型（如本地 Ollama），但仍拒绝 URL 内嵌凭据、查询串、片段以及元数据/链路本地地址。明文 `http` 仅限回环/私网 IP、`localhost` 与内网域名，公网主机必须使用 `https`。出站前解析并按地址分类拒绝元数据与链路本地地址（如 `169.254.169.254`），避免 DNS rebinding。已保存地址在读取时按当前规则复核。
- 多账号场景下按账号限流与超时；错误信息不包含上游响应正文中的敏感内容。
- 自动命令失败不能让 250 ms tick 变成无限重试；失败即暂停并等待人工处理。

## 7. 测试

- provider 单元测试（注入假 `fetch`，不访问外网）：
  - 五种问题各自生成正确请求体；
  - 非法 JSON / schema 不通过 / 超时 / 401 的回退顺序；
  - 所有条目失败后抛错；
  - 请求体与日志不含 key、完整引擎对象或未授权真相。
- 账号配置：加密/解密、密文篡改、key 不回显、省略 key 保留旧值、删除条目、严格 schema、限流、迁移 0011。
- room：伪造时钟测试
  - 多数同意提前进入提名；
  - 处决倒计时自动 `execute`；
  - 入夜倒计时自动 `enterNight`；
  - 夜晚无待决策自动 `enterDay`；
  - 有挂起决策时不自动黎明；
  - 失败暂停后不自动推进，人工可作答，重试后恢复；
  - 纯随机开局生成合法配比。
- server：用假 provider 跑完整自动对局；provider 工厂按 `storytellerId` 读取配置；错误时降级 human。
- web：配置表单（key 不回显）、同意按钮、暂停/重试文案。
- 交付前运行 `pnpm typecheck`、`pnpm test`、`pnpm build`。

## 8. 验收标准

1. 房主/说书人在账号设置中配置 2 个模型条目；第一个不可用时，第二个能自动完成决策。
2. 接口、日志、前端存储中都不出现 API key 明文。
3. 有 AI 配置时开局默认自动主持；人类可随时切回人工。
4. 夜晚所有决策完成后自动进入白天；白天多数玩家同意后进入提名；处决与入夜按倒计时推进。
5. 所有模型失败时暂停，原待决策保留；人类可作答；切回自动可重试，且能读到修改后的配置。
6. AI 不替玩家做能力选择或投票；玩家掉线导致的挂起不会被悄悄跳过。
7. 开局角色与开局选项纯随机，且仍通过现有 `validateSetup`。
8. 自动化命令失败不会无限重试；tick 不会重复推进已结束对局。
9. `pnpm typecheck`、`pnpm test`、`pnpm build` 通过。

## 9. 建议提交顺序

1. `feat(accounts/persistence): store per-account AI model settings with encryption`
2. `feat(server): expose AI settings API and redact credentials`
3. `feat(storyteller): add OpenAI-compatible provider with fallback and timeout`
4. `feat(server): inject per-game provider and default automated mode`
5. `feat(room): pause automation on failure with manual takeover and retry`
6. `feat(room/protocol): auto dawn, execution and nightfall countdowns`
7. `feat(room/protocol/web): majority-ready day transition`
8. `feat(room): random setup at game start`
9. `feat(web): AI settings form and automation status UI`
10. `docs: update storyteller development guide`

## 10. 仍需确认

以下按推荐默认写入了计划，确认后再实现：

1. **多数口径**：按当前存活玩家计算（推荐），还是包含已死玩家 / 全部入座玩家。
2. **公聊兜底**：多数同意之外是否保留公聊倒计时自动进入提名（推荐保留）；若要求严格多数触发，需要在长时间无人同意时给房主提示。
3. **纯随机范围**：只随机角色构成/分配/开局选项（推荐，玩家自己选座），还是连玩家座位也重新洗牌。
4. **掉线玩家**：夜晚能力选择超时后，是等待/人工代答（推荐，第一期），还是允许 AI 随机代选合法答案。
5. **首夜进入**：房主手动进入首夜（推荐，第一期），还是自动模式在分发角色后倒计时自动进入。
6. **配置归属**：对局使用 `room.storytellerId` 的账号配置（推荐）；房主与说书人分离时，是否允许房主代为配置。
7. **密钥托管**：新增 `TICKTALE_AI_CREDENTIAL_KEY` 做 AES-GCM 加密（推荐）；若不希望新增环境变量，需要明确接受明文存储风险。
8. **默认倒计时**：`execution` 与 `nightfall` 的默认秒数（建议 15 秒 / 30 秒）。
