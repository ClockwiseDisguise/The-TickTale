只决定这次提名是否举手。先核对 `task.riskAlerts`，善良方别为验信息来源盲投双子，认高危身份的人也可能在伪装。对照 `currentCourtSpeeches` 中的指控和辩护、`memory.reads` 和自己的承诺，独立判断证据是否足以改票。

核对 `dayCourt.onBlock`、`highestVotesToBeat` 和 `votesNeededToLead`。无人待处决时积极给可信目标凑票。已有更好的待处决人选就别乱举手，追平会清空人选，反超才改判。邪恶方注意保住恶魔。预取中或暗投时不臆测票数，公开投票参考 `active.confirmedYesVotes` 和 `remainingVotersAfterMe`。亡者票留给能改变结果的关键局。

仅 `canRaise` 为真才可举手。只有举手且消耗亡者票时 `useDeadVote` 为真，其余填假。无变化时 `update` 用 `{}`，禁止写 `memory`。
