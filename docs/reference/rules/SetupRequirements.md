# 准备期角色选择契约

[房间协议](../../../packages/protocol/src/version.ts)使用统一的说书人身份。真人说书人在本地编辑草稿，再一次提交完整开局配置。运行方式见 [Runtime.md](../../guides/operations/Runtime.md#账号与房间)，源码入口见[工程导览](../platform/README.md)。

## 两类角色声明

setup.rules 描述完整座位表上的结构约束，例如配比、恶魔邻座和替换爪牙规则。结构规则在完整配置上判断，不能把不完整的单座编辑直接当作非法开局。

setup.requirements 描述角色需要预先提供的值，例如酒鬼的 disguise。每项声明包含唯一 id、kind: role、prompt 与同步 candidates(view) 函数。候选函数只读取 SetupCandidateView 的剧本、当前预设和角色注册表，不读取 PluginContext，不开决策或修改状态。

角色 choices 形状为 rolePresets[].choices: Record<requirementId, RoleId>。只接受该角色实际声明的键，值必须位于当前候选中；候选为空代表这项选择无解。

## 房间身份与配置归属

房间使用必填的 storyteller：human + accountId 或 ai。创建房间即由建房者担任未入座的真人说书人；需要 AI 主持时再由当前房主切换。

- 真人房：说书人在浏览器 preparation 草稿中编辑角色与 choices，只有该账号可提交最终配置。
- AI 房：房主管理公开剧本、人数和时间，可以自行入座或在场外管理。服务器在开局时生成完整随机角色与 choices。
- 玩家和旁观者的公共准备投影不包含逐座角色、choices 或会暴露角色的 requirement 提示。

旧的 room.presetRole、room.clearRolePreset、room.setRoleChoice、room.randomizeRoles 和对应 RoomManager 方法均已删除，不提供别名或转发。

## 当前数据流

~~~text
真人本地 preparation 草稿
  ├─ 选择角色 / choices / 随机预设
  ├─ 复用 core 纯规则计算候选、配比与就绪清单
  └─ game.start { roomId, configuration: { seatCount, script, rolePresets, times } }

AI 房主 game.start { roomId }
  └─ 服务器 randomRolePresets 生成完整角色与 choices

RoomManager.startGame
  ├─ 权限、实际人数与入座检查
  ├─ startSeats 校验完整角色和 choices
  ├─ 派生 setupChoices
  └─ GameSession.start → engine.start
       ├─ assertValidSetup 再次校验
       ├─ GameSetup.setupChoices 保存本局输入
       ├─ PluginContext.setup.choices 只交给本座角色
       └─ onDealt 交付玩家认知身份
~~~

真人开局必须提供完整 configuration；缺失返回 invalid-game-setup。AI 开局拒绝客户端提供 configuration，避免玩家指定或获知隐藏角色。完整配置校验成功才提交房间和对局，拒绝不会改写大厅或本地草稿。

服务端没有分步角色草稿写接口。浏览器按房间、创建时间和账号保存标签页草稿；座位变化依据稳定 seatIds 同步，删除座位只清理对应预设，保留的预设跟随编号调整。换角色、剧本或候选变化后，由本地草稿删除失效选择，不静默换成另一个值。

## 校验时机

| 时机 | 处理 |
| --- | --- |
| 真人本地编辑 | 计算候选、重复角色、配比与设置问题，控制可选项和分发按钮 |
| AI 随机生成 | 按设置修饰后的配比生成，补齐 choices，完整座位表有上限重试 |
| RoomManager.startGame / startSeats | 对权限、座位、人数、角色、结构规则、缺失或越界 choices 做最终门禁 |
| engine.start | 按相同内核再次验证，防止越过房间层的无效输入 |
| 角色 onSetup | 消费已经验证的本座 choices，交付认知身份 |

房间层始终向 core 提供 setupChoices（即使为空 Map），因此声明了 requirement 却没填值会被拒绝。内核保留不提供 setupChoices 的直接调用方式，例如 CLI 手玩时酒鬼在 onSetup 通过 Storyteller.decide 现场选择；这属于内核宿主行为，不是房间旧接口。

## 随机生成

服务器 AI 开局和浏览器真人随机草稿均使用 core 的配比与角色声明。先抽取满足人数与设置修饰的角色组合，再分配座位、为 requirements 选择候选，并校验完整配置。抽样受注入的随机源控制；不可行候选或邻座约束耗尽重试时给出可读错误，不返回一份无效的可开局配置。

服务器生成函数位于 packages/room/src/preparation.ts 的 randomRolePresets；浏览器草稿位于 apps/web/src/features/game/preparation。两条入口都通过完整开局校验，不再通过服务端逐座命令编辑角色。

## 信息边界与回归覆盖

玩家身份由 onDealt 交付，酒鬼获得伪装角色，真人说书人仍可查看真实身份。GameView 不暴露准备期 choices。公共 readiness 不能替代真人本地草稿的最终清单；AI readiness 根据公开剧本、人数和入座判断，具体随机配置仍由开局门禁验证。

相关测试覆盖候选声明与缺失值、越界值、未声明键、空候选，完整配置原子拒绝、随机邻座约束、身份认知交付及玩家信息隔离。已删除的协议命令作为负向用例检查，测试夹具仅在测试目录本地准备完整配置，再调用当前 startGame 入口。
