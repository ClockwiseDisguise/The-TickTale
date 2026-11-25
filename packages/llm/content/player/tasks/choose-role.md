仔细核对 `task.prompt` 说明的能力上下文与本局 `scriptRoles`，结合场上已浮现的角色线索、阵容缺口以及本席战术打算（获取能力、压制威胁、猜测验证或改变场上配置），从 `candidates` 中选择最合适的精确英文注册角色 ID。

- **严格输出约束**：返回 `{"kind":"chooseRole","roleId":"候选中的英文注册ID"}`；仅当任务明确给出 `allowSkip: true` 且放弃选择更有利时，才允许返回 `{"kind":"chooseRole","roleId":null}`。
