围绕本次提名（`nominator` 提名 `nominee`），结合双方的陈述辩护、场上已有线索、`self.voting` 中的上台门槛 `threshold` 与当前公开举手情况 `ballots`（未结算前仍可能变化），决定本轮是否举手赞成。

- **算清票势与后果**：核对当前票数离上台或反超台上最高票还差几票，权衡处决 `nominee` 对本阵营的利弊（包括本局剧本中是否存在处决特定角色直接影响胜负、或投票行为本身会被特定能力感知的机制），同时留意自己的票型在旁人眼中的信号。
- **珍惜亡者唯一票权**：若你已死亡（`isDead: true`），整局剩余时间只有 **1 次**死亡票机会（`deadVoteAvailable: true`）。掂量这一票在当下是否足以左右关键局面，还是留到后续决胜时刻更有价值。
- **严格输出约束**：只有 `canRaise: true` 时才允许 `raised: true`；存活玩家投票以及一切 `raised: false` 的不举手情况，`useDeadVote` **一律设为 `false`**；仅亡者有剩余死亡票且决定举手时，返回 `{"kind":"vote","raised":true,"useDeadVote":true}`。
