# AI 玩家提示

`shared/common.md`、`speech/guide.md`、`action/common-rules.md`、公开剧本角色卡与标准配比（`standardSetup`）、代码声明的输出 JSON 契约骨架及 `shared/output.md` 构成各席在各任务间共用的 system 消息。`shared/alignments/` 的认知阵营指引与 `publicLog` 排在 user 最前端，内容相同时可复用前缀。`shared/repair.md` 用于行动格式重试。

`speech/` 存放发言思路，`action/` 存放行动通则和每类任务的指引。行动子类型指引进入 `user.taskGuide`（紧邻 `task` 与 `contract`），角色专属行动卡位于 `user.roleAction`，游戏正式送达的原文保存在 `user.task.prompt`。

修改提示后更新 `manifest.json` 的 `contentVersion`。`protocolVersion` 标明 `{ update, answer }` 回合契约，仅随代码协议升级。运行时摘要使用固定顺序的清单声明与 Markdown 正文，换行统一为 LF。README 不计入摘要。Node 加载器 `@ticktale/llm/player-content` 按模块 URL 定位文件。

角色策略卡、行动卡和人设卡由 `@ticktale/content` 管理。卡片 ID 使用注册表原值，例如 `soldier`、`scarlet-woman`。角色策略的 `unknown` 卡对应尚未知晓角色的席位。人设卡使用十字段 `{ id, name, nickname, maxBubbles, summary, traits, style, stress, rewrites, avoid }`。发言载荷使用完整的风格与改写示范字段，行动载荷使用 `summary` 与 `traits`。`maxBubbles` 为 1 或 2，改写示范的 `say` 使用数组并受同一上限约束。运行时以 `persona.cardId` 读取卡面，另存当前 `mood`。认知阵营未知时在预览中使用 `--alignment unknown`。

模型输入不含人设卡 ID、记录 ID 或账号追踪 ID。角色注册代码和正式能力选项标识继续保留；宿主内部仍使用原 ID 处理授权、去重、回执与调试。

从仓库根目录使用项目锁定的 pnpm 运行检查或预览。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```

服务器启动时验证并冻结资产，每局使用绑定的同一份快照。部署和重启后创建的新局使用已通过检查的新版本。预览以合成席位调用正式组装器，无需模型或凭据。

每次调用发送一条 system 消息和一条包含授权上下文的 user 消息。行动格式重试在 `user.repair` 附加修复指令，沿用同一 system 消息。投票和提名的输出上限是 512 tokens，模型声明支持 thinking 开关时关闭该模式。其余任务按配置使用模型的输出预算与 thinking 模式。

发言、提名和投票都附本席过往发言 `myPastStatements`。第三天起只保留近两天的聊天原文。发言还会附上 `roleStrategies: { own, bluff }`。每张策略卡为 `{ roleId, text }`，认知角色未知时 `own.roleId` 为 `null`。伪装使用已接受的 `strategy.bluff.roleId`，没有另选伪装角色时 `bluff` 为 `null`。切换伪装更新发言载荷，system 字节保持一致。

行动载荷从本席认知角色取得 `roleAction`，角色缺少行动卡时使用通用与任务指引。选人和带明确座位目标的能力选项会收到 `task.candidateHints`，提示来自本席正式收到的队友信息、公开生死和已接受的操作元数据。行动契约允许 `update: {}` 或按需更新策略与情绪，已有笔记供查阅。

宿主可为 `createLlmPlayer` 设置 `inputCapacityChars`。它按 system 和 user 消息正文的 UTF-16 字符串长度之和计量，涵盖本轮保留的历史、任务契约和格式重试提示。设定时，应按部署模型可用输入窗口换算并为输出和协议开销留出空间。超过上限会在发送前得到带输入长度和容量的 `LlmPlayerCapacityError`。未配置时，完整输入直接交给模型服务处理。
