# AI 玩家提示与回合协议

每次发言或游戏操作使用 `player-turn-v5`。模型收到两条消息，一条 `system`，一条 `user`。

~~~text
system = 共用提示 + 公开剧本角色表 + 输出 JSON 契约骨架
user   = standardSetup + output + taskGuide（发言）或 actionCommonRules（行动）
       + publicLog + taskGuide（仅行动）+ alignmentGuide + persona
       + roleStrategies（发言）或 roleAction（行动，按资格提供）
       + privateLog + information + actions + self + memory + strategy + mood
       + myPastStatements（发言）+ task + contract + repair（仅行动格式重试）
~~~

本页定义消息与操作契约。[玩家状态](player-state.md) 定义三个可回写状态块及其更新规则，[策略与表达](strategy-model.md) 说明模型如何使用它们。

## system

固定内容依次为「规则与认知边界」「本局公开剧本」「输出 JSON 契约骨架」。公开剧本以独立的 JSON 块提供 `scriptRoleIds` 与 `scriptRoles`。末节声明顶层必填键、状态补丁字段和枚举、座位与角色引用、发言气泡硬规则。本席资料与本轮资格在 user 中提供。

模型以本席认知中的阵营为目标，用中文参与血染钟楼。白天讨论、提名、投票与处决，夜晚依能力顺序行动。说书人与引擎负责结算。醉酒、中毒或身份登记会干扰读数，正式送达的信息也要结合其他线索判断。

- user 中的 `alignmentGuide` 随 `self.alignment` 选善良、邪恶或未知版。善良通常在完整报告与部分透露之间权衡，也能假跳挡刀、钓话、掩护或拖延。邪恶通常用假话或只评价别人维持掩护，也能说真话争取信任。认知未知时保留不确定性，从已知线索出发。
- `scriptRoleIds` 保留全部公开允许角色的注册 ID。`scriptRoles` 列出有公开资料的角色，每张卡提供注册 ID、名称、公开能力简介和 `category`。`townsfolk`、`outsider`、`minion`、`demon` 分别对应镇民、外来者、爪牙、恶魔。正式操作的允许选项来自本次任务。
- 发言 user 的只读 `roleStrategies` 提供 `own` 和 `bluff`。`own` 为 `{ roleId, text }`，对应本席认知角色；认知未知时 `roleId` 为 `null`，使用未知卡。`bluff` 按当前已接受状态的 `strategy.bluff.roleId` 提供另一张 `{ roleId, text }`；没有伪装或与本角色相同时为 `null`。最多两张卡。行动 user 改用 `actionCommonRules` 与可用时的 `roleAction`，不发送伪装打法卡。

伪装角色须在公开剧本中且有对应策略卡，缺卡明确报错；不依据聊天中的声明选卡。切换或清空伪装时替换或移除旧卡。`roleStrategies` 不属于 `PlayerContext` 或可回写的 `update`，实际能力与操作资格仍由 `self`、`task` 给出。

下表展示能力简介的粒度。角色 ID 采用 `packages/characters/src/registry.ts` 注册插件使用的精确拼写。

| 角色 | 注册 ID | 公开能力摘要 |
| --- | --- | --- |
| 洗衣妇 | `washerwoman` | 首夜收到两名玩家和一个镇民角色，得知其中一人登记为该角色。本人不选人。 |
| 调查员 | `investigator` | 首夜收到两名玩家和一个爪牙角色，得知其中一人登记为该角色，或得知没有爪牙。 |
| 共情者 | `empath` | 每夜得知左右最近的两名存活邻居中有几名邪恶玩家。 |
| 占卜师 | `fortuneteller` | 每夜选择两名玩家，得知其中是否有恶魔。一名善良干扰项始终被其视为恶魔。 |
| 士兵 | `soldier` | 免疫恶魔的杀害。 |
| 圣徒 | `saint` | 能力有效时，死于处决会使自己的阵营落败。 |
| 小恶魔 | `imp` | 除首夜外每夜选一名玩家杀害。用此能力自杀时，一名存活爪牙可能接任小恶魔。 |

通用硬提示、阵营指引、任务说明、输出说明和格式重试文案来自 [玩家提示目录](../../../../../packages/llm/content/player)。角色策略卡、人设卡、公开能力和完整知识资料由 [共享内容包](../../../../../packages/content/README.md)提供。说书人与 Wiki 按需读取完整资料，玩家用公开能力、本席及当前伪装角色的打法卡。

### 固定前缀与容量

引擎代其他玩家发起的选择可附 `grantedByOther: true`。该标志不含来源角色或来源席位，仍保留本席认知角色投影；本次输入省略本席角色行动卡，避免把本职能力建议套到获赠选择上。

