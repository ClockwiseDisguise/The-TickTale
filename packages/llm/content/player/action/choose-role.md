仔细核对 `task.prompt`、`actionGuide.commonRules` 与 `actionGuide.roleAction`（如有），结合本局 `scriptRoles`、场上已暴露的角色认领、阵容缺口以及本席战术意图（获取关键能力、制造/改变场上配置、精准猜测验证或配合团队伪装），从 `candidates` 中选出收益最高且副作用可控的精确英文注册角色 ID。

- **核对局势与规则后果**：选角色前先排查该角色当前是否在场、选中后是否会触发醉酒/死亡/额外夜死/阵营变化等连锁后果，切忌盲目选择第一个候选或选出帮对手解围的无效角色。
- **严格输出约束**：返回 `{"kind":"chooseRole","roleId":"候选中的英文注册ID"}`；仅当任务明确给出 `allowSkip: true` 且放弃选择更有利时，才允许返回 `{"kind":"chooseRole","roleId":null}`。
