# 修改前端文案

常用固定文案集中在 `apps/web/src/features/game/text/gameCopy.ts`。
只修改引号里的中文，保留字段名、引号和逗号。例如：

```ts
noDeaths: '昨夜平安，无人死亡',
initialIdentitiesDealt: '各玩家均已得知自己视角下的身份',
```

对应位置如下：

| 内容 | 文件与位置 |
| --- | --- |
| 天亮弹窗标题、无人死亡提示、确认按钮 | `text/gameCopy.ts` 的 `dawn` |
| 说书人的开局身份汇总 | `text/gameCopy.ts` 的 `journal.initialIdentitiesDealt` |
| 日志的玩家选择、投票、身份变化、状态变化等句式 | `journal/summaryText.ts` 的 `compactEntry`、`choiceText`、`informationText` |
| 合并日志后的句式，如“本应得知／实际告知” | `journal/journalSummary.ts` 的 `receivedSummary`、`actionSummary` |
| 日志分类、事件名称 | `journal/journalRendering.ts` 的名称表 |
| 玩家称呼“1号 昵称”的格式 | `text/playerName.ts` 的 `playerName` |
| 字体状态色 | `text/GameText.tsx` 的 `words` 和 `game.css` 的 `.game-text--…` |

表中未写全的路径均相对于 `apps/web/src/features/game/`。
动态句式使用反引号，`${…}` 是玩家、票数等变量，调整中文时保留变量。例如：

```ts
return `${subject(event.nominator, undefined, reader)}提名了${name(event.nominee)}。`;
// 可改成
return `${subject(event.nominator, undefined, reader)}发起对${name(event.nominee)}的提名。`;
```

玩家输入的聊天和声明由玩家自己决定，不会被文案模板替换。文案修改只影响展示，不改写服务端保存的原始日志；角色变更前后的身份记录也会保留。

## 预览与查找

1. 在项目根目录运行 `pnpm --filter @ticktale/web dev`，打开终端显示的本地地址。保存前端文案后，开发页面会自动更新。对局操作需要同时启动原有后端服务。
2. 在编辑器中全局搜索当前页面上的完整句子；动态日志可搜索固定片段，如“暂列处决候选”或“实际告知”。命令行也可运行 `rg -n '要找的文字' apps/web/src`。
3. 上线前运行 `pnpm --filter @ticktale/web typecheck` 和 `pnpm --filter @ticktale/web build`，再按原有方式部署。开发预览不会自动更新线上版本。
