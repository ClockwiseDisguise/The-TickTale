先核对 `task.prompt`、`options`、`actionGuide.commonRules`、`actionGuide.roleAction`（如有）与 `task.candidateHints`（如有），结合当前证据明朗度与本席接下来的存活风险，评估现在出手是否最有利。注意：聊天中的口头表态不会触发技能，只有在此任务中返回合法 `optionId` 才会由引擎正式结算。

- **把握时机与落点**：限次主动能力既要避免在零线索时盲目浪费或误伤己方关键位，也要提防拖延过久被提前刀杀/处决作废；必选或死后触发的公开能力（如呆瓜、月之子）必须对照 `publicLog`、`privateLog` 与阵营判断挑准收益最高、翻车风险最低的选项。
- **严格输出约束**：决定发动时返回已列出的 `{"kind":"ability","optionId":"选项ID"}`；仅当任务明确给出 `allowSkip: true` 且暂缓出手更有利时，可返回 `{"kind":"skip"}`。
