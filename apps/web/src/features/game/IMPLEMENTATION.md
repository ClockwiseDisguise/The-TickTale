# 游戏工作台实现说明

工作台保留原有双面板和角色素材，仅由 `remoteAdapter.ts` 接入服务端协议 v3。浏览器不计算真实角色、分配比例、效果、死亡或胜负，也不持久化业务快照。

## 状态与命令

`shared/network.ts` 管理 Cookie WebSocket、关联请求、序列 ACK、连接退避和完整快照恢复。旧 socket、已销毁订阅及落后序列不能更新界面。`operation.failed` 在序列分支前处理：显示关联请求错误，再获取当前快照。`room.removed` 和恢复时的成员资格拒绝都会销毁连接，并通过 App 清除房间导航缓存；有效账号保持登录。1008 关闭后用 `/auth/me` 确认是否是会话替换。

`remoteAdapter.ts` 仅映射 `SnapshotDto` 的公开房间、服务端角色目录、`setup`、私有 `configuration` 和按观察者过滤的 `game`。连接状态始终存在。准备角色和配置不保存在浏览器；收到下一份快照才更新可见业务状态。开场请求仅含 roomId。

| 工作台操作 | 服务端请求 |
| --- | --- |
| 剧本、座位、角色预设 | room.setScript / addSeat / setSeatCount / removeSeat / presetRole / clearRolePreset / randomizeRoles |
| 角色配置要求 | room.setRoleChoice（requirementId 和服务端候选值） |
| 时间配置 | room.setTime（night / chat / nomination / debate / vote，整数秒） |
| 开场、刷新 | game.start / session.get |
| 选择、信息确认 | decision.answer（决策 ID 和明确答复） |
| 放弃、控制交接 | decision.abandon / storyteller.control |
| 落座、离座、房主管理 | room.sit / stand / assignSeat / removeFromSeat / kick / leave |
| 声明、说书人处死 | game.command publicClaim / storytellerKill |
| 白天提名、投票和阶段 | game.command 对应动作；服务端维护期限和结果 |

公共准备区显示座位数、时间配置和服务端就绪清单；说书人才看到角色配比、逐座候选、具体校验问题与设置选项。`configuration.distribution / presetCandidates / setupIssues` 由房间层复用 core 的配置规则计算，前端不维护第二份配比规则。男爵等设置能力按候选加入后的角色集合计算目标，允许先选设置角色、再修正其他座位。剧本信息默认展示服务器剧本的已注册角色；若当前决策授权了剧本外候选，也必须可以选择。已有美术目录不扩大服务端能力范围。

分发确认弹窗始终按最新就绪清单禁用提交；收到 `rolesDealt` 后关闭并锁定预设。`game.start` 只分发身份，停在 `ready`；说书人点击进入首夜后才执行夜晚队列。分发期间的设置决策留在能力面板，不借用分发核对弹窗。

五项时间以服务端 `setup.times` 为准：准备期保存到房间，进行中保存到会话并同步所有观察者。白天公聊修改立即重新计时，其余期限在下一次进入对应阶段时生效。夜晚玩家选择的期限随决策下发，刷新不重置；超时后服务端拒绝玩家的迟到提交，保留说书人代处理权限，不替玩家随机选目标。

## 界面分工

- `GameRoom.tsx`：房间壳、双面板页签、跨面板选择、请求反馈、成员移除和连接提示。
- `StaticPanels.tsx`：座位环、角色图片 fallback、角色分组、选中状态与顶部通知。
- `GamePanels.tsx`：准备配置、本人角色、房间成员、公开声明、日志与日间操作。
- `ActionCard.tsx`：使用服务端决策类型选择组合信息、目标、角色、阵营或信息答复表单；未授权用户只看到等待。
- `night/PairInformationAction.tsx`：三槽信息表单，候选完全来自服务器的组合列表；本地仅筛选该列表和暂存当前草稿。
- `night/DirectTargetAction.tsx`、`FortuneTellerAction.tsx`：服务器指定的单目标/占卜师双目标选择，保留提交前草稿与跨面板动线。
- `night/NightInformation.tsx`：已发出的私密信息、确认提示和回看，保留 false 和 0。
- `night/NightQueue.tsx`：展示服务端决策（包括发牌前 players 为空的启动阶段）及本次连接已观察到的行动。
- `model.ts`：展示模型和受支持命令；`catalog.ts`：角色名称、美术与说明，不包含规则执行逻辑。

