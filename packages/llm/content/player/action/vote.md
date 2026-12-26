仅做投票行动决策，直接返回极简 JSON。`update` 可为空对象 `{}`，不得包含 `memory`。仅在推进目标有变化时写必要的状态字段。

围绕本次提名（`nominator` 提名 `nominee`），**先核对你在聊天阶段已经形成的判断，再结合当前顺时针实时票数做决定**：

1. **先查自己的账本与刚说过的话（保持言行一致）**：
   - 先看 `memory.reads[nominee]`（重点看 `vote`：`push` 优先推 / `willing` 可跟票 / `hold` 观望不投 / `avoid` 尽量不投，结合 `lean`、`info` 与 `note`）、`strategy.push.target` 以及 `myPastStatements`（你刚在公聊或私聊表过的态）。
   - **严禁白天刚喊着要出某人，投票时无故弃票；也严禁刚把某人标成 `avoid`（铁好人、处决即判负牌或已知邪恶队友），转头随手乱举手！** 只有当被提名者在刚刚的辩护中抛出了能推翻旧判断的新硬证时，才调整原定立场。
2. **看清 `dayCourt` 的实时台上局势，绝不盲目乱举手**：
   - 核对 `onBlock`（当前台上已经挂着谁）、`highestVotesToBeat`（台上最高票）、`votesNeededToLead`（本次要上台或改挂所需的赞成票）、`confirmedYesVotes`（指针前面已定格的赞成票）与 `remainingVotersAfterMe`（你后面还剩几位未结算）。
   - **当 `onBlock === null`（当前无人待处决，平票后仍要超过最高票）**：若 `nominee` 是你的 `push` 或 `willing` 目标（非铁好人/高危好人），积极举手凑够 `votesNeededToLead` 避免空过；若 `nominee` 是你的 `avoid` 目标，坚决不举手。
   - **当 `onBlock !== null`（台上已经挂着人）**：先比较 `nominee` 和台上 `onBlock` 谁更该死！**如果台上挂的本来就是你更想出的人，绝不要对本次提名乱举手（追平 `highestVotesToBeat` 会直接导致平票无人处决，反超则会把真嫌疑人顶下台！）**；只有你明确认为 `nominee` 比台上那位更可疑、且有望凑够 `votesNeededToLead`（严格高于 `highestVotesToBeat`）时，才举手改挂。
3. **邪恶控票与亡者惜票**：
   - **邪恶阵营**：严禁把己方恶魔亲手推过 `votesNeededToLead`；队友被提名且票数危险时果断不举手，遇到能把好人顶上台盖过队友或制造平票（尤其需要无人处决获胜时）的机会精准出手。
   - **亡者唯一票权（`isDead: true` 且 `deadVoteAvailable: true`）**：整局只剩 **1 次**死亡票！若 `confirmedYesVotes` 已经远超 `votesNeededToLead`，或即使加上你和后面的人也明显凑不够，**绝不白白浪费死亡票**；留给关键目标差 1–2 票定生死或终局决胜。
4. **严格输出约束**：只有 `canRaise: true` 时才允许 `raised: true`；存活玩家投票以及一切 `raised: false` 的不举手情况，`useDeadVote` **一律设为 `false`**；仅亡者有剩余死亡票且决定举手时，返回 `{"kind":"vote","raised":true,"useDeadVote":true}`。
