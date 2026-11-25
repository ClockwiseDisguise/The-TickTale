# AI 玩家状态与局部更新

本页定义 [回合协议](prompt.md) 中唯一可回写的 `PlayerState`。每个席位在每局持有一份状态。模型从本席可见事实形成判断，并且可以在任何有效回合中更新它。状态与宿主投影的正式事实分开，身份假设和策略笔记不能改变引擎身份、权限或操作结果。

## 完整状态

| 路径 | 结构与含义 |
| --- | --- |
| `memory.ownInfoTrust` | 0–1 的有限数值，表示对自己收到的读数有多大把握。 |
| `memory.suspicion` | 座位号到五档标签的映射，取 `高度怀疑`、`有些怀疑`、`中立`、`比较信任`、`高度信任`，表示对该席站在邪恶一方的判断。输入、回写和存储均使用标签。 |
| `memory.realRole` | 座位号到 `{ candidates, note }` 的映射。`candidates` 是由 `{ role, sure }` 组成的数组。`role` 是公开剧本中的注册角色 ID，`sure` 是该角色假设的权重。`note` 是模型对该席的一句简短判断。各候选互斥，可以横跨阵营或包含多个不同的恶魔角色。合计未满 1 的余量代表未确定的部分，空数组表示暂时没有候选。 |
| `memory.links` | `{ a, b, kind, strength }` 数组。`a`、`b` 是座位，`kind` 为 `ally` 或 `opposed`，分别表示可能同伙或对跳、互斥。`strength` 是 0–1 的有限数值。 |
| `strategy.bluff` | `null` 或下节定义的假跳对象，记录当前计划或最近一次假跳的进展。 |
| `strategy.stance` | `push` 主动施压、`watch` 继续观察、`defend` 应对压力。 |
| `strategy.disclose` | `full` 完整透露身份及已有读数、`half` 部分透露、`fake` 投放假内容、`others-only` 只评别人。 |
| `strategy.push` | `null` 或 `{ target: 座位号 }`，表示想把注意力引向谁。 |
| `strategy.note` | 给下轮自己的简短策略笔记。 |
| `persona.cardId` | 所选人设卡的 ID。卡面文本不在运行时状态里，组装提示时按 ID 从内容包读取。 |
| `persona.mood` | `{ kind, intensity }`。`kind` 为 `calm`、`pressed`、`angry`、`eager`、`uneasy`，`intensity` 为整数 `1`、`2` 或 `3`。 |

记忆和策略里的座位只要求真实存在于本席授权的桌面范围，死者仍可被讨论和怀疑。角色 ID 按注册表与公开剧本校验。实际操作另用每次 `task` 的候选和资格。模型可以根据自己读数的可靠程度重估怀疑，也可以依据独立证词维持怀疑。程序只读取结构，怀疑标签没有对应分值或跨轮调幅。

### 假跳对象

~~~ts
interface PlayerBluff {
  roleId: string;
  why: 'magnet' | 'bait' | 'cover' | 'stall' | 'blend' | 'pollute' | 'frame';
  stage: 'planned' | 'claimed' | 'covering' | 'dropped';
  reading?: string;
  claimedAt?: { day: number; msgId: string };
  exit: { when: string; line: string; how?: 'jam' | 'counter' | 'pass' };
}
~~~

`roleId` 是假跳的注册角色 ID，`why` 是动机，`reading` 可保存编过的读数。`exit` 记收场时机、接话和可选的接法。`claimedAt` 仅填写模型已经从可见日志知道的声明编号，当轮发送前通常未知，可以留待下轮补。阶段、动机与接法的语言指导见 [策略与表达](strategy-model.md)。

### 初始化

- `memory.ownInfoTrust` 为 `0.5`。每个其他座位的 `suspicion` 为 `中立`，`realRole` 为 `{ candidates: [], note: "" }`。`links` 为 `[]`。
- `strategy` 为 `{ bluff: null, stance: "watch", disclose: "others-only", push: null, note: "" }`。
- 初始 `persona.cardId` 取所选人设卡的 `id`。人设卡含 `id`、`name`、`who`、`voice`、`lines` 和可选 `avoid`，前两项用于内容管理；`lines` 是 2–4 条 `{ when, say }`，只写处境不写座位。加载时校验字段长度上限，超限或字段不符即拒绝整份内容包。`state.ts` 初始化 `mood` 为 `{ kind: "calm", intensity: 1 }`。

