# 行动卡的内容和导航

同一次占卜会产生玩家选人、说书人裁决和玩家收件三个界面。三张卡共用[卡片骨架](../../../apps/web/src/features/game/actions/ActionCardShell.tsx)，按各自权限取得内容。玩家看不到说书人的干扰来源和参考答案。

## 空间与状态

说书人卡片包含标题、特殊提示、任务说明、主要内容和操作区。玩家卡片省去特殊提示，普通信息和受干扰信息使用相同的布局。内容超长时在卡内滚动，翻页栏和确认操作保持在可预期的位置。桌面尺寸与窄屏例外见[样式表](../../../apps/web/src/features/game/actions/action-cards.css)。

选目标时，行动卡保留已经选择的座位，允许玩家回到圆桌修改。离散选项直接在卡片中完成。审核确认、编辑内容和查看结果则分别限制可用的控件。提交后先冻结这次选择，收到匹配的回执再展示结果，避免重复提交和短暂展示未授权内容。

## 两个方向上的切换

横向切换任务。说书人沿[主持队列](../../../apps/web/src/features/game/adapter/projectStorytellerQueue.ts)查看不同角色，玩家沿[个人时间线](../../../apps/web/src/features/game/actions/playerTimeline.ts)查看各阶段的行动和回执。同一任务还可能有多张后续卡片，使用翻页栏逐张查看，长内容保留原有的纵向滚动操作。

[ActionDeck](../../../apps/web/src/features/game/actions/ActionDeck.tsx)负责展示，[useActionDeck](../../../apps/web/src/features/game/actions/useActionDeck.ts)维护所在位置。增加新角色时，应分别核对本席、说书人和其他玩家三个视角，尤其检查等待和回执阶段。见[交互验收](role-interaction-standard.md)。