固定提示快照的缓存键仍包含协议、提示与内容摘要、公开剧本、规则来源、本席认知角色及阵营、不同伪装角色。system 文本只依赖共用提示、公开剧本和代码声明的契约骨架，同桌各席共享相同字节。认知角色、认知阵营及伪装变化时，重建固定快照并在 user 更新本席资料。正式认知变化仍使旧的未提交请求失效。任务切换、聊天增长、笔记、姿态和情绪变化只改变 user。实际缓存命中与计费以供应商回报为准。

服务端可配置 `TICKTALE_PLAYER_INPUT_CAPACITY_CHARS`。两条消息的内容总 UTF-16 长度超限时，provider 在出站前报告容量错误。默认发送本席完整可见日志。普通任务默认输出预算为 4096 tokens，思考模式默认为 8192；提名和投票最多 512，并遵守更小的显式与预设上限。支持思考开关的预设对提名、投票强制关闭思考。

## user

`user` 由 `PlayerContext`、固定快照以及传给 `speak` 或 `decide` 的 `task` 组装。聊天共享输出说明和发言指引，行动共享输出说明和通则。两者随后发送完整公开日志。行动子类型指引紧跟公开日志，本席角色行动卡按资格放在 `roleAction`。`task.prompt` 保留正式送达的原文。

| 字段 | 来源与含义 |
| --- | --- |
| `persona` | 发言提供完整静态人设卡的 `maxBubbles`、`summary`、`traits`、`style`、`stress`、`rewrites`、`avoid`；全部行动任务（含确认）只提供 `summary`、`traits`。 |
| `standardSetup` | 按公开 `table` 总席位数（含死亡席位）查得的标准初始配比（5–15 席返回 `{ townsfolk, outsider, minion, demon }`，其余返回 `null`）。 |
| `output` | 当前发言或行动任务族的固定输出说明，位于公共日志之前。 |
| `taskGuide` | 发言指引位于公共日志之前，行动子类型指引位于公共日志之后。 |
| `actionCommonRules` | 仅行动任务提供的通则，位于输出说明之后、公共日志之前；角色专属行动卡仍在后段的 `roleAction`。 |
| `information` | 正式送达的信息和当前席位凭 grant 获准看到的魔典信息，按送达顺序分组。正式队友认识可附 `recognition`，不从正文猜测。 |
| `actions` | 本席已获接受的操作及随后送达的执行状态，采用相同分组。本人正式选人回执可附 `targetSeats`、`abilityRole`；待发送草稿不会进入。 |
| `publicLog` | 全桌公开事件、公开死亡与公聊，采用相同分组。`kind` 为 `public`、`death` 或 `chat`，公聊无 `to` 和邪恶频道标识。同一任务族、同一局面下各席共享截至此字段末尾的 user 前缀。 |
| `privateLog` | 本席可见的私聊和邪恶频道聊天，采用相同分组。私聊带 `to`，邪恶频道带 `channel: "evil"`。两类日志组内条目均保留 `kind` 和 `text`，聊天还带 `from`。坐席玩家用座位号，未坐席成员用 `{ kind: "storyteller" 或 "spectator", name }`。 |
| `myPastStatements` | 仅发言发送，从宿主 `PlayerContext.log` 中按 `kind === 'chat' && from === self.seat` 机械提取的本席过往发言清单（`{ day, phase, channel, to?, text }`），供模型核对前后口径。 |
| `self` | 本席的 `seat`、`name`、认知 `role`、认知 `alignment`、`alive`，以及下列当前授权桌面信息。`role` 是注册 ID 或 `null`，`alignment` 为 `good`、`evil` 或 `null`。 |
| `memory` | 模型跨轮保留的自由文本推理笔记 `{ notebook }`。 |
| `strategy` | 模型跨轮保留的假跳、姿态、披露程度、当前关注对象与策略笔记。 |
| `mood` | 此刻情绪状态 `{ kind, intensity }`（置于易变尾部，避免破坏前缀缓存）。 |

`self` 还包含从本席授权快照读取的 `day`、`phase`、可用时的 `dayStage`，以及公开 `table` 名册，每项仅含 `{ seat, name, alive }`。有公开提名或表决时，投影 `pendingNomination?: { nominator, nominee }` 和 `voting?: { nominator, nominee, threshold?, ballots? }`。`ballots` 原样投影本席已可见的当前 `{ seat, raised, counted? }`，保留尚未结算的公开举手状态。本席自己的 `deadVoteAvailable?: boolean`、当前剩余技能次数 `remaining?: 0 | 1` 和 `butlerVote?: { master: number | null, unlocked: boolean }` 仅在授权快照提供时投影。`dayStage` 沿用正式快照值。所有字段采用明确的白名单，实际操作仍以当前任务资格为准。

