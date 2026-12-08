# 第三阶段验收：既有失败清单（2026-12-08）

以下为当前 main 工作区第三阶段完成整合后的完整失败名。逐项与阶段二最终artifact比较，characters和room的新增失败、消失失败均为0；这不是全仓测试全绿的声明。

## characters

1465通过，18失败。

| 文件（test/下） | 完整失败名 |
| --- | --- |
| `bmr-night-actions.test.ts` | 驱魔人的夜醒压制 陌客按恶魔登记时，也会被通知且不会导致真实恶魔失去行动 |
| `bmr-night-actions.test.ts` | 魔鬼代言人的处决保护 健康建立的保护在 drunk 时暂停，恢复后仍有效 |
| `bmr-night-actions.test.ts` | 魔鬼代言人的处决保护 健康建立的保护在 poisoned 时暂停，恢复后仍有效 |
| `bmr-night-actions.test.ts` | 魔鬼代言人的处决保护 新的选择替换旧保护，且能隔夜重新选择先前目标 |
| `bmr-verdicts.test.ts` | 和平主义者的实际处决裁定 死亡预览不打开裁定、不消耗真正处决的免死选择 |
| `demo-decisions.test.ts` | demo declarative decisions validates bluff choice, delivers recognition privately, and uses one poisoned pair form |
| `demon-effect-immunity.test.ts` | death preview reports passive protection, honors pierce and leaves resolution untouched |
| `demon-effect-immunity.test.ts` | death preview awaits async immunity and never invokes redirect hooks |
| `fortune-teller.test.ts` | 共情者与占卜师经引擎跑通首夜 首夜其他角色先行动，干扰项选择紧贴占卜师选人之前 |
| `minimal-game.test.ts` | 最小可跑测试局 中毒→假信息→入夜解毒→夜杀→处决恶魔的完整一轮 |
| `minimal-game.test.ts` | 最小可跑测试局 恶魔中毒时照常选人，但击杀静默失效 |
| `minimal-game.test.ts` | 最小可跑测试局 小恶魔自杀后由说书人挑一名爪牙接任，善良不会因恶魔全灭获胜 |
| `registration-information-regression.test.ts` | Slayer settles the selected Recluse registration through the real death pipeline without changing the target character |
| `registration-source.test.ts` | carries the querying ability and purpose while a Recluse remains the question actor |
| `saint.test.ts` | 圣徒 被处决时经引擎直接判邪恶获胜 |
| `saint.test.ts` | 圣徒 夜里被杀不落旗：第二天处决别人不会误判圣徒落败 |
| `snv-philosopher-interactions.test.ts` | acquired Balloonist runs a real persistent information chain without changing the Philosopher identity |
| `soldier.test.ts` | 士兵 恶魔夜杀由死亡管道拦下；处决照常杀死士兵 |

## room

454通过，22失败。

| 文件（test/下） | 完整失败名 |
| --- | --- |
| `butler-voting.test.ts` | keeps the master first-raise latch and counted ballot across a serialized Slayer interruption |
| `day-abilities.test.ts` | 真实房间中呆瓜完成首死选择、公开复活并再次死亡后获得新的能力周期 |
| `day-ability-architecture.test.ts` | keeps day admission and knowledge projection independent of character identifiers and private state keys |
| `day-declarations.test.ts` | reopens only a private registration ruling when an unrelated transaction invalidates the approved plan |
| `day-role-effects.test.ts` | resolves real Slayer death through Scarlet Woman succession before checking victory and spent bluffs remain identical |
| `day-role-effects.test.ts` | spends only living first uses: miss |
| `day-role-effects.test.ts` | spends only living first uses: dead-target |
| `day-role-effects.test.ts` | spends only living first uses: impaired |
| `day-role-effects.test.ts` | spends only living first uses: dead-actor |
| `day-role-effects.test.ts` | keeps Drunk perceived slayer day interactions and known-use summaries without real effects |
| `day-role-effects.test.ts` | allows Recluse demon registration to die without triggering Scarlet Woman succession |
| `day-role-effects.test.ts` | terminates an interrupted vote cleanly when Slayer ends the game without writing a fake ballot result |
| `day-role-effects.test.ts` | rejects malformed Slayer targets before recording any known or real use |
| `day-role-effects.test.ts` | uses Spy registration as townsfolk at Virgin acceptance without granting Spy another ability |
| `day-role-effects.test.ts` | freezes the vote-start threshold across a real Slayer death and keeps already sealed ballots |
| `day-role-effects.test.ts` | generic role guesses do not fire or spend Slayer |
| `day-role-effects.test.ts` | preserves a newly dead voter ghost vote when its living ballot was sealed just before Slayer interruption |
| `game-start.test.ts` | room preparation and game start answers and abandons decisions by protocol code |
| `role-receipt.test.ts` | marks the real Ravenkeeper receipt received before later night work completes, without revealing the death |
| `royal-information.test.ts` | 真实恶魔杀死国王后在238夜序告知唱诗男孩，回执仅本人和说书人可见 |
| `session-runtime.test.ts` | serializes authenticated duplicate declarations inside the original room ballot writer |
| `session-runtime.test.ts` | reconciles an older completed declaration to its owner after reconnect and a newer actor result |

## 另行观察的server失败

`room-ai-player-evidence`的Fortune Teller旧答案格式未通过`resolveInformationPlanAnswer`，未到投票流程；同文件聊天、魔典用例通过。该用例未计入第三阶段43项应用/mapper/AI专项全绿结果，也没有据此声明整个server测试集通过。
