# AI 玩家状态与局部更新

本页定义 [回合协议](prompt.md) 中唯一可回写的 `PlayerState`。每个席位在每局持有一份状态。模型从本席可见事实形成判断，并且可以在任何有效回合中更新它。状态与宿主投影的正式事实分开，身份假设和策略笔记不能改变引擎身份、权限或操作结果。

## 完整状态

| 路径 | 结构与含义 |
| --- | --- |
| `memory.notebook` | 自由文本中文推理笔记（字符串），用于记录多世界分支推演、配比与生死账、读数可信度评估、关键座位认领与矛盾点及待核验问题。 |
| `strategy.bluff` | `null` 或下节定义的假跳对象，记录当前计划或最近一次假跳的进展。 |
| `strategy.stance` | `push` 主动施压、`watch` 继续观察、`defend` 应对压力。 |
| `strategy.disclose` | `full` 完整透露身份及已有读数、`half` 部分透露、`fake` 投放假内容、`others-only` 只评别人。 |
| `strategy.push` | `null` 或 `{ target: 座位号 }`，表示想把注意力引向谁。 |
| `strategy.note` | 给下轮自己的简短策略笔记。 |
| `persona.cardId` | 宿主内部保存所选人设卡 ID，用于读取卡面。模型输入包含卡面的表达配置及 `mood`。 |
| `persona.mood` | `{ kind, intensity }`。`kind` 为 `calm`、`pressed`、`angry`、`eager`、`uneasy`，`intensity` 为整数 `1`、`2` 或 `3`。 |

记忆和策略里的座位只要求真实存在于本席授权的桌面范围，死者仍可被讨论和怀疑。角色 ID 按注册表与公开剧本校验。实际操作另用每次 `task` 的候选和资格。模型可以根据自己读数的可靠程度重估怀疑，也可以依据独立证词维持怀疑。程序只读取结构，怀疑标签没有对应分值或跨轮调幅。

### 假跳对象

~~~ts
interface PlayerBluff {
  roleId: string;
  why: 'magnet' | 'bait' | 'cover' | 'stall' | 'blend' | 'pollute' | 'frame';
  stage: 'planned' | 'claimed' | 'covering' | 'dropped';
  reading?: string;
  exit?: { when?: string; line?: string; how?: 'jam' | 'counter' | 'pass' };
}
~~~

`roleId` 是假跳的注册角色 ID，`why` 是动机，`reading` 可保存编过的读数。`exit` 可按需记录收场时机、接话和接法，各子字段均可省略。声明进展由 stage、reading 和策略笔记表达，不记录消息编号。阶段、动机与接法的语言指导见 [策略与表达](strategy-model.md)。

### 初始化

- `memory` 为 `{ notebook: "" }`。
- `strategy` 为 `{ bluff: null, stance: "watch", disclose: "others-only", push: null, note: "" }`。
- 初始 `persona.cardId` 取所选人设卡的 `id`。人设卡含 `id`、`name`、`nickname`、`maxBubbles`、`summary`、`traits`、`style`、`stress`、`rewrites`、`avoid`。`id` 和 `name` 用于内容管理，`nickname` 是界面显示名且不进入提示词，`maxBubbles` 取 `1` 或 `2`。`rewrites` 的每项为 `{ plain, say }`，`say` 含 1 至 `maxBubbles` 条单行 NFC 气泡，每条最多 300 码点，并省略固定数字座号。加载器校验全卡并冻结各数组与改写项。`state.ts` 初始化 `mood` 为 `{ kind: "calm", intensity: 1 }`。

初始化函数接收其他授权座位号。后续更新按完整授权座位范围校验，允许模型在需要时补入当前还没有记录的桌面座位。内容包保存通用卡片，局内回写只进入本席运行时状态。

## PlayerStatePatch

每个 `TurnOutput` 都带 `update`。`{}` 合法。省略状态块、块内字段或未提及座位时，保留其原值。只接收本节定义的对象键和深度，遇到未知键拒绝整份结果。

| 路径 | 合并方式 |
| --- | --- |
| `memory.notebook` | 给出时整段替换，省略则保留原值，`""` 清空。 |
| `strategy.stance`、`disclose`、`note` | 给出哪个就替换哪个。 |
| `strategy.push` | 给出完整 `{ target }` 替换。显式 `null` 清空。 |
| `strategy.bluff` | 显式 `null` 清空。已有同一角色时可省略 `roleId` 或写同一 ID，并局部更新已定义字段。新建或换 `roleId` 时只必填 `roleId`、`why`、`stage`，`reading` 与 `exit` 可省略；旧对象所有字段一起替换。 |
| `strategy.bluff.exit` | 同一角色可按 `when`、`line`、`how` 局部更新。 |
| `persona` | 只接受 `mood` 的 `kind`、`intensity`。卡面和卡片选择均由宿主维护。 |

`null` 用于清空 `strategy.bluff` 或 `strategy.push`。`bluff.reading` 与 `bluff.exit` 也兼容 `null`，解析时按省略处理；同角色保留已有资料，新建或换角色时不继承旧资料。换角色时如果省略 `reading` 或 `exit`，新对象就没有这些可选字段。旧身份与换牌理由可由模型自己记在 `strategy.note`。

### 结构校验

代码校验 `memory.notebook` 为字符串、`strategy.push.target` 为本席授权座位、`strategy.bluff.roleId` 为公开剧本注册角色 ID，以及 `strategy` 与 `persona.mood` 的合法枚举值；拒绝未知键和无效情绪档。宿主不从正文或笔记中解析或覆盖任何状态。

### 局部更新示例

当轮没有值得发给其他人的话，但模型想更新多世界推理笔记并调整策略与情绪。

~~~json
{
  "update": {
    "memory": {
      "notebook": "[D2公聊] 4号未解释改口原因；[推演] 世界A：4号邪恶则2号读数成立；世界B：2号受干扰"
    },
    "strategy": { "push": null },
    "persona": { "mood": { "kind": "uneasy" } }
  },
  "answer": { "silent": true }
}
~~~

`memory.notebook` 替换为新文本，策略与情绪按给定字段局部合并，情绪强度保留。调度接受沉默之后，协调器才把这一份更新写入下一轮读取的本席状态。提交、失败和回执以 [回合协议](prompt.md) 为准。