顶层 `standardSetup` 按公开 `table` 的总席位数（含死亡席位）查标准初始配比。5–15 席返回 `{ townsfolk, outsider, minion, demon }`，其他人数返回 `null`。配比是按人数固定的公开规则基准，角色能力导致的配比变化仍须结合公开信息推理。

`phase` 为 `setup`、`night` 或 `day`。输入字段的正文原样保留。宿主的 `PlayerContext.log` 先按本席受众授权过滤，再按正式送达顺序排列。出站时分别投影公开和私有记录，每条记录保留在所属日志中的送达顺序。本席能看到自己发送和收到的私聊。记录 ID 和内部排序计数仅由宿主管理。模型可以自己引用、比较和解释原文。代码处理授权、标识和顺序，不依据正文归并、去重、挑选证据或校对玩家说法。历史读取在首次请求前补齐，重放以记录标识去重。

宿主内部记录仍逐条保留 ID、日期与阶段。出站组装移除记录和账号的追踪 ID，只把连续同日期、同阶段的记录放在一组。按组再按 `entries` 顺序读取，不对日期重新排序。迟到记录可以形成重复的日期组；正文、说话者身份和收件人称呼保留，不合并或概括原话。空记录块仍为 `[]`。

人设卡的 ID 和名称用于宿主选择与内容管理。角色代码、公开角色卡的 `id` 和能力选项的 `id` 用于游戏判断和合法操作，继续保留。私聊 `task.to` 与日志使用相同的无账号 ID 参与者表达，真实收件账号由宿主预先绑定。旧声明消息引用字段退出状态与输出契约，不提供兼容回写。

~~~json
{
  "publicLog": [
    { "day": 1, "phase": "day", "entries": [
      { "kind": "chat", "from": 2, "text": "我是共情者。" }
    ] }
  ],
  "privateLog": [
    { "day": 1, "phase": "day", "entries": [
      { "kind": "chat", "from": 3, "to": 2, "text": "昨晚的数字是多少？" }
    ] }
  ]
}
~~~

`contract` 只给出 `allowMemory`、`priorBluffRole` 和 `answer.oneOf`。状态补丁的座位取自 `self.table`，角色取自 `scriptRoleIds`；只有发言可输出 `update.memory.notebook`。完整 JSON Schema 仍可通过 `buildTurnContract` 获取。全部行动任务仍能读取已有笔记，但输出契约只允许更新 `strategy`、`persona`，也允许 `update: {}`；弹性解析舍弃违规的记忆更新并保留合法动作，不清空已有笔记。

房间现有聊天允许说书人和观战者参与。上述身份标识来自正式成员与消息元数据；不能因发送者没有座位而丢弃本席可见消息，也不能伪造座位号。历史中的离席成员仍保留其发送时身份。

完整输入超过所选模型容量时明确报错，按本页失败规则处理。输出预算默认 4096 tokens，各任务都为 `update` 预留空间。宿主保留完整日志，容量估算无法容纳整份输入时结束该请求。

## task 与 answer

`task` 指明这轮唯一可答的操作或发言机会。候选、资格和期限来自宿主的正式接口或机械机会。调用的游戏、玩家、请求标识、版本和操作回执由宿主维护。授权、截止和状态版本会在提交前复核。

调用选项必须带宿主专用 `requestTask` 用量类别，不进入模型消息。公聊使用 `public-chat`；私聊由真实参与者元数据区分 `human-private-chat` 和 `ai-private-chat`，不能从 `reply` 触发词推断。提名、投票分别使用 `nomination`、`vote`，其他操作使用 `ability`。provider 校验类别与正式任务匹配，不接受缺省猜测或 `storyteller` 类别。

每轮模型只输出一个 JSON 对象，先写 `update` 再写 `answer`，两者都必填。`update` 是 [PlayerStatePatch](player-state.md)，没有变化时写 `{}`。`answer` 严格使用下面的任务形状，不能添加其他键。

~~~ts
type TurnOutput<A> = { update: PlayerStatePatch; answer: A };
type SpeechAnswer = { readonly say: readonly string[]; readonly mentions?: readonly number[] } | { readonly silent: true };
~~~