选满目标后返回发起页签、原滚动位置和焦点；取消选择保持当前静态页签。角色分组只在开始选择时按候选初始化折叠状态，之后尊重手动展开。座位环支持连接中的零座位以及服务端提供的可变人数。座位环默认显示账号头像（来自房间成员投影的 `avatar`），未设置或图片加载失败时回退到占位人像；显示设置关闭后回到角色立绘。用户既有死亡标记样式保留，不恢复蒙布效果。

## 权限与非业务本地状态

只有服务端提供的私密配置、角色、日志、决策和信息被展示。未知他人身份不通过目录或座位推导。表单遵循 `canAnswer`、候选范围与 min/max；后端仍复核所有命令。发牌前的角色设置、开场干扰项及后续通用要求不会被旧的固定角色白名单限制。

当前行动的未提交草稿、选中页签、滚动、头像显示偏好、已读信息与黎明提示属于界面状态；它们不修改服务器事实。刷新重新获取配置和对局，重连不依赖本地业务存档。倒计时只展示服务器期限，不在归零时结算票数或推进阶段。

公开聊天尚无服务接口，显示不可用说明。无本地私聊、拜访、暂停、任意醉毒/疯狂修改、模拟换角色、预览昼夜、虚构战绩、客户端自动推进或独立联机页面。未注册角色仅有静态素材，不提供可操作能力。间谍魔典通过服务端批准且玩家主动打开后的可撤销只读授权投影；使用专用组件与模型字段展示，结束查看、撤销或断线立即清除秘密席位内容。玩家收到真实夜晚信息后的已读通知独立保留，不发送不存在的能力确认命令。

## 验证

组件测试使用 `test/fixtures/snapshots.ts` 中的显式 DTO/展示快照。交互容器只记录发送命令，并由测试明确提供下一份快照，不模拟业务规则。传输与适配器测试覆盖实际序列、重连、会话错误、准备配置和命令映射；完整规则和结算由核心/服务端测试覆盖。座位几何、投票针旋转、死亡标记、布局反馈、跨面板焦点、选择权限和通知保留回归。

运行仓库根 `pnpm test:web`、`pnpm --filter @ticktale/web typecheck`、`pnpm build`。离线可直接调用已安装的包内 `.bin/vitest.cmd`、`.bin/tsc.cmd` 和 `.bin/vite.cmd`。

## Task 6 白天能力与完整交互

公开声明支持任意已入座玩家的猎手表演，包括死者；先选择目标并复核，再提交明确 slayer 声明。只缓存按对局/本人隔离的公开 intentId 与目标以恢复重试，不缓存真实技能、魔典或隐藏结果。服务器按 actor/game/intentId 去重；公开等待、座位高亮与死亡/无事结果不标记真假、醉毒或耗尽。

提名统一进入 accepting 并由说书人确认受理，再处理角色钩子；startVote 消费服务端受理令牌。日间能力裁决卡也在能力决策面板显示。声明中断投票时使用服务器初始门槛，暂停按钮和倒计时；恢复同一计票位与管家锁存。贞洁者当场处决单独显示真实处决状态，不制造投票历史。

Saint/Mayor条件预览只下发给说书人；executedToday不同于完成白天的executionResolved。本人猎手/贞洁者剩余次数表示已知公开事件，不读真实隐藏技能状态。平票、无效票、猎手结果与终局原因按服务端结果展示，客户端不推算实际死亡或胜负。

行为证据：day-declarations-ui、remote-adapter、typed-decision-ui及room/day-role-effects、day-acceptance、day-declarations、session-runtime、butler-voting。二十三角色矩阵见 docs/ui/implemented-role-interactions.md 第9节。全量测试/类型/构建结果记录在本任务报告；真实浏览器视觉验收由控制线程统一完成。
