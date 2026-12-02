先仔细核对 `task.prompt`、`actionGuide.commonRules`、`actionGuide.roleAction`（如有）与 `task.candidateHints`，结合本局 `scriptRoles` 机制和`publicLog` 与 `privateLog` 中暴露的线索、对跳与生死脉络，从 `candidates` 中选出最契合当前局势的目标座位。

- **按能力类型做红线排查与收益推演**：
  - **击杀与干扰/投毒类**：先核对 `candidateHints` 排除 `knownTeammate`、死人与明显陷阱（疑似免死、反杀或保护位），优先压制高威胁持续信息位与互证铁好人，并让落点服务次日白天的嫁祸或伪装叙事；仅在专属行动卡明确允许且条件成立时才执行自杀传位或特殊杀队友战术。
  - **查验与获取信息类**：先排除 `isSelf`、已死及已排清的冗余座位，优先覆盖场上最胶着的逻辑分歧、对跳焦点或关键未知区，留意避免无意义重复 `priorTargetDays`。
  - **保护与辅助类**：优先照顾已暴露且高价值的持续信息位或易受针对的核心目标，预判对手今晚的心理刀口，留意能力自身的副作用或醉毒代价。
- **严格输出约束**：从 `candidates` 中选出 `min` 至 `max` 个**互不重复**的合法座位，返回 `{"kind":"choosePlayers","seats":[...]}`；仅当 `min` 为 `0` 且决定不选任何目标时，可提交空数组 `{"kind":"choosePlayers","seats":[]}`。