`speak` 接收 `PlayerContext` 和 `PlayerSpeechTask`，生成 `TurnOutput<SpeechAnswer>`。`decide` 接收同一 `PlayerContext` 和 `PlayerActionTask`，生成 `TurnOutput<PlayerActionAnswer>`。二者共享同一席位状态和提交顺序。

### 发言

`trigger` 可取 `opening`（开场）、`proactive`（主动发言）、`prosecute`（提名者陈述理由）、`defense`（被提名者辩护）或 `reply`（回复）。例如 `{ kind: "speech", channel: "public", trigger: "defense" }` 是公开辩护机会。`{ kind: "speech", channel: "direct", to: 4, trigger: "reply" }` 是给 4 号的私聊回复机会。主动私聊用 `proactive`，按合法对象公平轮转。每个私聊机会只有一个预先绑定的合法收件人。

首日 `chat` 从全桌随机起点按顺时针安排一轮 AI `opening`，自动跳过真人，并最多提前准备下一席。真人插话与庭审优先；已公开回应真人的席位跳过重复破冰。首日顺麦不占每日自主讨论轮数，也不触发 AI 横向接力和呼吸窗；模型请求与 token 仍计入实际预算。次日起优先由当日尚未发言的新死亡席位以 `opening` 破题，正常计算讨论轮数。普通自主公聊也可在空闲的提名等待期进行，主动私聊仅在 `chat` 发起。

`answer` 二选一。`{"say":["…"]}` 包含 1 至 `persona.maxBubbles` 条按顺序投递的聊天气泡，上限为 2 条。每条气泡须为单行 NFC 可见文本，长度为 1–300 个 Unicode 码点。只有公聊可带 `mentions`，值为 `self.table` 中 1–2 个互不重复的座位号。`{"silent":true}` 表示沉默，也允许回写状态。`update.strategy.disclose`、假跳阶段和当下语气应由模型与发言一并考虑。

私聊 `task.to` 使用与日志相同的参与者标识，支持回复仍在房间中的说书人或观战者。宿主在调用前绑定唯一收件账号并检查当前权限；模型答案不携带或改变收件人。座位认知与游戏操作的候选范围仍只使用真实座位号。

下面是一轮善良调查员在公开辩护机会中的完整输出。其正式信息为“2 号和 5 号中，一人登记为投毒者”，桌上已有 4 号催报，模型将正式读数与对 4 号的看法分开表达。

~~~json
{
  "update": {
    "memory": {
      "notebook": "[D1公聊] 4号尚未报读数却催我交底；[推演] 2/5中至少1名登记投毒者"
    },
    "strategy": { "stance": "defend", "disclose": "full", "push": { "target": 4 } },
    "persona": { "mood": { "kind": "pressed", "intensity": 2 } }
  },
  "answer": {
    "say": ["我是调查员，2 和 5 里有一个登记为投毒者。", "4 号，你自己拿到了什么？"],
    "mentions": [4]
  }
}
~~~

沉默同样返回两块，例如 `{"update":{},"answer":{"silent":true}}`。

### 游戏操作

下表列出每类任务的专有输入与唯一答案。`kind` 必须匹配任务，获准跳过时使用表中的独立形状。

| `task.kind` | 任务给出的参数 | `answer` 与正式执行 |
| --- | --- | --- |
| `choosePlayers` | `candidates` 座位、`min`、`max`、可选 `allowedCounts` | `{"kind":"choosePlayers","seats":[2,5]}`。列表内座位须唯一、属于候选且数量合法。存在 `allowedCounts` 时，数量还须在该集合中，例如 `[0,2]` 表示跳过或恰好选两人；没有该字段时仍是连续范围。空数组通过同一 `decision.answer` 正式提交。 |
| `chooseRole` | `candidates` 注册 ID、`allowSkip` 可空资格 | `{"kind":"chooseRole","roleId":"empath"}`。ID 必须在候选中。仅当原能力明确允许为空且任务带 `allowSkip: true` 时，接受 `{"kind":"chooseRole","roleId":null}` 并用 `decision.answer` 提交 `null`。该资格从引擎贯穿授权 DTO。 |
| `chooseAlignment` | `candidates` 阵营 | `{"kind":"chooseAlignment","alignment":"good"}`。从候选的 `good`、`evil` 中选择，用 `decision.answer` 提交。 |
| `nominate` | `candidates` 座位 | `{"kind":"nominate","targetSeat":4}`，按当前窗口和资格执行 `game.command / nominate`。可用 `{"kind":"skip"}` 放弃本次机会。 |
| `vote` | `nominator`、`nominee`、`canRaise`、`isDead`、`deadVoteAvailable` | `{"kind":"vote","raised":true,"useDeadVote":false}` 为存活且有资格的举手。执行 `vote.set`。资格限制和死亡票见下文。 |
| `ability` | `options` 数组，每项为 `{ id, description, targetSeats? }`，以及 `allowSkip` | `{"kind":"ability","optionId":"slayer-4"}`。只能选列出的 ID，执行 `game.command / publicClaim`。获准放弃时答 `{"kind":"skip"}`；月之子公开选择为必选，猎手继续可跳。 |
| `confirm` | 正式向本席授权且可答的确认 | `{"kind":"confirm"}`。当前普通玩家宿主没有该任务的生产入口，保留结构契约与授权校验。说书人的确认由其本人路径处理。 |

