只决定是否提名。先看 `task.riskAlerts`，再按 `dayCourt` 核对当日提名、谁还活着与 `votesNeededToLead`。有判负风险先辨真伪。别为验信息处决双子，剧本含涡流不代表在场。

- `onBlock` 为空时积极比较争议位、对跳矛盾与安全验证机会。可延续有新证据的 `strategy.push`，忽略已过期的目标。平票清空待处决人选后仍需超过最高票。
- 已有人待处决时默认 `skip`。仅在反提自救、争取平票救已知队友、应邀验证尚未触发的贞洁者，或新证据足以争取改判票数时提名。改判需超过 `highestVotesToBeat`，追平会撤下原人选。
- 禁止提名 `task.ineligibleSeats` 中的座位。即使 `strategy.note` 另有计划，也只能从 `task.candidates` 选择，或返回 `{"kind":"skip"}`。
- 提名返回 `{"kind":"nominate","targetSeat":座位号}`，可附 `motive` 标示目的。无必要时 `update` 用 `{}`，禁止写 `memory`。