初始化函数接收其他授权座位号。后续更新按完整授权座位范围校验，允许模型在需要时补入当前还没有记录的桌面座位。内容包保存通用卡片，局内回写只进入本席运行时状态。

## PlayerStatePatch

每个 `TurnOutput` 都带 `update`。`{}` 合法。省略状态块、块内字段或未提及座位时，保留其原值。只接收本节定义的对象键和深度，遇到未知键拒绝整份结果。

| 路径 | 合并方式 |
| --- | --- |
| `memory.ownInfoTrust` | 给出时单值替换。 |
| `memory.suspicion` | 按座位合并，只更新给出的标签。 |
| `memory.realRole` | 按座位合并。该席的 `note` 与 `candidates` 各自可选。此前不存在的席位以空候选、空笔记起步。给出 `candidates` 时，整个数组作为该席的新请求，按下节计算保存结果。`[]` 表示将所有旧候选的请求权重设为零。 |
| `memory.links` | 整个数组替换，`[]` 清空。 |
| `strategy.stance`、`disclose`、`note` | 给出哪个就替换哪个。 |
| `strategy.push` | 给出完整 `{ target }` 替换。显式 `null` 清空。 |
| `strategy.bluff` | 显式 `null` 清空。已有同一角色时可省略 `roleId` 或写同一 ID，并局部更新已定义字段。新建或换 `roleId` 时提交完整新对象，包含 `roleId`、`why`、`stage` 和带 `when`、`line` 的 `exit`，旧对象所有字段一起替换。 |
| `strategy.bluff.exit`、`claimedAt` | 同一角色的 `exit` 可按 `when`、`line`、`how` 局部更新。给出 `claimedAt` 时须同时给 `day` 和 `msgId`，整体替换。 |
| `persona` | 只接受 `mood` 的 `kind`、`intensity`。卡面文本只读，出现 `who`、`voice`、`lines`、`avoid` 或 `cardId` 时整份结果被拒绝。 |

`null` 在 patch 中仅用于清空 `strategy.bluff` 或 `strategy.push`。换假跳角色时如果省略 `reading`、`claimedAt` 或 `exit.how`，新对象就没有这些可选字段。旧身份与换牌理由可由模型自己记在 `strategy.note`。

### 数值顺序

1. 先检查结构。拒绝非有限数值、未知座位或角色、同一候选数组中的重复角色 ID 和无效情绪档。`ownInfoTrust`、`links[].strength` 的有限请求值钳制到 0–1。`suspicion` 只验证标签。
2. 对提交了 `candidates` 的席位，取新旧角色 ID 的并集。某角色旧权重为 `p`、新请求为 `r`。新增角色的 `p` 取 0，遗漏旧角色的 `r` 取 0。先算 `L=max(0,p−0.15)`、`U=min(1,p+0.15)`，再算 `x=clamp(r,L,U)`。
3. 若 `sum(x)≤1`，取 `y=x`。若 `sum(x)>1`，只压缩各项高于下限的部分，使用 `y[i] = L[i] + (x[i] - L[i]) * (1 - sum(L)) / sum(x - L)`。因此最终总和不超过 1，各候选与旧值也最多相差 0.15。最后去除零权重候选，按权重降序稳定排列。

数组整体替换作用于模型的新候选请求，宿主依上述数值顺序生成保存结果。比如旧候选 `poisoner` 权重 0.40，单轮写 `candidates: []` 后还会留下 0.25，下轮可继续要求衰减。整项 `candidates` 省略时权重保持原值。宿主不从正文、读数可信度或情绪推断数值。

### 局部更新示例

原状态有 2、4、5 号的判断，4 号的 `poisoner` 候选权重为 0.40。当轮没有值得发给其他人的话，但模型想重新标记 4 号并记录理由。

~~~json
{
  "update": {
    "memory": {
      "suspicion": { "4": "高度怀疑" },
      "realRole": { "4": { "note": "还没有解释第二天改口的原因。" } }
    },
    "strategy": { "push": null },
    "persona": { "mood": { "kind": "uneasy" } }
  },
  "answer": { "silent": true }
}
~~~

4 号的候选权重和其他两席的状态照旧，只有 4 号的怀疑标签、笔记、当前关注对象和情绪类型发生变化。情绪强度保留。调度接受沉默之后，协调器才把这一份更新写入下一轮读取的本席状态。提交、失败和回执以 [回合协议](prompt.md) 为准。
