# 2. 说书人白天统一决策队列

涉及主要文件：[DecisionsPanel.tsx](../../apps/web/src/features/game/panels/DecisionsPanel.tsx)、[DeclarationReviewDialog.tsx](../../apps/web/src/features/game/day/DeclarationReviewDialog.tsx)、[PublicDeclarationDialog.tsx](../../apps/web/src/features/game/day/PublicDeclarationDialog.tsx)、[ActionDeck.tsx](../../apps/web/src/features/game/actions/ActionDeck.tsx)、[storytellerTimeline.ts](../../apps/web/src/features/game/actions/storytellerTimeline.ts)。

---

## 1. 昼夜同构的队列布局（静态在前 `|` 动态在后）

白天在说书人「决策」Tab 复用 `ActionDeck` 横向行动队列，与夜晚形成一致的操作肌肉记忆：

```text
夜晚：[夜间角色行动轨 ...]  |  [黎明结算]

白天：[修补匠] [疯狂判定] [短语确认] [牙噶巴卜]  |  [猎手声明 #1] [博学者私访 #2] [镇长代死 #3] ...
       ▲ 静态常驻区（固定最左，位置不漂移）         ▲ 动态事件流（按时间向右追加，自动聚焦最新）
```

### 为什么静态区放最前面？
1. **位置钉死、不漂移**：白天声明/私访/裁决越多，右侧时间线越长；静态工具钉死在左侧前几个槽位，说书人随时伸手就能点（移动端也不用向右滑到底找）。
2. **时间流自然向右生长**：分隔竖线 `|` 右侧纯记录今天实际发生的事件，新待办追加在队尾并自动聚焦，已处理的保留在队列里随时回看。

---

## 2. 两区内容与动态显隐规则

### 左侧：静态常驻主动区
取代现在散落在 `DecisionsPanel` 底部的 `<Disclosure>` 折叠面板，全部收进统一 `ActionCardShell`；**仅当本局场上真实存在对应机制时才显示**，保持队列精简：

| 工具卡 | 显示条件 | 卡片内交互 |
| --- | --- | --- |
| **修补匠（裁定死亡）** | 场上有修补匠（通用异常裁定死亡保留在「设置」或底部兜底） | 圆桌选人 + 确认触发 `storytellerKill` |
| **疯狂判定** | 场上存在疯狂来源（洗脑师、变种人、鹰身女妖、小精灵等） | 选人 + 填行为证据 + 提交 `judgeMadness` |
| **短语确认** | 场上存在梅泽佩莱斯或牙噶巴卜 | 选发言者 + 公开/私聊通道 + 确认 `recordPhraseTrigger` |
| **牙噶巴卜额度下刀** | 场上有牙噶巴卜（图标可挂当前剩余额度角标） | 消耗额度选人触发 `useStorytellerAbility` |
| *(未来 Phase 5)* **规则覆写** | 无神论者 / 巫师局 | 受审计的说书人规则覆写操作 |

### 右侧：动态事件流
按发生时间依次追加，处理完成后转为 `done` 状态留档：
- **公开声明审核与结算**：猎手、月之子、呆瓜、造谣者、杂耍艺人、哥布林、Alsaahir、落难少女、精神病患者、异教领袖等；
- **玩家私访答复**：艺术家、博学者、渔夫、解谜大师、失忆者、巫师等；
- **提名 / 投票 / 处决引发的被动或拦截裁决**：贞洁者、女巫、魔像、恐惧之灵、和平主义者、镇长、圣徒、维齐尔、炸弹人等。

---

## 3. 移除说书人阻塞大弹窗，改为“轻提醒 + 跳转决策卡”

- **旧痛点**：`DeclarationReviewDialog` / `PublicDeclarationDialog` 在说书人端以不可关闭的模态 `Modal` 弹出，把圆桌、座位备注、魔典全部挡住，极难核对局势。
- **新交互**：
  1. 玩家提交公开声明或私访时，说书人端**不再弹阻塞大弹窗**，而是：
     - 自动在白天队列右侧追加该待办卡片；
     - 若说书人当前不在「决策」Tab，顶部弹出非阻塞轻提醒条（如“3 号提交了猎手声明”+ **「前往决策卡」** 按钮），同时「决策」Tab 亮起红点；
     - 若已在「决策」Tab，直接自动聚焦到该新卡片。
  2. 声明审核、登记选项、批准/驳回、以及批准后的 `ActionCard` 结算全部在同一个 `ActionCardShell` 内完成，期间说书人可自由查看圆桌与魔典。
  3. **并发防误操作**：存在待处理声明（`pendingDeclarationReview`）期间，「投票」Tab 内的提名/开票/处决按钮保持置灰，并提示“请先在「决策」Tab 处理当前公开声明”。
