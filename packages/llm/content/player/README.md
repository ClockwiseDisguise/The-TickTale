# AI 玩家提示

`common.md` 是共用规则，`alignments/` 是认知阵营指引，`output.md` 是状态与答案说明，`repair.md` 用于格式重试。各回合的说明在 `tasks/` 中。任务说明进入 `user.task.instruction`，游戏正式送达的原文放在 `user.task.prompt`。

修改提示后更新 `manifest.json` 的 `contentVersion`。`protocolVersion` 标明 `{ update, answer }` 回合契约，仅随代码协议升级。运行时摘要使用固定顺序的清单声明与 Markdown 正文，换行统一为 LF。README 不计入摘要。Node 加载器 `@ticktale/llm/player-content` 按模块 URL 定位文件。

角色打法卡和人设卡由 `@ticktale/content` 管理。打法卡 ID 用注册表原值，例如 `soldier`、`scarlet-woman`。`unknown` 供本席尚未知晓角色时使用。当前人设卡示例为 `plain-spoken`。认知阵营未知时在预览中使用 `--alignment unknown`。

从仓库根目录使用项目锁定的 pnpm 运行检查或预览。

```sh
pnpm --filter @ticktale/server content:check
pnpm --filter @ticktale/server content:preview --role soldier --alignment good --persona plain-spoken --task speech
```

服务器启动时验证并冻结资产，每局使用绑定的同一份快照。部署和重启后创建的新局使用已通过检查的新版本。预览以合成席位调用正式组装器，无需模型或凭据。

每次调用发送一条固定 system 消息和一条包含完整授权上下文的 user 消息。格式重试在 `user.task.repair` 附加 `repair.md`，沿用同一 system 消息。输出预算默认是 4096 tokens，供 `update` 与 `answer` 共用。

宿主可为 `createLlmPlayer` 设置 `inputCapacityChars`。它按 system 和 user 消息正文的 UTF-16 字符串长度之和计量，涵盖完整历史、任务契约和格式重试提示。设定时，应按部署模型可用输入窗口换算并为输出和协议开销留出空间。超过上限会在发送前得到带输入长度和容量的 `LlmPlayerCapacityError`。未配置时，完整输入直接交给模型服务处理。