投票受时限、游标、写入暂停与当前资格限制，包括管家解锁。举手要求 `canRaise: true`。亡者举手还要求 `isDead: true`、`deadVoteAvailable: true`，并显式答 `useDeadVote: true`。存活玩家举手和任何不举手都用 `useDeadVote: false`。例如当前任务为

~~~json
{
  "kind": "vote",
  "nominator": 2,
  "nominee": 4,
  "canRaise": true,
  "isDead": true,
  "deadVoteAvailable": true
}
~~~

可提交以下完整输出。

~~~json
{
  "update": {},
  "answer": { "kind": "vote", "raised": true, "useDeadVote": true }
}
~~~

公开技能保留猎手射击和月之子死后公开选择的窗口、次数、目标检查与结算。发言里的宣称不会产生游戏操作。实际目标资格始终以 `task` 和引擎为准，可以包含引擎明确给出的死亡座位。除提名和允许放弃的公开技能外，选择按其正式值提交，必答任务拒绝 `skip`。

魔典由宿主沿用同一 grant 的 `open → viewing → finish` 流程。它每次行使权限前复查当前授权，只把本席获准的 `viewing` 内容加入 `information`。模型没有读取全局魔典的能力，魔典也不是额外的模型任务。

## 提交、取消与失败

同席公聊、私聊和操作共用一条提交序列。强制选择和投票优先于可选发言，辩护优先于普通发言。发言草稿在同阶段收到新公聊或私聊时继续有效；阶段、提名、投票、资格或期限改变时仍按生命周期取消或过期。同席状态提交的内部版本检查继续生效。消息收件人、优先级与间隔按事件元数据和时钟决定。

- 首泡接受后保留同席提交锁，待尾泡投递完成或频道合法窗口结束时统一提交状态并释放锁；已接受的首泡保证状态更新只提交一次。尾泡等待 1300–2200 毫秒加每个 Unicode 码点 45 毫秒，封顶 4200 毫秒。公聊全场间隔为 2600–4500 毫秒，`opening` 为 1800–3000 毫秒，均从这一组结束时刻计算。公聊按最近四次发言人次防止连庄及霸麦，AI 多泡发言按一组计一次；真人唤醒与庭审控辩豁免此过滤。私聊保留 2000–6000 毫秒的频道冷却。`silent` 在调度正式采纳时提交，并且不占发言冷却。
- 操作以正式接受回执为提交点。耗时结算可以随后完成，送达的新事实进入下一轮输入。获准 `skip` 由协调器采纳后提交，空角色与空座位选择须等待引擎真正接受。
- 模型完成时只得到草稿。取消、超时、结构失败、无效操作和明确拒绝时丢弃整份草稿。进入提交后先完成本次操作接收和状态提交，再处理下一同席回合。
- 关联使用局、执行者、操作 ID、频道、收件人与稳定记录 ID 或序号。同一 AI 操作重试使用相同操作 ID，返回同一接受回执，回写至多一次。接受结果不明时先按操作 ID 查回执或刷新正式结构化状态，再决定是否做默认操作。
- 网络或格式失败在期限和额度内最多按同一协议再尝试一次。可选聊天、提名和技能失败则放弃机会。投票失败保留已获接受的票，尚未投票时使用不举手、不消耗死亡票。强制选择优先正式默认值，再按当前合法候选的稳定顺序取满足最小数量的值。允许空答的选择提交对应正式空值。机械默认操作没有模型 `update`。
- 行动格式重试沿用原 `system`，在 `user` JSON 末尾追加顶层 `repair` 作为重答指令。模型答复解析失败时，指令附上脱敏的 JSON 语法说明或本地契约校验诊断。普通诊断规整为单行，最多 160 个 Unicode 码点。受控候选错误保留完整的合法选项。

运行时使用结构与游戏资格检查、[状态标签与更新规则](player-state.md) 和回执处理。它将原始聊天交给模型，模型自行判断话的可信度、战术意义与连续性。
