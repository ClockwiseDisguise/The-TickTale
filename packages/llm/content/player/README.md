# AI 玩家提示

`shared/common.md`、`action/common-rules.md`、公开剧本的单行索引 `scriptRolesIndex`与标准配比（`standardSetup`）、代码声明的输出 JSON 契约骨架及 `shared/output.md` 构成各席在各任务间共用的 system 消息。`publicLedger` 与按任务提供的 `publicChat` 排在 user 最前端，内容相同时可复用前缀。`shared/repair.md` 用于行动格式重试。

`speech/` 存放发言思路，`action/` 存放行动通则和每类任务的指引。每轮只在 `user.taskGuide` 放入对应指引，发言还在尾部附加 `styleCue` 和 `avoidOpeningPrefixes`，角色专属行动卡位于 `user.roleAction`，游戏正式送达的原文保存在 `user.task.prompt`。

修改提示后更新 `manifest.json` 的 `contentVersion`。`protocolVersion` 标明 `{ update, answer }` 回合契约，仅随代码协议升级。运行时摘要使用固定顺序的清单声明与 Markdown 正文，换行统一为 LF。README 不计入摘要。Node 加载器 `@ticktale/llm/player-content` 按模块 URL 定位文件。

角色策略卡、行动卡和人设卡由 `@ticktale/content` 管理。卡片 ID 使用注册表原值，例如 `soldier`、`scarlet-woman`。角色策略的 `unknown` 卡对应尚未知晓角色的席位。人设卡使用 `temperament`、`rhythm`、`dramaFlavor`、`underPressure` 和 `dramaLevel` 描述性格。仅发言读取人设和近期已发布的表达角度。通常 `maxBubbles` 为 1 或 2，庭审限定一条。运行时以 `persona.cardId` 读取卡面。认知阵营未知时在预览中使用 `--alignment unknown`。

模型输入不含人设卡 ID、记录 ID 或账号追踪 ID。角色注册代码和正式能力选项标识继续保留；宿主内部仍使用原 ID 处理授权、去重、回执与调试。

从仓库根目录使用项目锁定的 pnpm 运行检查或预览。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona pink-elf --task speech
```

服务器启动时验证并冻结资产，每局使用绑定的同一份快照。部署和重启后创建的新局使用已通过检查的新版本。预览以合成席位调用正式组装器，无需模型或凭据。

每次调用发送一条 system 消息和一条包含授权上下文的 user 消息。行动格式重试在 `user.repair` 附加修复指令，沿用同一 system 消息。投票和提名会按任务和可见风险选择思考配置。高危提示来自授权线索，优先保留推理。

预算充足时，发言、提名和投票会附本席过往发言 `myPastStatements`。第三天起只保留近两天的聊天原文。发言还会附上 `roleStrategies: { own, bluff }`。每张策略卡为 `{ roleId, text }`，认知角色未知时 `own.roleId` 为 `null`。伪装使用已接受的 `strategy.bluff.roleId`，没有另选伪装角色时 `bluff` 为 `null`。切换伪装更新发言载荷，system 字节保持一致。

行动载荷从本席认知角色取得 `roleAction`，角色缺少行动卡时使用通用与任务指引。选人和带明确座位目标的能力选项会收到 `task.candidateHints`，提示来自本席正式收到的队友信息、公开生死和已接受的操作元数据。行动契约允许 `update: {}` 或按需更新策略，已有笔记供查阅。

宿主可为 `createLlmPlayer` 设置 `inputCapacityChars`。它按 system 和 user 消息正文的 UTF-16 字符串长度之和计量，涵盖本轮保留的历史、任务契约和格式重试提示。设定时，应按部署模型可用输入窗口换算并为输出和协议开销留出空间。超过上限会在发送前得到带输入长度和容量的 `LlmPlayerCapacityError`。组装器另有硬上限，发言 12000、提名 8000、其他任务 7000 字符。长记录优先保留当轮门槛、风险、庭审陈述和合法选项。公聊按天归档，较长记录在固定开头后用 `recentPublicChat` 补充最近发言。
