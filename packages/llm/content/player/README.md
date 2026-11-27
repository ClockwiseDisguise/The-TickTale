# AI 玩家提示

`common.md` 是共用规则，`alignments/` 是认知阵营指引，`output.md` 是状态与答案说明，`repair.md` 用于格式重试。各回合的说明在 `tasks/` 中。任务说明进入 `user.task.instruction`，游戏正式送达的原文放在 `user.task.prompt`。

修改提示后更新 `manifest.json` 的 `contentVersion`。`protocolVersion` 标明 `{ update, answer }` 回合契约，仅随代码协议升级。运行时摘要使用固定顺序的清单声明与 Markdown 正文，换行统一为 LF。README 不计入摘要。Node 加载器 `@ticktale/llm/player-content` 按模块 URL 定位文件。

角色打法卡和人设卡由 `@ticktale/content` 管理。打法卡 ID 用注册表原值，例如 `soldier`、`scarlet-woman`；`unknown` 供本席尚未知晓角色时使用。人设卡使用十字段 `{ id, name, nickname, maxBubbles, summary, traits, style, stress, rewrites, avoid }`，通过性格、句法、压力反应和分泡改写示范区分人物。`nickname` 仅供界面显示，不进入提示词投影。`maxBubbles` 为 1 或 2，改写示范的 `say` 使用数组并受同一上限约束。运行时状态只保存 `persona.cardId` 与 `mood`，卡面文本在组装提示时按 ID 读取。认知阵营未知时在预览中使用 `--alignment unknown`。

模型输入不含人设卡 ID、记录 ID 或账号追踪 ID。角色注册代码和正式能力选项标识继续保留；宿主内部仍使用原 ID 处理授权、去重、回执与调试。

从仓库根目录使用项目锁定的 pnpm 运行检查或预览。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```

服务器启动时验证并冻结资产，每局使用绑定的同一份快照。部署和重启后创建的新局使用已通过检查的新版本。预览以合成席位调用正式组装器，无需模型或凭据。

每次调用发送一条固定 system 消息和一条包含完整授权上下文的 user 消息。格式重试在 `user.task.repair` 附加 `repair.md`，沿用同一 system 消息。输出预算默认是 4096 tokens，供 `update` 与 `answer` 共用。

策略卡只发本席认知角色和当前伪装角色，最多两张，统一放在 system 末尾的只读 `roleStrategies: { own, bluff }`。每张卡为 `{ roleId, text }`；认知角色未知时 `own.roleId` 为 `null` 并使用未知卡，没有不同伪装时 `bluff` 为 `null`。伪装角色从已接受的 `strategy.bluff.roleId` 读取，切换或清空后更新 system 并重建缓存键；聊天、笔记、姿态和情绪变化不重建。公开剧本的能力简介仍完整提供。

宿主可为 `createLlmPlayer` 设置 `inputCapacityChars`。它按 system 和 user 消息正文的 UTF-16 字符串长度之和计量，涵盖完整历史、任务契约和格式重试提示。设定时，应按部署模型可用输入窗口换算并为输出和协议开销留出空间。超过上限会在发送前得到带输入长度和容量的 `LlmPlayerCapacityError`。未配置时，完整输入直接交给模型服务处理。
