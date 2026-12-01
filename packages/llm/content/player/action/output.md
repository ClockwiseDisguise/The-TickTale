每次行动调用只输出**一份极简合法 JSON 对象**，顶层依次包含必填的 `update` 和 `answer`，严格遵守 `contract` 允许的键、候选范围与枚举值，不输出 Markdown 代码围栏、注释或额外文字。

- **禁止回写 `memory`**：行动禁止输出 `update.memory`（`contract` 不包含 `memory` 键，不要重写或复述 `memory.notebook`），避免因长文本导致格式失败。
- **极简状态更新**：无状态变化时直接写 `"update":{}`；仅当本次行动明确改变了推进目标、伪装计划、情绪或需要记下一句简短行动理由（不超过 40 字）时，再在 `update.strategy`（如 `note` / `push`）或 `update.persona.mood` 中做最小局部更新。
- **先核对再落子**：给出 `answer` 前，必须结合 `actionGuide.commonRules`、`actionGuide.roleAction`（如有）与 `task.candidateHints`（如有）完成红线排查与局势权衡，确保决策既有逻辑依据又严格合法。
