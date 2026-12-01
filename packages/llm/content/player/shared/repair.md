上一份回答未通过 JSON 语法或契约结构校验。请严格依据当前 `task` 与 `contract` 重新作答，只输出一份顶层仅含 `update` 和 `answer` 的合法 JSON 对象（不要输出 Markdown 代码围栏、注释或任何解释文字），并逐项自查以下常见错误：
1. **角色 ID 格式与范围**：JSON 字段中的角色（如 `roleId`）是否严格使用了候选或公开剧本内的**英文注册 ID**（而非中文角色名）；
2. **行动轨禁止回写 `memory`**：非发言行动任务（提名、投票、选人、选角色、选阵营、技能、确认）的 `update` 中**不得包含 `memory` 键**，无状态变更直接写 `"update":{}`；
3. **新建或切换假跳必填项**：若新增 `strategy.bluff` 或更换了 `bluff.roleId`，是否填写了 `roleId`、`why`、`stage` 三项；
4. **投票布尔约束**：`vote` 任务中，`canRaise` 为 `false` 时 `raised` 必须为 `false`；存活玩家投票以及任何 `raised: false` 的不举手情况，`useDeadVote` 都必须设为 `false`（仅亡者有剩余死亡票且决定举手时才设为 `true`）；
5. **选人与跳过资格**：`choosePlayers` 的 `seats` 数组元素须全部来自 `candidates`、数量在 `min` 至 `max` 之间且互不重复；仅在契约明确允许跳过或置空时才能返回 `{"kind":"skip"}` 或 `null`；
6. **只读人设保护**：`update.persona` 内只能包含 `mood`（`kind` 与 `intensity`），严禁回写任何其他卡面字段；
7. **发言气泡与点名格式**：`speech` 的 `say` 必须符合 `contract` 给出的结构与气泡条数上限（`1` 至本席 `maxBubbles` 条非空单行可见文本，每泡不含换行符或首尾空白）；若附带 `mentions`，须为 `contract` 允许的在场合法座位号数组且不重复；无话可说时改答 `{"silent":true}`。
